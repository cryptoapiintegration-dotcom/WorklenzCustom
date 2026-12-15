'use strict';

/**
 * Add project-scoped `user_id` to `_team_members` and checklist counts to `_task`
 * inside `get_task_form_view_model(uuid, uuid, uuid, uuid)`.
 *
 * Patches the live function body in place so unrelated deployed changes are preserved.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
DO $$
DECLARE
  src text;
  updated text;
  user_id_expr text := $expr$CASE
                   WHEN team_members.user_id IS NOT NULL
                    AND (
                      EXISTS (
                        SELECT 1 FROM roles r
                        WHERE r.id = team_members.role_id
                          AND (r.owner IS TRUE OR r.admin_role IS TRUE OR LOWER(r.name) = 'team lead')
                      )
                      OR EXISTS (
                        SELECT 1 FROM project_members pm
                        WHERE pm.project_id = _project_id AND pm.team_member_id = team_members.id
                      )
                    )
                   THEN team_members.user_id
                   ELSE NULL
                 END AS user_id$expr$;
  checklist_counts_expr text := $counts$(SELECT COUNT(*)::INT FROM task_checklists WHERE task_id = tasks.id) AS checklists_count,
                 (SELECT COUNT(*)::INT FROM task_checklist_items WHERE task_id = tasks.id) AS checklist_items_count,
                 (SELECT COUNT(*)::INT FROM task_checklist_items WHERE task_id = tasks.id AND resolved IS TRUE) AS checklist_resolved_count$counts$;
BEGIN
  SELECT pg_get_functiondef('get_task_form_view_model(uuid,uuid,uuid,uuid)'::regprocedure)
  INTO src;

  IF src IS NULL THEN
    RAISE EXCEPTION 'get_task_form_view_model(uuid,uuid,uuid,uuid) not found';
  END IF;

  updated := src;

  IF updated !~ 'AS user_id' THEN
    updated := regexp_replace(
      updated,
      'FROM \\(SELECT team_members\\.id,',
      'FROM (SELECT team_members.id, ' || user_id_expr || ',',
      'g'
    );
    IF updated = src THEN
      RAISE EXCEPTION 'Failed to patch get_task_form_view_model: _team_members SELECT not found';
    END IF;
  END IF;

  IF updated !~ 'AS checklists_count' THEN
    updated := regexp_replace(
      updated,
      '\\(SELECT COUNT\\(\\*\\) FROM task_attachments WHERE task_id = tasks\\.id\\) AS attachments_count,',
      '(SELECT COUNT(*) FROM task_attachments WHERE task_id = tasks.id) AS attachments_count, ' || checklist_counts_expr || ',',
      'g'
    );
    IF updated !~ 'AS checklists_count' THEN
      RAISE EXCEPTION 'Failed to patch get_task_form_view_model: attachments_count not found';
    END IF;
  END IF;

  IF updated <> src THEN
    EXECUTE updated;
  END IF;
END $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
DO $$
DECLARE
  src text;
  updated text;
BEGIN
  SELECT pg_get_functiondef('get_task_form_view_model(uuid,uuid,uuid,uuid)'::regprocedure)
  INTO src;

  IF src IS NULL THEN
    RETURN;
  END IF;

  updated := src;
  updated := regexp_replace(
    updated,
    'FROM \\(SELECT team_members\\.id,\\s*CASE.*?END AS user_id,',
    'FROM (SELECT team_members.id,',
    'ns'
  );
  updated := regexp_replace(
    updated,
    ',\\s*\\(SELECT COUNT\\(\\*\\)::INT FROM task_checklists WHERE task_id = tasks\\.id\\) AS checklists_count,\\s*\\(SELECT COUNT\\(\\*\\)::INT FROM task_checklist_items WHERE task_id = tasks\\.id\\) AS checklist_items_count,\\s*\\(SELECT COUNT\\(\\*\\)::INT FROM task_checklist_items WHERE task_id = tasks\\.id AND resolved IS TRUE\\) AS checklist_resolved_count',
    '',
    'ns'
  );

  IF updated <> src THEN
    EXECUTE updated;
  END IF;
END $$;
  `);
};
