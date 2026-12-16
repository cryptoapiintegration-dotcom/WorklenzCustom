'use strict';

/**
 * Migration: Fix Cancelled/Closed defects in DB functions and triggers:
 * - P1-1: Preserve completed_at on Done -> Closed transitions and reset to NULL on non-done (including Cancelled).
 * - P1-2: Exclude Cancelled subtasks from get_task_complete_ratio denominator.
 * - P2-2: Enforce is_closed = TRUE => category.is_done = TRUE across all status tables.
 * - P2-4: Skip duplicate pg_notify('db_task_status_changed') on Done -> Closed transitions.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    -- 1. P1-1: Preserve completed_at when transitioning between Done statuses (e.g. Done -> Closed)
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
                    WHEN _is_new_status_done THEN COALESCE(completed_at, CURRENT_TIMESTAMP)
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

    CREATE OR REPLACE FUNCTION task_status_change_trigger_fn() RETURNS trigger
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        IF EXISTS(SELECT 1
                  FROM sys_task_status_categories
                  WHERE id = (SELECT category_id FROM task_statuses WHERE id = NEW.status_id)
                    AND is_done IS TRUE)
        THEN
            NEW.completed_at = COALESCE(OLD.completed_at, CURRENT_TIMESTAMP);
        ELSE
            NEW.completed_at = NULL;
        END IF;

        RETURN NEW;
    END
    $$;

    -- 2. P1-2: Exclude Cancelled subtasks from get_task_complete_ratio denominator
    CREATE OR REPLACE FUNCTION get_task_complete_ratio(_task_id uuid) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _parent_task_done FLOAT = 0;
        _sub_tasks_done   FLOAT = 0;
        _sub_tasks_count  FLOAT = 0;
        _total_completed  FLOAT = 0;
        _total_tasks      FLOAT = 0;
        _ratio            FLOAT = 0;
    BEGIN
        -- Count total non-cancelled sub-tasks
        SELECT COUNT(*)
        FROM tasks
        WHERE parent_task_id = _task_id
          AND archived IS FALSE
          AND is_cancelled(status_id, project_id) IS NOT TRUE
        INTO _sub_tasks_count;

        -- If no active/done sub-tasks, this task's ratio is based on its own done status (leaf task)
        IF _sub_tasks_count = 0 THEN
            SELECT (CASE
                        WHEN EXISTS(SELECT 1
                                    FROM tasks_with_status_view
                                    WHERE tasks_with_status_view.task_id = _task_id
                                      AND is_done IS TRUE) THEN 100
                        ELSE 0 END)
            INTO _ratio;

            RETURN JSON_BUILD_OBJECT(
                'ratio', _ratio,
                'total_completed', 0,
                'total_tasks', 0
            );
        END IF;

        -- Check if parent task is marked as done
        SELECT (CASE
                    WHEN EXISTS(SELECT 1
                                FROM tasks_with_status_view
                                WHERE tasks_with_status_view.task_id = _task_id
                                  AND is_done IS TRUE) THEN 1
                    ELSE 0 END)
        INTO _parent_task_done;

        -- Count sub-tasks marked as done
        SELECT COUNT(*)
        FROM tasks_with_status_view
        WHERE parent_task_id = _task_id
          AND is_done IS TRUE
        INTO _sub_tasks_done;

        _total_completed = _parent_task_done + _sub_tasks_done;
        _total_tasks = _sub_tasks_count + 1;

        IF _total_tasks > 0 THEN
            _ratio = (_total_completed / _total_tasks) * 100;
        ELSE
            _ratio = 0;
        END IF;

        RETURN JSON_BUILD_OBJECT(
            'ratio', _ratio,
            'total_completed', _total_completed,
            'total_tasks', _total_tasks
        );
    END
    $$;

    -- 3. P2-4: Do not send duplicate done notification when transitioning Done -> Closed
    CREATE OR REPLACE FUNCTION tasks_task_subscriber_notify_done_trigger() RETURNS trigger
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        IF (EXISTS(SELECT 1
                   FROM sys_task_status_categories
                   WHERE id = (SELECT category_id FROM task_statuses WHERE id = NEW.status_id)
                     AND is_done IS TRUE)
            AND NOT EXISTS(SELECT 1
                           FROM sys_task_status_categories
                           WHERE id = (SELECT category_id FROM task_statuses WHERE id = OLD.status_id)
                             AND is_done IS TRUE))
        THEN
            PERFORM pg_notify('db_task_status_changed', NEW.id::TEXT);
        END IF;

        RETURN NEW;
    END
    $$;

    -- 4. P2-2: Enforce is_closed = TRUE => category.is_done = TRUE across all status tables
    UPDATE task_statuses
    SET is_closed = FALSE
    WHERE is_closed IS TRUE
      AND category_id NOT IN (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE);

    UPDATE team_default_task_statuses
    SET is_closed = FALSE
    WHERE is_closed IS TRUE
      AND category_id NOT IN (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE);

    UPDATE cpt_task_statuses
    SET is_closed = FALSE
    WHERE is_closed IS TRUE
      AND category_id NOT IN (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE);

    UPDATE pt_statuses
    SET is_closed = FALSE
    WHERE is_closed IS TRUE
      AND category_id NOT IN (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE);

    UPDATE pt_task_statuses
    SET is_closed = FALSE
    WHERE is_closed IS TRUE
      AND category_id NOT IN (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE);

    CREATE OR REPLACE FUNCTION validate_status_is_closed_category_fn() RETURNS trigger
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        IF NEW.is_closed IS TRUE THEN
            IF NOT EXISTS (
                SELECT 1
                FROM sys_task_status_categories
                WHERE id = NEW.category_id
                  AND is_done IS TRUE
            ) THEN
                RAISE EXCEPTION 'ERROR_IS_CLOSED_REQUIRES_DONE_CATEGORY';
            END IF;
        END IF;
        RETURN NEW;
    END
    $$;

    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON task_statuses;
    CREATE TRIGGER trg_validate_status_is_closed_category
        BEFORE INSERT OR UPDATE OF is_closed, category_id
        ON task_statuses
        FOR EACH ROW
        WHEN (NEW.is_closed IS TRUE)
    EXECUTE FUNCTION validate_status_is_closed_category_fn();

    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON team_default_task_statuses;
    CREATE TRIGGER trg_validate_status_is_closed_category
        BEFORE INSERT OR UPDATE OF is_closed, category_id
        ON team_default_task_statuses
        FOR EACH ROW
        WHEN (NEW.is_closed IS TRUE)
    EXECUTE FUNCTION validate_status_is_closed_category_fn();

    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON cpt_task_statuses;
    CREATE TRIGGER trg_validate_status_is_closed_category
        BEFORE INSERT OR UPDATE OF is_closed, category_id
        ON cpt_task_statuses
        FOR EACH ROW
        WHEN (NEW.is_closed IS TRUE)
    EXECUTE FUNCTION validate_status_is_closed_category_fn();

    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON pt_statuses;
    CREATE TRIGGER trg_validate_status_is_closed_category
        BEFORE INSERT OR UPDATE OF is_closed, category_id
        ON pt_statuses
        FOR EACH ROW
        WHEN (NEW.is_closed IS TRUE)
    EXECUTE FUNCTION validate_status_is_closed_category_fn();

    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON pt_task_statuses;
    CREATE TRIGGER trg_validate_status_is_closed_category
        BEFORE INSERT OR UPDATE OF is_closed, category_id
        ON pt_task_statuses
        FOR EACH ROW
        WHEN (NEW.is_closed IS TRUE)
    EXECUTE FUNCTION validate_status_is_closed_category_fn();
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON pt_task_statuses;
    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON pt_statuses;
    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON cpt_task_statuses;
    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON team_default_task_statuses;
    DROP TRIGGER IF EXISTS trg_validate_status_is_closed_category ON task_statuses;
    DROP FUNCTION IF EXISTS validate_status_is_closed_category_fn();

    CREATE OR REPLACE FUNCTION tasks_task_subscriber_notify_done_trigger() RETURNS trigger
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        IF (EXISTS(SELECT 1
                   FROM sys_task_status_categories
                   WHERE id = (SELECT category_id FROM task_statuses WHERE id = NEW.status_id)
                     AND is_done IS TRUE))
        THEN
            PERFORM pg_notify('db_task_status_changed', NEW.id::TEXT);
        END IF;

        RETURN NEW;
    END
    $$;

    CREATE OR REPLACE FUNCTION task_status_change_trigger_fn() RETURNS trigger
        LANGUAGE plpgsql
    AS
    $$
    BEGIN
        IF EXISTS(SELECT 1
                  FROM sys_task_status_categories
                  WHERE id = (SELECT category_id FROM task_statuses WHERE id = NEW.status_id)
                    AND is_done IS TRUE)
        THEN
            NEW.completed_at = CURRENT_TIMESTAMP;
        ELSE
            NEW.completed_at = NULL;
        END IF;

        RETURN NEW;
    END
    $$;

    CREATE OR REPLACE FUNCTION get_task_complete_ratio(_task_id uuid) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _parent_task_done FLOAT = 0;
        _sub_tasks_done   FLOAT = 0;
        _sub_tasks_count  FLOAT = 0;
        _total_completed  FLOAT = 0;
        _total_tasks      FLOAT = 0;
        _ratio            FLOAT = 0;
    BEGIN
        SELECT COUNT(*) FROM tasks WHERE parent_task_id = _task_id AND archived IS FALSE INTO _sub_tasks_count;

        IF _sub_tasks_count = 0 THEN
            SELECT (CASE
                        WHEN EXISTS(SELECT 1
                                    FROM tasks_with_status_view
                                    WHERE tasks_with_status_view.task_id = _task_id
                                      AND is_done IS TRUE) THEN 100
                        ELSE 0 END)
            INTO _ratio;

            RETURN JSON_BUILD_OBJECT(
                'ratio', _ratio,
                'total_completed', 0,
                'total_tasks', 0
            );
        END IF;

        SELECT (CASE
                    WHEN EXISTS(SELECT 1
                                FROM tasks_with_status_view
                                WHERE tasks_with_status_view.task_id = _task_id
                                  AND is_done IS TRUE) THEN 1
                    ELSE 0 END)
        INTO _parent_task_done;

        SELECT COUNT(*)
        FROM tasks_with_status_view
        WHERE parent_task_id = _task_id
          AND is_done IS TRUE
        INTO _sub_tasks_done;

        _total_completed = _parent_task_done + _sub_tasks_done;
        _total_tasks = _sub_tasks_count + 1;

        IF _total_tasks > 0 THEN
            _ratio = (_total_completed / _total_tasks) * 100;
        ELSE
            _ratio = 0;
        END IF;

        RETURN JSON_BUILD_OBJECT(
            'ratio', _ratio,
            'total_completed', _total_completed,
            'total_tasks', _total_tasks
        );
    END
    $$;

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
  `);
};
