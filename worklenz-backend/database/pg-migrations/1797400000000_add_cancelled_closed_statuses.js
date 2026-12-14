'use strict';

/**
 * Migration: Add `Cancelled` system status category (`is_cancelled = TRUE`),
 * add `is_closed` flag on statuses (`task_statuses`, `team_default_task_statuses`,
 * `cpt_task_statuses`, `pt_statuses`, `pt_task_statuses`), update onboarding
 * (`complete_account_setup`) and `create_project` to provision 9 default statuses
 * (7 existing + `Closed` + `Cancelled`), and update triggers/functions for
 * `Closed` and `Cancelled` semantics.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    -- 1. Add is_cancelled column to sys_task_status_categories and insert Cancelled category
    ALTER TABLE sys_task_status_categories
      ADD COLUMN IF NOT EXISTS is_cancelled BOOLEAN NOT NULL DEFAULT FALSE;

    INSERT INTO sys_task_status_categories (
      name,
      color_code,
      index,
      is_todo,
      is_doing,
      is_done,
      is_cancelled,
      description,
      color_code_dark
    )
    SELECT
      'Cancelled',
      '#6b7280',
      4,
      FALSE,
      FALSE,
      FALSE,
      TRUE,
      'For tasks that have been cancelled.',
      '#9ca3af'
    WHERE NOT EXISTS (
      SELECT 1
      FROM sys_task_status_categories
      WHERE is_cancelled IS TRUE OR LOWER(name) = 'cancelled'
    );

    -- Refresh covering index on sys_task_status_categories to include is_cancelled
    DROP INDEX IF EXISTS idx_sys_task_status_categories_covering;
    CREATE INDEX IF NOT EXISTS idx_sys_task_status_categories_covering
      ON sys_task_status_categories(id, color_code, color_code_dark, is_done, is_doing, is_todo, is_cancelled);

    -- 2. Add is_closed column to status tables
    ALTER TABLE task_statuses
      ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE team_default_task_statuses
      ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE cpt_task_statuses
      ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE pt_statuses
      ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE pt_task_statuses
      ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;

    -- 3. Update tasks_with_status_view (append new columns at the end for CREATE OR REPLACE compatibility)
    CREATE OR REPLACE VIEW tasks_with_status_view(task_id, parent_task_id, is_todo, is_doing, is_done, is_cancelled, is_closed) AS
    SELECT tasks.id AS task_id,
           tasks.parent_task_id,
           stsc.is_todo,
           stsc.is_doing,
           stsc.is_done,
           stsc.is_cancelled,
           ts.is_closed
    FROM tasks
             JOIN task_statuses ts ON tasks.status_id = ts.id
             JOIN sys_task_status_categories stsc ON ts.category_id = stsc.id
    WHERE tasks.archived IS FALSE;

    -- 4. Helper function is_cancelled
    CREATE OR REPLACE FUNCTION is_cancelled(_status_id uuid, _project_id uuid) RETURNS boolean
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        RETURN (SELECT _status_id IN (SELECT id
                                      FROM task_statuses
                                      WHERE project_id = _project_id
                                        AND category_id =
                                            (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE LIMIT 1)));
    END
    $$;

    -- 5. Update is_overdue and is_overdue_for_date so Cancelled tasks are never overdue
    CREATE OR REPLACE FUNCTION is_overdue(_task_id uuid) RETURNS boolean
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        RETURN EXISTS(SELECT 1
                      FROM tasks
                      WHERE id = _task_id
                        AND end_date < CURRENT_TIMESTAMP
                        AND is_completed(tasks.status_id, tasks.project_id) IS FALSE
                        AND is_cancelled(tasks.status_id, tasks.project_id) IS FALSE);
    END
    $$;

    CREATE OR REPLACE FUNCTION is_overdue_for_date(_task_id uuid, _end_date date) RETURNS boolean
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        RETURN EXISTS(SELECT 1
                      FROM tasks
                      WHERE id = _task_id
                        AND end_date < _end_date
                        AND is_completed(tasks.status_id, tasks.project_id) IS FALSE
                        AND is_cancelled(tasks.status_id, tasks.project_id) IS FALSE);
    END
    $$;

    -- 6. Update move_tasks_and_delete_status: allow 0+ statuses in Cancelled category
    CREATE OR REPLACE FUNCTION move_tasks_and_delete_status(_body json) RETURNS void
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _status_id            UUID;
        _project_id           UUID;
        _category_id          UUID;
        _is_cancelled         BOOLEAN := FALSE;
        _replacing_status_id  UUID;
        _has_tasks            BOOLEAN := FALSE;
    BEGIN
        _status_id = (_body ->> 'id')::UUID;
        _project_id = (_body ->> 'project_id')::UUID;

        SELECT ts.category_id, COALESCE(stsc.is_cancelled, FALSE)
        FROM task_statuses ts
        INNER JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id
        WHERE ts.id = _status_id
          AND ts.project_id = _project_id
        INTO _category_id, _is_cancelled;

        IF _category_id IS NULL
        THEN
            RAISE 'ERROR_STATUS_NOT_FOUND';
        END IF;

        -- Keep at least one status under each non-Cancelled category (Cancelled allows 0+)
        IF NOT _is_cancelled AND ((SELECT COUNT(*)
             FROM task_statuses
             WHERE category_id = _category_id
               AND project_id = _project_id) < 2)
        THEN
            RAISE 'ERROR_ONE_SHOULD_EXISTS';
        END IF;

        -- Prefer an explicit replacement; for non-Cancelled require same category,
        -- for Cancelled prefer same category and allow any project status if none left in Cancelled.
        IF (is_null_or_empty(_body ->> 'replacing_status') IS FALSE)
        THEN
            SELECT id
            FROM task_statuses
            WHERE id = (_body ->> 'replacing_status')::UUID
              AND project_id = _project_id
              AND id <> _status_id
              AND (_is_cancelled OR category_id = _category_id)
            INTO _replacing_status_id;
        END IF;

        -- Fallback: another status under the same category
        IF _replacing_status_id IS NULL
        THEN
            SELECT id
            FROM task_statuses
            WHERE project_id = _project_id
              AND category_id = _category_id
              AND id <> _status_id
            ORDER BY sort_order ASC NULLS LAST, name ASC
            LIMIT 1
            INTO _replacing_status_id;
        END IF;

        SELECT EXISTS(
            SELECT 1
            FROM tasks
            WHERE project_id = _project_id
              AND status_id = _status_id
        ) INTO _has_tasks;

        IF _replacing_status_id IS NULL AND (NOT _is_cancelled OR _has_tasks)
        THEN
            RAISE 'ERROR_ONE_SHOULD_EXISTS';
        END IF;

        IF _replacing_status_id IS NOT NULL
        THEN
            UPDATE tasks
            SET status_id = _replacing_status_id
            WHERE project_id = _project_id
              AND status_id = _status_id;
        END IF;

        DELETE FROM task_statuses WHERE id = _status_id AND project_id = _project_id;
    END
    $$;

    -- 7. Update get_project_overview_data: exclude Cancelled from overdue_count and todo_tasks_count
    CREATE OR REPLACE FUNCTION get_project_overview_data(_project_id uuid, _archived boolean) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _result JSON;
    BEGIN
        SELECT COALESCE(ROW_TO_JSON(rec), '[]'::JSON)
        INTO _result
        FROM (SELECT (SELECT COUNT(*) FROM tasks WHERE project_id = _project_id) AS total_tasks_count,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND archived IS TRUE) AS archived_tasks_count,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE completed_at > CURRENT_DATE - INTERVAL '7 days'
                        AND project_id = _project_id
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END) AS last_week_count,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND parent_task_id IS NOT NULL
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END) AS sub_tasks_count,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END
                        AND status_id IN (SELECT id
                                          FROM task_statuses
                                          WHERE project_id = _project_id
                                            AND category_id IN
                                                (SELECT id
                                                 FROM sys_task_status_categories
                                                 WHERE sys_task_status_categories.is_done IS TRUE))) AS completed_tasks_count,
                     (SELECT color_code
                      FROM sys_task_status_categories
                      WHERE sys_task_status_categories.is_done IS TRUE) AS completed_tasks_color_code,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END
                        AND status_id IN (SELECT id
                                          FROM task_statuses
                                          WHERE project_id = _project_id
                                            AND category_id IN
                                                (SELECT id
                                                 FROM sys_task_status_categories
                                                 WHERE sys_task_status_categories.is_doing IS TRUE))) AS pending_tasks_count,
                     (SELECT color_code
                      FROM sys_task_status_categories
                      WHERE sys_task_status_categories.is_doing IS TRUE) AS pending_tasks_color_code,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END
                        AND status_id NOT IN (SELECT id
                                              FROM task_statuses
                                              WHERE project_id = _project_id
                                                AND category_id IN
                                                    (SELECT id
                                                     FROM sys_task_status_categories
                                                     WHERE sys_task_status_categories.is_done IS TRUE
                                                        OR sys_task_status_categories.is_cancelled IS TRUE))) AS todo_tasks_count,
                     (SELECT color_code
                      FROM sys_task_status_categories
                      WHERE sys_task_status_categories.is_todo IS TRUE) AS todo_tasks_color_code,
                     (SELECT COUNT(*)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND end_date::DATE < NOW()::DATE
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END
                        AND status_id IN (SELECT id
                                          FROM task_statuses
                                          WHERE project_id = _project_id
                                            AND category_id IN
                                                (SELECT id
                                                 FROM sys_task_status_categories
                                                 WHERE sys_task_status_categories.is_done IS FALSE
                                                   AND sys_task_status_categories.is_cancelled IS FALSE))) AS overdue_count,
                     (SELECT SUM(total_minutes)
                      FROM tasks
                      WHERE project_id = _project_id
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END) AS total_minutes_sum,
                     (SELECT SUM(time_spent)
                      FROM task_work_log
                               CROSS JOIN tasks t
                      WHERE task_id = t.id
                        AND CASE
                                WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                                ELSE archived IS FALSE END
                        AND t.project_id = _project_id) AS time_spent_sum) rec;
        RETURN _result;
    END;
    $$;

    -- 8. Update handle_on_task_status_change to return is_cancelled and is_closed in status_category
    CREATE OR REPLACE FUNCTION handle_on_task_status_change(_user_id uuid, _task_id uuid, _status_id uuid) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _updater_name         TEXT;
        _task_name            TEXT;
        _previous_status_id   UUID;
        _previous_status_name TEXT;
        _new_status_name      TEXT;
        _message              TEXT;
        _task_info            JSON;
        _status_category      JSON;
        _schedule_id          JSON;
        _task_completed_at    TIMESTAMPTZ;
        _is_new_status_done   BOOLEAN;
    BEGIN
        SELECT COALESCE(name, '') FROM tasks WHERE id = _task_id INTO _task_name;

        SELECT t.status_id, COALESCE(ts.name, '')
        FROM tasks t
        LEFT JOIN task_statuses ts ON t.status_id = ts.id
        WHERE t.id = _task_id
        INTO _previous_status_id, _previous_status_name;

        SELECT COALESCE(name, '') FROM task_statuses WHERE id = _status_id INTO _new_status_name;

        SELECT EXISTS(
            SELECT 1
            FROM sys_task_status_categories
            WHERE id = (SELECT category_id FROM task_statuses WHERE id = _status_id)
              AND is_done IS TRUE
        ) INTO _is_new_status_done;

        IF (_previous_status_id IS DISTINCT FROM _status_id)
        THEN
            UPDATE tasks
            SET status_id = _status_id,
                completed_at = CASE
                    WHEN _is_new_status_done THEN CURRENT_TIMESTAMP
                    ELSE NULL
                END
            WHERE id = _task_id;

            SELECT get_task_complete_info(_task_id, _status_id) INTO _task_info;

            SELECT COALESCE(name, '') FROM users WHERE id = _user_id INTO _updater_name;

            _message = CONCAT(_updater_name, ' transitioned "', _task_name, '" from ', _previous_status_name, ' ⟶ ',
                              _new_status_name);
        END IF;

        SELECT completed_at FROM tasks WHERE id = _task_id INTO _task_completed_at;

        SELECT CASE
            WHEN schedule_id IS NULL THEN 'null'::json
            ELSE json_build_object('id', schedule_id)
        END
        FROM tasks
        WHERE id = _task_id
        INTO _schedule_id;

        SELECT COALESCE(ROW_TO_JSON(r), '{}'::JSON)
        FROM (SELECT stsc.is_done,
                     stsc.is_doing,
                     stsc.is_todo,
                     stsc.is_cancelled,
                     COALESCE(ts.is_closed, FALSE) AS is_closed
              FROM task_statuses ts
              INNER JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id
              WHERE ts.id = _status_id) r
        INTO _status_category;

        RETURN JSON_BUILD_OBJECT(
                'message', COALESCE(_message, ''),
                'project_id', (SELECT project_id FROM tasks WHERE id = _task_id),
                'parent_done', (CASE
                                    WHEN EXISTS(SELECT 1
                                                FROM tasks_with_status_view
                                                WHERE tasks_with_status_view.task_id = _task_id
                                                  AND is_done IS TRUE) THEN 1
                                    ELSE 0 END),
                'color_code', COALESCE((_task_info ->> 'color_code')::TEXT, ''),
                'color_code_dark', COALESCE((_task_info ->> 'color_code_dark')::TEXT, ''),
                'total_tasks', COALESCE((_task_info ->> 'total_tasks')::INT, 0),
                'total_completed', COALESCE((_task_info ->> 'total_completed')::INT, 0),
                'members', COALESCE((_task_info ->> 'members')::JSON, '[]'::JSON),
                'completed_at', _task_completed_at,
                'status_category', COALESCE(_status_category, '{}'::JSON),
                'schedule_id', COALESCE(_schedule_id, 'null'::JSON)
               );
    END
    $$;

    -- 9. Update can_update_task: Cancelled is non-blocking for parent/dependent completion
    CREATE OR REPLACE FUNCTION can_update_task(_task_id uuid, _status_id uuid) RETURNS boolean
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        can_continue BOOLEAN;
    BEGIN
        SELECT EXISTS (
            SELECT 1
            FROM task_statuses ts
            WHERE ts.id = _status_id
              AND ts.project_id = (SELECT project_id FROM tasks WHERE id = _task_id)
              AND ts.category_id IN (
                  SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE
              )
        ) INTO can_continue;

        IF can_continue THEN
            RETURN TRUE;
        END IF;

        SELECT NOT EXISTS (
            SELECT 1
            FROM task_dependencies td
            LEFT JOIN tasks t ON t.id = td.related_task_id
            WHERE td.task_id = _task_id
              AND t.status_id NOT IN (
                  SELECT id
                  FROM task_statuses ts
                  WHERE t.project_id = ts.project_id
                    AND ts.category_id IN (
                        SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE OR is_cancelled IS TRUE
                    )
              )
        ) INTO can_continue;

        IF NOT can_continue THEN
            RETURN FALSE;
        END IF;

        SELECT NOT EXISTS (
            SELECT 1
            FROM tasks subtask
            INNER JOIN task_dependencies td ON td.task_id = subtask.id
            LEFT JOIN tasks dep_task ON dep_task.id = td.related_task_id
            WHERE subtask.parent_task_id = _task_id
              AND dep_task.status_id NOT IN (
                  SELECT id
                  FROM task_statuses ts
                  WHERE dep_task.project_id = ts.project_id
                    AND ts.category_id IN (
                        SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE OR is_cancelled IS TRUE
                    )
              )
        ) INTO can_continue;

        RETURN can_continue;
    END;
    $$;

    -- 10. Update create_task_status to support optional is_closed (only for Done category)
    CREATE OR REPLACE FUNCTION create_task_status(_body json, _team_id uuid) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _status_id    UUID;
        _group_status JSON;
        _is_closed    BOOLEAN := FALSE;
    BEGIN
        IF COALESCE((_body ->> 'is_closed')::BOOLEAN, FALSE) IS TRUE THEN
            SELECT EXISTS(
                SELECT 1
                FROM sys_task_status_categories
                WHERE id = (_body ->> 'category_id')::UUID
                  AND is_done IS TRUE
            ) INTO _is_closed;
        END IF;

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, is_closed)
        VALUES (TRIM((_body ->> 'name')::TEXT),
                (_body ->> 'project_id')::UUID,
                _team_id,
                (_body ->> 'category_id')::UUID,
                COALESCE((SELECT MAX(sort_order) + 1 FROM task_statuses WHERE project_id = (_body ->> 'project_id')::UUID),
                         0),
                _is_closed)
        RETURNING id INTO _status_id;

        SELECT ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec)))
        FROM (SELECT id,
                     name,
                     project_id,
                     team_id,
                     category_id,
                     sort_order,
                     is_closed,
                     (SELECT color_code
                      FROM sys_task_status_categories
                      WHERE id =
                            (SELECT category_id FROM task_statuses WHERE id = _status_id)) AS color_code
              FROM task_statuses
              WHERE id = _status_id) rec
        INTO _group_status;

        RETURN _group_status;
    END;
    $$;

    -- 11. Update complete_account_setup to insert all 9 default statuses
    CREATE OR REPLACE FUNCTION complete_account_setup(_user_id uuid, _team_id uuid, _body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _project_id        UUID;
        _default_status_id UUID;
        _task_id           UUID;
        _task              TEXT;
        _members           JSON;
        _sort_order        INT;
        _team_member_id    UUID;
        _project_member_id UUID;
        _member            JSON;
        _invited_team_member_id UUID;
        _project_member_result JSON;
    BEGIN
        UPDATE teams SET name = TRIM((_body ->> 'team_name')::TEXT) WHERE id = _team_id AND user_id = _user_id;

        INSERT INTO projects (name, team_id, owner_id, color_code, status_id, key)
        VALUES ((_body ->> 'project_name')::TEXT, _team_id, _user_id, '#3b7ad4',
                (SELECT id FROM sys_project_statuses WHERE is_default IS TRUE), (_body ->> 'key')::TEXT)
        RETURNING id INTO _project_id;

        -- Insert 9 WorklenzCustom default task statuses (7 existing + Closed + Cancelled)
        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('Backlog', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0, '#64748b', FALSE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('To Do', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 1, '#3b82f6', FALSE)
        RETURNING id INTO _default_status_id;

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('In Progress', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 2, '#0ea5e9', FALSE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('In Review', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 3, '#8b5cf6', FALSE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('QA', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 4, '#f59e0b', FALSE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('Blocked', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 5, '#ef4444', FALSE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 6, '#10b981', FALSE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('Closed', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 7, '#059669', TRUE);

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
        VALUES ('Cancelled', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE LIMIT 1), 8, '#6b7280', FALSE);

        SELECT id FROM team_members WHERE user_id = _user_id AND team_id = _team_id INTO _team_member_id;

        INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id)
        VALUES (_team_member_id, (SELECT id FROM project_access_levels WHERE key = 'PROJECT_MANAGER'),
                _project_id,
                (SELECT id FROM roles WHERE team_id = _team_id AND default_role IS TRUE))
        RETURNING id INTO _project_member_id;

        _sort_order = 1;
        FOR _task IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'tasks')::JSON)
            LOOP
                INSERT INTO tasks (name, priority_id, project_id, reporter_id, status_id, sort_order)
                VALUES (TRIM('"' FROM _task)::TEXT, (SELECT id FROM task_priorities WHERE value = 1), _project_id, _user_id,
                        _default_status_id, _sort_order)
                RETURNING id INTO _task_id;
                _sort_order = _sort_order + 1;

                INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
                VALUES (_task_id, _project_member_id, _team_member_id, _user_id);
            END LOOP;

        IF is_null_or_empty((_body ->> 'team_members')) IS FALSE
        THEN
            SELECT create_team_member(JSON_BUILD_OBJECT('team_id', _team_id, 'emails', (_body ->> 'team_members')))
            INTO _members;

            IF _members IS NOT NULL
            THEN
                FOR _member IN SELECT * FROM JSON_ARRAY_ELEMENTS(_members)
                LOOP
                    _invited_team_member_id = (_member ->> 'team_member_id')::UUID;

                    IF _invited_team_member_id IS NOT NULL
                    THEN
                        SELECT create_project_member(JSON_BUILD_OBJECT(
                            'team_member_id', _invited_team_member_id,
                            'team_id', _team_id,
                            'project_id', _project_id,
                            'user_id', _user_id,
                            'access_level', 'MEMBER'
                        )) INTO _project_member_result;
                    END IF;
                END LOOP;
            END IF;
        END IF;

        PERFORM insert_task_list_columns(_project_id);

        UPDATE users SET setup_completed = TRUE WHERE id = _user_id;

        UPDATE organizations SET organization_name = TRIM((_body ->> 'team_name')::TEXT) WHERE user_id = _user_id;

        INSERT INTO users_data (user_id, organization_name, contact_number, contact_number_secondary, trial_in_progress,
                                trial_expire_date, subscription_status)
        VALUES (_user_id, TRIM((_body ->> 'team_name')::TEXT), NULL, NULL, TRUE, CURRENT_DATE + INTERVAL '14 days',
                'trialing')
        ON CONFLICT (user_id) DO UPDATE SET organization_name = TRIM((_body ->> 'team_name')::TEXT);

        RETURN JSON_BUILD_OBJECT('id', _project_id, 'members', _members);
    END;
    $$;

    -- 12. Update create_project to copy is_closed from team_default_task_statuses
    --     and fall back to all 9 statuses when workspace defaults are not configured
    CREATE OR REPLACE FUNCTION create_project(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _user_id        UUID;
        _team_id        UUID;
        _client_id      UUID;
        _project_id     UUID;
        _client_name    TEXT;
        _project_name   TEXT;
        _team_member_id UUID;
        _project_type   TEXT;
        _is_software    BOOLEAN;
    BEGIN
        _client_name = TRIM((_body ->> 'client_name')::TEXT);
        _project_name = TRIM((_body ->> 'name')::TEXT);
        _user_id = (_body ->> 'user_id')::UUID;
        _team_id = (_body ->> 'team_id')::UUID;
        _project_type = LOWER(COALESCE(NULLIF(TRIM((_body ->> 'project_type')::TEXT), ''), 'general'));
        IF _project_type NOT IN ('general', 'software') THEN
            _project_type = 'general';
        END IF;
        _is_software = (_project_type = 'software');

        SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id AND deleted_at IS NULL INTO _client_id;
        SELECT id FROM team_members WHERE team_id = _team_id AND user_id = _user_id INTO _team_member_id;

        IF EXISTS(SELECT name FROM projects WHERE LOWER(name) = LOWER(_project_name) AND team_id = _team_id)
        THEN
            RAISE 'PROJECT_EXISTS_ERROR:%', _project_name;
        END IF;

        IF is_null_or_empty(_client_id) IS TRUE AND is_null_or_empty(_client_name) IS FALSE
        THEN
            INSERT INTO clients (name, team_id) VALUES (_client_name, _team_id) RETURNING id INTO _client_id;
        END IF;

        INSERT INTO projects (name, key, notes, color_code, team_id, client_id, owner_id, status_id, health_id, priority_id, start_date,
                              end_date, folder_id, category_id, estimated_working_days, estimated_man_days, hours_per_day,
                              use_manual_progress, use_weighted_progress, use_time_progress, auto_assign_task_creator,
                              restrict_task_creation, phase_assignees_enabled, auto_assign_subtask_phase, restrict_tasks_to_assignee,
                              members_can_view_client_team, project_type, phase_label, auto_archive_on_sprint_complete)
        VALUES (_project_name, (_body ->> 'key')::TEXT, (_body ->> 'notes')::TEXT, (_body ->> 'color_code')::TEXT, _team_id,
                _client_id, _user_id, (_body ->> 'status_id')::UUID, (_body ->> 'health_id')::UUID,
                COALESCE((_body ->> 'priority_id')::UUID, (SELECT id FROM sys_project_priorities WHERE name = 'Medium' LIMIT 1)),
                (_body ->> 'start_date')::TIMESTAMPTZ, (_body ->> 'end_date')::TIMESTAMPTZ,
                (_body ->> 'folder_id')::UUID, (_body ->> 'category_id')::UUID,
                (_body ->> 'working_days')::INTEGER, (_body ->> 'man_days')::INTEGER, (_body ->> 'hours_per_day')::INTEGER,
                COALESCE((_body ->> 'use_manual_progress')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'use_weighted_progress')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'use_time_progress')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'auto_assign_task_creator')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'restrict_task_creation')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'phase_assignees_enabled')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'auto_assign_subtask_phase')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'restrict_tasks_to_assignee')::BOOLEAN, FALSE),
                COALESCE((_body ->> 'members_can_view_client_team')::BOOLEAN, FALSE),
                _project_type,
                CASE WHEN _is_software THEN 'Sprint' ELSE COALESCE((_body ->> 'phase_label')::TEXT, 'Phase') END,
                CASE
                    WHEN _is_software THEN COALESCE((_body ->> 'auto_archive_on_sprint_complete')::BOOLEAN, TRUE)
                    ELSE COALESCE((_body ->> 'auto_archive_on_sprint_complete')::BOOLEAN, TRUE)
                END)
        RETURNING id INTO _project_id;

        INSERT INTO project_logs (team_id, project_id, description)
        VALUES (_team_id, _project_id,
                REPLACE((_body ->> 'project_created_log')::TEXT, '@user',
                        (SELECT name FROM users WHERE id = _user_id)));

        INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id, task_list_group_by, board_group_by)
        VALUES (_team_member_id, (SELECT id FROM project_access_levels WHERE key = 'ADMIN'),
                _project_id,
                (SELECT id FROM roles WHERE team_id = _team_id AND default_role IS TRUE),
                'status',
                'status');

        IF EXISTS (SELECT 1 FROM team_default_task_statuses WHERE team_id = _team_id) THEN
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            SELECT name, _project_id, _team_id, category_id, sort_order, color_code, is_closed
            FROM team_default_task_statuses
            WHERE team_id = _team_id
            ORDER BY sort_order, created_at, id;
        ELSE
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('Backlog', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0, '#64748b', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('To Do', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 1, '#3b82f6', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('In Progress', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 2, '#0ea5e9', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('In Review', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 3, '#8b5cf6', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('QA', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 4, '#f59e0b', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('Blocked', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 5, '#ef4444', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 6, '#10b981', FALSE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('Closed', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 7, '#059669', TRUE);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
            VALUES ('Cancelled', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE LIMIT 1), 8, '#6b7280', FALSE);
        END IF;

        PERFORM insert_task_list_columns(_project_id);

        RETURN JSON_BUILD_OBJECT(
            'id', _project_id,
            'name', (_body ->> 'name')::TEXT,
            'project_type', _project_type
        );
    END;
    $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP FUNCTION IF EXISTS is_cancelled(uuid, uuid);

    DROP INDEX IF EXISTS idx_sys_task_status_categories_covering;
    CREATE INDEX IF NOT EXISTS idx_sys_task_status_categories_covering
      ON sys_task_status_categories(id, color_code, color_code_dark, is_done, is_doing, is_todo);

    DROP VIEW IF EXISTS tasks_with_status_view;
    CREATE OR REPLACE VIEW tasks_with_status_view(task_id, parent_task_id, is_todo, is_doing, is_done) AS
    SELECT tasks.id AS task_id,
           tasks.parent_task_id,
           stsc.is_todo,
           stsc.is_doing,
           stsc.is_done
    FROM tasks
             JOIN task_statuses ts ON tasks.status_id = ts.id
             JOIN sys_task_status_categories stsc ON ts.category_id = stsc.id
    WHERE tasks.archived IS FALSE;

    ALTER TABLE pt_task_statuses DROP COLUMN IF EXISTS is_closed;
    ALTER TABLE pt_statuses DROP COLUMN IF EXISTS is_closed;
    ALTER TABLE cpt_task_statuses DROP COLUMN IF EXISTS is_closed;
    ALTER TABLE team_default_task_statuses DROP COLUMN IF EXISTS is_closed;
    ALTER TABLE task_statuses DROP COLUMN IF EXISTS is_closed;

    DELETE FROM task_statuses
    WHERE category_id IN (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE);

    DELETE FROM team_default_task_statuses
    WHERE category_id IN (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE);

    DELETE FROM sys_task_status_categories WHERE is_cancelled IS TRUE;
    ALTER TABLE sys_task_status_categories DROP COLUMN IF EXISTS is_cancelled;
  `);
};
