'use strict';

/**
 * Migration: update_task keeps the assignee rows of people who stay assigned.
 * It used to delete and re-create every row, which rewrote assigned_by to the editor.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

const updateTaskFunction = (deleteAssignees, addAssignee) => `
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
            priority_id   = (_body ->> 'priority_id')::UUID,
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
${deleteAssignees}
        FOR _assignee IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'assignees')::JSON)
            LOOP
                _assignee_id = TRIM('"' FROM _assignee)::UUID;
${addAssignee}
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
`;

const createAssignee = `PERFORM create_task_assignee(_assignee_id, (_body ->> 'project_id')::UUID, (_body ->> 'id')::UUID,
                                             (_body ->> 'reporter_id')::UUID);`;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(updateTaskFunction(
    `
        -- remove only the people who are no longer assigned
        DELETE FROM tasks_assignees
        WHERE task_id = (_body ->> 'id')::UUID
          AND NOT (team_member_id = ANY
                   (ARRAY(SELECT JSON_ARRAY_ELEMENTS_TEXT((_body ->> 'assignees')::JSON))::UUID[]));
`,
    `
                -- an existing assignee keeps the row and its assigned_by
                IF NOT EXISTS(SELECT 1
                              FROM tasks_assignees
                              WHERE task_id = (_body ->> 'id')::UUID
                                AND team_member_id = _assignee_id)
                THEN
                    ${createAssignee}
                END IF;`
  ));
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(updateTaskFunction(
    `
        DELETE FROM tasks_assignees WHERE task_id = (_body ->> 'id')::UUID;
`,
    `                ${createAssignee}`
  ));
};
