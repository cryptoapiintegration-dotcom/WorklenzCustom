'use strict';

/**
 * Migration: task priority becomes optional ("No priority" is NULL).
 *
 * Drops NOT NULL from the task priority columns and redefines the functions that either
 * forced a default priority or could not set, keep or match a NULL one. Existing rows are
 * not changed.
 *
 * import_tasks_from_template also stops reading project_members.user_id: the column does not exist,
 * so every import from a task template failed.
 *
 * update_task keeps the assignee handling of 1798300000000 and now writes priority_id only
 * when the key is present in the body.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

const TABLES = ['tasks', 'cpt_tasks', 'pt_tasks', 'task_recurring_templates'];

/** Fragments that differ between the previous function bodies and the new ones. */
const PREVIOUS = {
  taskPriority: "COALESCE((_body ->> 'priority_id')::UUID, (SELECT id FROM task_priorities WHERE value = 1))",
  quickTaskPriority: "COALESCE((_body ->> 'priority_id')::UUID, (SELECT id FROM task_priorities WHERE value = 1))",
  homeTaskPriority: "(SELECT id FROM task_priorities WHERE value = 1)",
  quickPtTaskPriority: "COALESCE((_body ->> 'priority_id')::UUID, (SELECT id FROM task_priorities WHERE value = 1))",
  onboardingPriority: "(SELECT id FROM task_priorities WHERE value = 1)",
  templatePriorityDeclaration: "\n        _default_priority_id UUID;",
  templatePrioritySelect: "\n\n        SELECT id INTO _default_priority_id\n        FROM task_priorities WHERE value = 1;",
  templatePriority: "_default_priority_id",
  sortHasPriorityColumn: "",
  sortPriorityAssignment: "COALESCE($3, priority_id)",
  sortHasPriorityArgument: "_update_record.task_id;\n",
  ptSortFromPriority: "priority_id = _from_group",
  templateGuestMembership: "pm.user_id = _user_id",
  updatePriority: "(_body ->> 'priority_id')::UUID",
};

const NULLABLE = {
  taskPriority: "(_body ->> 'priority_id')::UUID",
  quickTaskPriority: "(_body ->> 'priority_id')::UUID",
  homeTaskPriority: "(_body ->> 'priority_id')::UUID",
  quickPtTaskPriority: "(_body ->> 'priority_id')::UUID",
  onboardingPriority: "NULL",
  templatePriorityDeclaration: "",
  templatePrioritySelect: "",
  templatePriority: "NULL",
  sortHasPriorityColumn: ",\n            (item::jsonb ? 'priority_id') as has_priority",
  sortPriorityAssignment: "CASE WHEN $5 THEN $3 ELSE priority_id END",
  sortHasPriorityArgument: "_update_record.task_id,\n            _update_record.has_priority;\n",
  ptSortFromPriority: "priority_id IS NOT DISTINCT FROM _from_group",
  templateGuestMembership: "pm.team_member_id = tm.id",
  updatePriority: "CASE\n                            WHEN (_body::jsonb ? 'priority_id') THEN (_body ->> 'priority_id')::UUID\n                            ELSE priority_id\n                        END",
};

const functions = (p) => [
  `
CREATE OR REPLACE FUNCTION public.create_task(_body json)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
    _assignee                     TEXT;
    _attachment_id                TEXT;
    _assignee_id                  UUID;
    _task_id                      UUID;
    _label                        JSON;
    _auto_assign_task_creator     BOOLEAN;
    _auto_assign_subtask_phase    BOOLEAN;
    _parent_phase_id              UUID;
    _phase_id_to_assign           UUID;
    _reporter_id                  UUID;
    _project_id                   UUID;
    _team_id                      UUID;
    _team_member_id               UUID;
    _is_admin                     BOOLEAN;
    _already_assigned             BOOLEAN := FALSE;
    _parent_task_id               UUID;
BEGIN
    _reporter_id = (_body ->> 'reporter_id')::UUID;
    _project_id = (_body ->> 'project_id')::UUID;
    _team_id = (_body ->> 'team_id')::UUID;
    _parent_task_id = (_body ->> 'parent_task_id')::UUID;

    IF _parent_task_id IS NOT NULL THEN
        SELECT p.auto_assign_subtask_phase, tp.phase_id
        INTO _auto_assign_subtask_phase, _parent_phase_id
        FROM projects p
        LEFT JOIN task_phase tp ON tp.task_id = _parent_task_id
        WHERE p.id = _project_id;
    END IF;

    IF (_body ->> 'phase_id')::UUID IS NOT NULL THEN
        _phase_id_to_assign := (_body ->> 'phase_id')::UUID;
    ELSIF _auto_assign_subtask_phase IS TRUE AND _parent_phase_id IS NOT NULL THEN
        _phase_id_to_assign := _parent_phase_id;
    ELSE
        _phase_id_to_assign := NULL;
    END IF;

    INSERT INTO tasks (name, done, priority_id, project_id, reporter_id, start_date, end_date, total_minutes,
                       description, parent_task_id, status_id, sort_order)
    VALUES (TRIM((_body ->> 'name')::TEXT), (FALSE),
            ${p.taskPriority},
            _project_id,
            _reporter_id,
            (_body ->> 'start')::TIMESTAMPTZ,
            (_body ->> 'end')::TIMESTAMPTZ,
            COALESCE((_body ->> 'total_minutes')::NUMERIC, 0),
            (_body ->> 'description')::TEXT,
            _parent_task_id,
            (_body ->> 'status_id')::UUID,
            COALESCE((SELECT MAX(sort_order) + 1 FROM tasks WHERE project_id = _project_id), 0))
    RETURNING id INTO _task_id;

    IF _phase_id_to_assign IS NOT NULL THEN
        PERFORM handle_on_task_phase_change(_task_id, _phase_id_to_assign);
    END IF;

    FOR _assignee IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'assignees')::JSON)
        LOOP
            _assignee_id = TRIM('"' FROM _assignee)::UUID;
            PERFORM create_task_assignee(_assignee_id, _project_id, _task_id, _reporter_id);

            IF _assignee_id IN (
                SELECT id FROM team_members WHERE user_id = _reporter_id
            ) THEN
                _already_assigned := TRUE;
            END IF;
        END LOOP;

    FOR _attachment_id IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'attachments')::JSON)
        LOOP
            UPDATE task_attachments SET task_id = _task_id WHERE id = TRIM('"' FROM _attachment_id)::UUID;
        END LOOP;

    FOR _label IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'labels')::JSON)
        LOOP
            PERFORM assign_or_create_label(_team_id, _task_id, (_label ->> 'name')::TEXT, (_label ->> 'color')::TEXT);
        END LOOP;

    IF _already_assigned IS FALSE THEN
        SELECT auto_assign_task_creator INTO _auto_assign_task_creator
        FROM projects
        WHERE id = _project_id;

        IF _auto_assign_task_creator IS TRUE THEN
            SELECT tm.id, (r.admin_role OR r.owner) INTO _team_member_id, _is_admin
            FROM team_members tm
            INNER JOIN roles r ON tm.role_id = r.id
            WHERE tm.user_id = _reporter_id
              AND tm.team_id = _team_id;

            IF _team_member_id IS NOT NULL THEN
                IF NOT EXISTS (
                    SELECT 1
                    FROM project_members
                    WHERE project_id = _project_id
                      AND team_member_id = _team_member_id
                ) THEN
                    IF _is_admin IS TRUE THEN
                        PERFORM create_task_assignee(_team_member_id, _project_id, _task_id, _reporter_id);
                    END IF;
                ELSE
                    PERFORM create_task_assignee(_team_member_id, _project_id, _task_id, _reporter_id);
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN get_task_form_view_model(_reporter_id, _team_id, _task_id, _project_id);
END;
$function$;
`,
  `
CREATE OR REPLACE FUNCTION public.create_quick_task(_body json)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
    _task_id                      UUID;
    _parent_task                  UUID;
    _status_id                    UUID;
    _priority_id                  UUID;
    _start_date                   TIMESTAMP;
    _end_date                     TIMESTAMP;
    _schedule_id                  UUID;
    _description                  TEXT;
    _next_sort_order              INTEGER;
    _auto_assign_task_creator     BOOLEAN;
    _auto_assign_subtask_phase    BOOLEAN;
    _parent_phase_id              UUID;
    _reporter_id                  UUID;
    _project_id                   UUID;
    _team_id                      UUID;
    _team_member_id               UUID;
    _is_admin                     BOOLEAN;
    _phase_id_to_assign           UUID;
    _skip_auto_assign             BOOLEAN;
BEGIN
    _reporter_id      = (_body ->> 'reporter_id')::UUID;
    _project_id       = (_body ->> 'project_id')::UUID;
    _parent_task      = (_body ->> 'parent_task_id')::UUID;
    _schedule_id      = (_body ->> 'schedule_id')::UUID;
    _description      = (_body ->> 'description')::TEXT;
    _skip_auto_assign = COALESCE((_body ->> 'skip_auto_assign')::BOOLEAN, FALSE);

    IF _parent_task IS NOT NULL THEN
        SELECT p.auto_assign_subtask_phase, tp.phase_id
        INTO _auto_assign_subtask_phase, _parent_phase_id
        FROM projects p
        LEFT JOIN task_phase tp ON tp.task_id = _parent_task
        WHERE p.id = _project_id;
    END IF;

    IF (_body ->> 'phase_id')::UUID IS NOT NULL THEN
        _phase_id_to_assign := (_body ->> 'phase_id')::UUID;
    ELSIF _auto_assign_subtask_phase IS TRUE AND _parent_phase_id IS NOT NULL THEN
        _phase_id_to_assign := _parent_phase_id;
    ELSE
        _phase_id_to_assign := NULL;
    END IF;

    _status_id := COALESCE(
        (_body ->> 'status_id')::UUID,
        (SELECT id
         FROM task_statuses
         WHERE project_id = _project_id
           AND category_id IN (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE)
         LIMIT 1)
    );
    _priority_id := ${p.quickTaskPriority};
    _start_date  := (_body ->> 'start_date')::TIMESTAMP;
    _end_date    := (_body ->> 'end_date')::TIMESTAMP;

    SELECT COALESCE(MAX(GREATEST(
        COALESCE(sort_order, 0),
        COALESCE(roadmap_sort_order, 0),
        COALESCE(status_sort_order, 0),
        COALESCE(priority_sort_order, 0),
        COALESCE(phase_sort_order, 0),
        COALESCE(member_sort_order, 0)
    )) + 1, 0)
    INTO _next_sort_order
    FROM tasks
    WHERE project_id = _project_id;

    INSERT INTO tasks (
        name,
        priority_id,
        project_id,
        reporter_id,
        status_id,
        parent_task_id,
        sort_order,
        roadmap_sort_order,
        status_sort_order,
        priority_sort_order,
        phase_sort_order,
        member_sort_order,
        start_date,
        end_date,
        schedule_id,
        description
    )
    VALUES (
        SUBSTRING(TRIM((_body ->> 'name')::TEXT), 1, 250),
        _priority_id,
        _project_id,
        _reporter_id,
        _status_id,
        _parent_task,
        _next_sort_order,
        _next_sort_order,
        _next_sort_order,
        _next_sort_order,
        _next_sort_order,
        _next_sort_order,
        _start_date,
        _end_date,
        _schedule_id,
        _description
    )
    RETURNING id INTO _task_id;

    PERFORM handle_on_task_phase_change(_task_id, _phase_id_to_assign);

    SELECT auto_assign_task_creator, team_id
    INTO _auto_assign_task_creator, _team_id
    FROM projects
    WHERE id = _project_id;

    IF _auto_assign_task_creator IS TRUE AND _skip_auto_assign IS FALSE THEN
        SELECT tm.id, (r.admin_role OR r.owner)
        INTO _team_member_id, _is_admin
        FROM team_members tm
        INNER JOIN roles r ON tm.role_id = r.id
        WHERE tm.user_id = _reporter_id
          AND tm.team_id = _team_id;

        IF _team_member_id IS NOT NULL THEN
            IF NOT EXISTS (
                SELECT 1 FROM project_members
                WHERE project_id = _project_id
                  AND team_member_id = _team_member_id
            ) THEN
                IF _is_admin IS TRUE THEN
                    PERFORM create_task_assignee(_team_member_id, _project_id, _task_id, _reporter_id);
                END IF;
            ELSE
                PERFORM create_task_assignee(_team_member_id, _project_id, _task_id, _reporter_id);
            END IF;
        END IF;
    END IF;

    RETURN get_single_task(_task_id);
END;
$function$;
`,
  `
CREATE OR REPLACE FUNCTION public.create_home_task(_body json)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
    _task_id UUID;
BEGIN

    INSERT INTO tasks (name, end_date, priority_id, project_id, reporter_id, status_id, sort_order)
    VALUES (TRIM((_body ->> 'name')::TEXT),
            (_body ->> 'end_date')::TIMESTAMP,
            ${p.homeTaskPriority},
            (_body ->> 'project_id')::UUID,
            (_body ->> 'reporter_id')::UUID,

               -- This should be came from client side later
            (SELECT id
             FROM task_statuses
             WHERE project_id = (_body ->> 'project_id')::UUID
               AND category_id IN (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE)
             LIMIT 1),
            COALESCE((SELECT MAX(sort_order) + 1 FROM tasks WHERE project_id = (_body ->> 'project_id')::UUID), 0))
    RETURNING id INTO _task_id;

    -- RETURN(SELECT id FROM team_members WHERE user_id=(_body ->> 'reporter_id')::UUID AND team_id=(_body ->> 'team_id')::UUID);

    RETURN home_task_form_view_model((_body ->> 'reporter_id')::UUID, (_body ->> 'team_id')::UUID, _task_id,
                                     (_body ->> 'project_id')::UUID);
END;
$function$;
`,
  `
CREATE OR REPLACE FUNCTION public.create_quick_pt_task(_body json)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
    _task_id     UUID;
    _parent_task UUID;
    _status_id   UUID;
    _priority_id UUID;
    _next_sort   INTEGER;
BEGIN

    _parent_task = (_body ->> 'parent_task_id')::UUID;
    _status_id = COALESCE(
            (_body ->> 'status_id')::UUID,
            (SELECT id
             FROM cpt_task_statuses
             WHERE template_id = (_body ->> 'template_id')::UUID
               AND category_id IN (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE)
             LIMIT 1)
        );
    _priority_id = ${p.quickPtTaskPriority};

    -- Calculate next sort order across all sort columns
    SELECT COALESCE(MAX(GREATEST(
        COALESCE(sort_order, 0),
        COALESCE(status_sort_order, 0),
        COALESCE(priority_sort_order, 0),
        COALESCE(phase_sort_order, 0)
    )) + 1, 0)
    INTO _next_sort
    FROM cpt_tasks
    WHERE template_id = (_body ->> 'template_id')::UUID;

    INSERT INTO cpt_tasks(name, priority_id, template_id, status_id, parent_task_id,
                          sort_order, status_sort_order, priority_sort_order, phase_sort_order,
                          task_no)
    VALUES (TRIM((_body ->> 'name')::TEXT),
            _priority_id,
            (_body ->> 'template_id')::UUID,

               -- This should be came from client side later
            _status_id, _parent_task,
            _next_sort, _next_sort, _next_sort, _next_sort,
            ((SELECT COUNT(*) FROM cpt_tasks WHERE template_id = (_body ->> 'template_id')::UUID) + 1))
    RETURNING id INTO _task_id;

    PERFORM handle_on_pt_task_phase_change(_task_id, (_body ->> 'phase_id')::UUID);

    RETURN get_single_pt_task(_task_id);
END;
$function$;
`,
  `
CREATE OR REPLACE FUNCTION public.complete_account_setup(_user_id uuid, _team_id uuid, _body json)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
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
                VALUES (TRIM('"' FROM _task)::TEXT, ${p.onboardingPriority}, _project_id, _user_id,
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
    $function$;
`,
  `
CREATE OR REPLACE FUNCTION public.import_tasks_from_template(_project_id uuid, _user_id uuid, _tasks json)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
    DECLARE
        _task                JSON;
        _subtask             JSON;
        _grandchild          JSON;
        _max_sort            INT;
        _task_id_new         UUID;
        _subtask_id_new      UUID;
        _grandchild_id_new   UUID;
        _default_status_id   UUID;${p.templatePriorityDeclaration}
        _team_id             UUID;
    BEGIN
        SELECT team_id INTO _team_id FROM projects WHERE id = _project_id;

        IF _team_id IS NULL THEN
            RAISE EXCEPTION 'Project not found';
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM team_members tm
            WHERE tm.team_id = _team_id
              AND tm.user_id = _user_id
              AND tm.active IS TRUE
              AND (
                  tm.is_guest IS FALSE
                  OR EXISTS (
                      SELECT 1 FROM project_members pm
                      WHERE pm.project_id = _project_id
                        AND ${p.templateGuestMembership}
                  )
              )
        ) THEN
            RAISE EXCEPTION 'Access denied: user does not have permission to import tasks into this project';
        END IF;

        SELECT COALESCE((SELECT MAX(sort_order) FROM tasks WHERE project_id = _project_id), 0)
        INTO _max_sort;

        SELECT id INTO _default_status_id
        FROM task_statuses
        WHERE project_id = _project_id
          AND category_id IN (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE)
        LIMIT 1;${p.templatePrioritySelect}

        FOR _task IN SELECT * FROM JSON_ARRAY_ELEMENTS(_tasks)
        LOOP
            _max_sort := _max_sort + 1;

            INSERT INTO tasks (
                name, priority_id, project_id, reporter_id, status_id,
                sort_order, roadmap_sort_order,
                status_sort_order, priority_sort_order, phase_sort_order, member_sort_order,
                total_minutes
            )
            VALUES (
                TRIM((_task ->> 'name')::TEXT),
                ${p.templatePriority}, _project_id, _user_id, _default_status_id,
                _max_sort, _max_sort, _max_sort, _max_sort, _max_sort, _max_sort,
                COALESCE((_task ->> 'total_minutes')::NUMERIC, 0)
            )
            RETURNING id INTO _task_id_new;

            INSERT INTO task_activity_logs (task_id, team_id, attribute_type, user_id, log_type, old_value, new_value, project_id)
            VALUES (_task_id_new, _team_id, 'status', _user_id, 'update', NULL, _default_status_id, _project_id);

            IF (_task -> 'sub_tasks') IS NOT NULL AND JSON_ARRAY_LENGTH(_task -> 'sub_tasks') > 0 THEN
                FOR _subtask IN SELECT * FROM JSON_ARRAY_ELEMENTS(_task -> 'sub_tasks')
                LOOP
                    _max_sort := _max_sort + 1;

                    INSERT INTO tasks (
                        name, priority_id, project_id, reporter_id, status_id,
                        parent_task_id,
                        sort_order, roadmap_sort_order,
                        status_sort_order, priority_sort_order, phase_sort_order, member_sort_order,
                        total_minutes
                    )
                    VALUES (
                        TRIM((_subtask ->> 'name')::TEXT),
                        ${p.templatePriority}, _project_id, _user_id, _default_status_id,
                        _task_id_new,
                        _max_sort, _max_sort, _max_sort, _max_sort, _max_sort, _max_sort,
                        COALESCE((_subtask ->> 'total_minutes')::NUMERIC, 0)
                    )
                    RETURNING id INTO _subtask_id_new;

                    INSERT INTO task_activity_logs (task_id, team_id, attribute_type, user_id, log_type, old_value, new_value, project_id)
                    VALUES (_subtask_id_new, _team_id, 'status', _user_id, 'update', NULL, _default_status_id, _project_id);

                    IF (_subtask -> 'sub_tasks') IS NOT NULL AND JSON_ARRAY_LENGTH(_subtask -> 'sub_tasks') > 0 THEN
                        FOR _grandchild IN SELECT * FROM JSON_ARRAY_ELEMENTS(_subtask -> 'sub_tasks')
                        LOOP
                            _max_sort := _max_sort + 1;

                            INSERT INTO tasks (
                                name, priority_id, project_id, reporter_id, status_id,
                                parent_task_id,
                                sort_order, roadmap_sort_order,
                                status_sort_order, priority_sort_order, phase_sort_order, member_sort_order,
                                total_minutes
                            )
                            VALUES (
                                TRIM((_grandchild ->> 'name')::TEXT),
                                ${p.templatePriority}, _project_id, _user_id, _default_status_id,
                                _subtask_id_new,
                                _max_sort, _max_sort, _max_sort, _max_sort, _max_sort, _max_sort,
                                COALESCE((_grandchild ->> 'total_minutes')::NUMERIC, 0)
                            )
                            RETURNING id INTO _grandchild_id_new;

                            INSERT INTO task_activity_logs (task_id, team_id, attribute_type, user_id, log_type, old_value, new_value, project_id)
                            VALUES (_grandchild_id_new, _team_id, 'status', _user_id, 'update', NULL, _default_status_id, _project_id);
                        END LOOP;
                    END IF;
                END LOOP;
            END IF;
        END LOOP;

        RETURN JSON_BUILD_OBJECT('id', _project_id);
    END;
    $function$;
`,
  `
CREATE OR REPLACE FUNCTION public.update_task_sort_orders_bulk(_updates json, _group_by text DEFAULT 'status'::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    _update_record RECORD;
    _sort_column TEXT;
    _sql TEXT;
BEGIN
    -- Get the appropriate sort column based on grouping
    _sort_column := get_sort_column_name(_group_by);

    -- Process each update record
    FOR _update_record IN
        SELECT
            (item->>'task_id')::uuid as task_id,
            (item->>'sort_order')::int as sort_order,
            (item->>'status_id')::uuid as status_id,
            (item->>'priority_id')::uuid as priority_id,
            (item->>'phase_id')::uuid as phase_id${p.sortHasPriorityColumn}
        FROM json_array_elements(_updates) as item
    LOOP
        -- Update the grouping-specific sort column and other fields
        _sql := 'UPDATE tasks SET ' || _sort_column || ' = $1, ' ||
                'status_id = COALESCE($2, status_id), ' ||
                'priority_id = ${p.sortPriorityAssignment}, ' ||
                'updated_at = CURRENT_TIMESTAMP ' ||
                'WHERE id = $4';

        EXECUTE _sql USING
            _update_record.sort_order,
            _update_record.status_id,
            _update_record.priority_id,
            ${p.sortHasPriorityArgument}
        -- Handle phase updates separately since it's in a different table
        IF _update_record.phase_id IS NOT NULL THEN
            INSERT INTO task_phase (task_id, phase_id)
            VALUES (_update_record.task_id, _update_record.phase_id)
            ON CONFLICT (task_id) DO UPDATE SET phase_id = _update_record.phase_id;
        END IF;
    END LOOP;
END;
$function$;
`,
  `
CREATE OR REPLACE FUNCTION public.handle_pt_task_list_sort_order_change(_body json)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    _from_index INT;
    _to_index   INT;
    _task_id    UUID;
    _template_id UUID;
    _from_group UUID;
    _to_group   UUID;
    _group_by   TEXT;
BEGIN
    _template_id = (_body ->> 'template_id')::UUID;
    _task_id = (_body ->> 'task_id')::UUID;
    _from_index = (_body ->> 'from_index')::INT;
    _to_index = (_body ->> 'to_index')::INT;
    _from_group = (_body ->> 'from_group')::UUID;
    _to_group = (_body ->> 'to_group')::UUID;
    _group_by = (_body ->> 'group_by')::TEXT;

    IF (_from_group <> _to_group OR (_from_group <> _to_group) IS NULL)
    THEN
        IF (_group_by = 'status')
        THEN
            UPDATE cpt_tasks SET status_id = _to_group WHERE id = _task_id AND status_id = _from_group;
        END IF;

        IF (_group_by = 'priority')
        THEN
            UPDATE cpt_tasks SET priority_id = _to_group WHERE id = _task_id AND ${p.ptSortFromPriority};
        END IF;

        IF (_group_by = 'phase')
        THEN
            IF (is_null_or_empty(_to_group) IS FALSE)
            THEN
                INSERT INTO cpt_task_phases (task_id, phase_id)
                VALUES (_task_id, _to_group)
                ON CONFLICT (task_id) DO UPDATE SET phase_id = _to_group;
            END IF;
            IF (is_null_or_empty(_to_group) IS TRUE)
            THEN
                DELETE
                FROM cpt_task_phases
                WHERE task_id = _task_id;
            END IF;

        END IF;

        IF ((_body ->> 'to_last_index')::BOOLEAN IS TRUE AND _from_index < _to_index)
        THEN
            PERFORM handle_pt_task_list_sort_inside_group(_from_index, _to_index, _task_id, _template_id);
        ELSE
            PERFORM handle_pt_task_list_sort_between_groups(_from_index, _to_index, _task_id, _template_id);
        END IF;
    ELSE
        PERFORM handle_pt_task_list_sort_inside_group(_from_index, _to_index, _task_id, _template_id);
    END IF;
END
$function$;
`,
  `
CREATE OR REPLACE FUNCTION update_task(_body json) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _assignee      TEXT;
    _assignee_id   UUID;
    _label         JSON;
    _old_assignees JSON;
    _new_assignees JSON;
BEGIN
    UPDATE tasks
    SET name          = TRIM((_body ->> 'name')::TEXT),
        start_date    = (_body ->> 'start')::TIMESTAMPTZ,
        end_date      = (_body ->> 'end')::TIMESTAMPTZ,
        priority_id   = ${p.updatePriority},
        description   = COALESCE(TRIM((_body ->> 'description')::TEXT), description),
        total_minutes = (_body ->> 'total_minutes')::NUMERIC,
        status_id     = (_body ->> 'status_id')::UUID
    WHERE id = (_body ->> 'id')::UUID;

    SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
    INTO _old_assignees
    FROM (
             SELECT team_member_id,
                    (SELECT user_id FROM team_members WHERE id = tasks_assignees.team_member_id),
                    (SELECT team_id FROM team_members WHERE id = tasks_assignees.team_member_id)
             FROM tasks_assignees
             WHERE task_id = (_body ->> 'id')::UUID
         ) rec;

    -- remove only the people who are no longer assigned
    DELETE FROM tasks_assignees
    WHERE task_id = (_body ->> 'id')::UUID
      AND NOT (team_member_id = ANY
               (ARRAY(SELECT JSON_ARRAY_ELEMENTS_TEXT((_body ->> 'assignees')::JSON))::UUID[]));

    FOR _assignee IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'assignees')::JSON)
        LOOP
            _assignee_id = TRIM('"' FROM _assignee)::UUID;

            -- an existing assignee keeps the row and its assigned_by
            IF NOT EXISTS(SELECT 1
                          FROM tasks_assignees
                          WHERE task_id = (_body ->> 'id')::UUID
                            AND team_member_id = _assignee_id)
            THEN
                PERFORM create_task_assignee(_assignee_id, (_body ->> 'project_id')::UUID, (_body ->> 'id')::UUID,
                                         (_body ->> 'reporter_id')::UUID);
            END IF;
        END LOOP;

    IF ((_body ->> 'inline')::BOOLEAN IS FALSE)
    THEN
        DELETE FROM task_labels WHERE task_id = (_body ->> 'id')::UUID;
        FOR _label IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'labels')::JSON)
            LOOP
                PERFORM assign_or_create_label((_body ->> 'team_id')::UUID, (_body ->> 'id')::UUID,
                                               (_label ->> 'name')::TEXT,
                                               (_label ->> 'color')::TEXT);
            END LOOP;
    END IF;

    SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
    INTO _new_assignees
    FROM (
             SELECT team_member_id,
                    (SELECT user_id FROM team_members WHERE id = tasks_assignees.team_member_id),
                    (SELECT team_id FROM team_members WHERE id = tasks_assignees.team_member_id)
             FROM tasks_assignees
             WHERE task_id = (_body ->> 'id')::UUID
         ) rec;

    RETURN JSON_BUILD_OBJECT(
        'id', (_body ->> 'id')::UUID,
        'name', (_body ->> 'name')::TEXT,
        'old_assignees', _old_assignees,
        'new_assignees', _new_assignees
        );
END;
$$;
`,
];

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  for (const table of TABLES) {
    pgm.sql(`ALTER TABLE ${table} ALTER COLUMN priority_id DROP NOT NULL;`);
  }
  for (const sql of functions(NULLABLE)) pgm.sql(sql);
};

/**
 * Rows without a priority are set to Medium, the former default, so that NOT NULL can return.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = async (pgm) => {
  for (const sql of functions(PREVIOUS)) pgm.sql(sql);
  for (const table of TABLES) {
    pgm.sql(`UPDATE ${table} SET priority_id = (SELECT id FROM task_priorities WHERE value = 1) WHERE priority_id IS NULL;`);
    pgm.sql(`ALTER TABLE ${table} ALTER COLUMN priority_id SET NOT NULL;`);
  }
};
