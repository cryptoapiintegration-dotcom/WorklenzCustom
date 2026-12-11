'use strict';

/**
 * Migration: Set 7 WorklenzCustom default task statuses out of the box
 * in `complete_account_setup` (onboarding) and `create_project` (general & software fallback
 * when `team_default_task_statuses` is not configured), preserving the `deleted_at IS NULL`
 * guard on `clients` lookup.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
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

        -- Update team name
        UPDATE teams SET name = TRIM((_body ->> 'team_name')::TEXT) WHERE id = _team_id AND user_id = _user_id;

        -- Create the project
        INSERT INTO projects (name, team_id, owner_id, color_code, status_id, key)
        VALUES ((_body ->> 'project_name')::TEXT, _team_id, _user_id, '#3b7ad4',
                (SELECT id FROM sys_project_statuses WHERE is_default IS TRUE), (_body ->> 'key')::TEXT)
        RETURNING id INTO _project_id;

        -- Insert 7 WorklenzCustom default task statuses
        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('Backlog', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0, '#64748b');

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('To Do', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 1, '#3b82f6')
        RETURNING id INTO _default_status_id;

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('In Progress', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 2, '#0ea5e9');

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('In Review', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 3, '#8b5cf6');

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('QA', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 4, '#f59e0b');

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('Blocked', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 5, '#ef4444');

        INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
        VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 6, '#10b981');

        SELECT id FROM team_members WHERE user_id = _user_id AND team_id = _team_id INTO _team_member_id;

        INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id)
        VALUES (_team_member_id, (SELECT id FROM project_access_levels WHERE key = 'PROJECT_MANAGER'),
                _project_id,
                (SELECT id FROM roles WHERE team_id = _team_id AND default_role IS TRUE))
        RETURNING id INTO _project_member_id;

        -- Insert tasks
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

        -- Insert team members if available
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

        -- insert default columns for task list
        PERFORM insert_task_list_columns(_project_id);

        UPDATE users SET setup_completed = TRUE WHERE id = _user_id;

        -- Update organization name
        UPDATE organizations SET organization_name = TRIM((_body ->> 'team_name')::TEXT) WHERE user_id = _user_id;

        --insert user data
        INSERT INTO users_data (user_id, organization_name, contact_number, contact_number_secondary, trial_in_progress,
                                trial_expire_date, subscription_status)
        VALUES (_user_id, TRIM((_body ->> 'team_name')::TEXT), NULL, NULL, TRUE, CURRENT_DATE + INTERVAL '14 days',
                'trialing')
        ON CONFLICT (user_id) DO UPDATE SET organization_name = TRIM((_body ->> 'team_name')::TEXT);

        RETURN JSON_BUILD_OBJECT('id', _project_id, 'members', _members);
    END;
    $$;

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
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            SELECT name, _project_id, _team_id, category_id, sort_order, color_code
            FROM team_default_task_statuses
            WHERE team_id = _team_id
            ORDER BY sort_order, created_at, id;
        ELSE
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('Backlog', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0, '#64748b');
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('To Do', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 1, '#3b82f6');
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('In Progress', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 2, '#0ea5e9');
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('In Review', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 3, '#8b5cf6');
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('QA', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 4, '#f59e0b');
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('Blocked', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 5, '#ef4444');
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 6, '#10b981');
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

        INSERT INTO task_statuses (name, project_id, team_id, category_id)
        VALUES ('To do', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE))
        RETURNING id INTO _default_status_id;

        INSERT INTO task_statuses (name, project_id, team_id, category_id)
        VALUES ('Doing', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE));

        INSERT INTO task_statuses (name, project_id, team_id, category_id)
        VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE));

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
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
            SELECT name, _project_id, _team_id, category_id, sort_order, color_code
            FROM team_default_task_statuses
            WHERE team_id = _team_id
            ORDER BY sort_order, created_at, id;
        ELSIF _is_software THEN
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('Backlog', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('Todo', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 1);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('In Progress', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 2);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('In Review', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 3);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 4);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('Blocked', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 5);
        ELSE
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('To Do', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('Doing', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 1);
            INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
            VALUES ('Done', _project_id, _team_id, (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 2);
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
