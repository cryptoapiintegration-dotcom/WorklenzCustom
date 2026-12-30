'use strict';

/**
 * Client lookup of `update_project`:
 * - restores `AND deleted_at IS NULL`, dropped by 1792750000000: a project update could attach a
 *   soft-deleted client;
 * - a save with an unchanged client name keeps the project's own soft-deleted client, so the filter does
 *   not move the project to a new namesake.
 * The body is the 1792750000000 definition plus these two changes; `down` restores it without them.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

const KEEP_OWN_DELETED_CLIENT = `
        -- An unchanged client name keeps the project's own client, even a soft-deleted one.
        _client_id = COALESCE(
            (SELECT c.id
             FROM projects p
                      JOIN clients c ON c.id = p.client_id
             WHERE p.id = (_body ->> 'id')::UUID
               AND p.team_id = _team_id
               AND c.deleted_at IS NOT NULL
               AND LOWER(TRIM(c.name)) = LOWER(_client_name)),
            _client_id);
`;

const updateProject = ({ liveOnly = '', keepOwnClient = '' } = {}) => `
    CREATE OR REPLACE FUNCTION update_project(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _user_id                        UUID;
        _team_id                        UUID;
        _client_id                      UUID;
        _project_id                     UUID;
        _project_manager_team_member_id UUID;
        _client_name                    TEXT;
        _project_name                   TEXT;
        _body_jsonb                     JSONB;
    BEGIN
        _client_name = TRIM((_body ->> 'client_name')::TEXT);
        _project_name = TRIM((_body ->> 'name')::TEXT);
        _user_id = (_body ->> 'user_id')::UUID;
        _team_id = (_body ->> 'team_id')::UUID;
        _project_manager_team_member_id = (_body ->> 'team_member_id')::UUID;
        _body_jsonb = _body::JSONB;

        SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id${liveOnly} INTO _client_id;
${keepOwnClient}
        IF is_null_or_empty(_client_id) IS TRUE AND is_null_or_empty(_client_name) IS FALSE
        THEN
            INSERT INTO clients (name, team_id) VALUES (_client_name, _team_id) RETURNING id INTO _client_id;
        END IF;

        IF EXISTS(
            SELECT name FROM projects WHERE LOWER(name) = LOWER(_project_name)
                                        AND team_id = _team_id AND id != (_body ->> 'id')::UUID
        )
        THEN
            RAISE 'PROJECT_EXISTS_ERROR:%', _project_name;
        END IF;

        UPDATE projects
        SET name                     = _project_name,
            notes                    = (_body ->> 'notes')::TEXT,
            color_code               = (_body ->> 'color_code')::TEXT,
            status_id                = (_body ->> 'status_id')::UUID,
            health_id                = (_body ->> 'health_id')::UUID,
            priority_id              = COALESCE((_body ->> 'priority_id')::UUID, (SELECT id FROM sys_project_priorities WHERE name = 'Medium' LIMIT 1)),
            key                      = (_body ->> 'key')::TEXT,
            start_date               = (_body ->> 'start_date')::TIMESTAMPTZ,
            end_date                 = (_body ->> 'end_date')::TIMESTAMPTZ,
            client_id                = _client_id,
            folder_id                = (_body ->> 'folder_id')::UUID,
            category_id              = (_body ->> 'category_id')::UUID,
            updated_at               = CURRENT_TIMESTAMP,
            estimated_working_days   = (_body ->> 'working_days')::INTEGER,
            estimated_man_days       = (_body ->> 'man_days')::INTEGER,
            hours_per_day            = (_body ->> 'hours_per_day')::INTEGER,
            use_manual_progress      = COALESCE((_body ->> 'use_manual_progress')::BOOLEAN, FALSE),
            use_weighted_progress    = COALESCE((_body ->> 'use_weighted_progress')::BOOLEAN, FALSE),
            use_time_progress        = COALESCE((_body ->> 'use_time_progress')::BOOLEAN, FALSE),
            auto_assign_task_creator = COALESCE((_body ->> 'auto_assign_task_creator')::BOOLEAN, FALSE),
            restrict_task_creation   = COALESCE((_body ->> 'restrict_task_creation')::BOOLEAN, FALSE),
            phase_assignees_enabled  = COALESCE((_body ->> 'phase_assignees_enabled')::BOOLEAN, FALSE),
            auto_assign_subtask_phase = COALESCE((_body ->> 'auto_assign_subtask_phase')::BOOLEAN, FALSE),
            restrict_tasks_to_assignee = CASE
                WHEN _body_jsonb ? 'restrict_tasks_to_assignee'
                THEN COALESCE((_body ->> 'restrict_tasks_to_assignee')::BOOLEAN, FALSE)
                ELSE restrict_tasks_to_assignee
            END,
            members_can_view_client_team = CASE
                WHEN _body_jsonb ? 'members_can_view_client_team'
                THEN COALESCE((_body ->> 'members_can_view_client_team')::BOOLEAN, FALSE)
                ELSE members_can_view_client_team
            END
        WHERE id = (_body ->> 'id')::UUID
          AND team_id = _team_id
        RETURNING id INTO _project_id;

        UPDATE project_members SET project_access_level_id = (SELECT id FROM project_access_levels WHERE key = 'MEMBER') WHERE project_id = _project_id;

        IF NOT (_project_manager_team_member_id IS NULL)
        THEN
            PERFORM update_project_manager(_project_manager_team_member_id, _project_id::UUID);
        END IF;

        RETURN JSON_BUILD_OBJECT(
            'id', _project_id,
            'name', (_body ->> 'name')::TEXT,
            'project_manager_id', _project_manager_team_member_id::UUID
        );
    END;
    $$;
`;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(updateProject({ liveOnly: ' AND deleted_at IS NULL', keepOwnClient: KEEP_OWN_DELETED_CLIENT }));
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(updateProject());
};
