'use strict';

/**
 * TAS-52: support the `updated_after` reconciliation cursor and reverse dependency lookups.
 *
 * 1. idx_tasks_project_updated_at ON tasks (project_id, updated_at, id)
 *    Serves `WHERE project_id = $1 AND updated_at >= $2 ORDER BY updated_at, id`.
 *
 * 2. idx_task_dependencies_related_task ON task_dependencies (related_task_id)
 *    Serves the reverse lookup (`blocks`) of GET /task-dependencies/:id. The existing unique key
 *    leads with task_id, so it cannot be used when filtering by related_task_id.
 *
 * 3. Child-row triggers that bump tasks.updated_at when assignees, labels or comments change.
 *    The `updated_after` cursor reads tasks.updated_at, so a change that only touches a child
 *    table would otherwise be invisible to a reconciling client. Comment create/edit already bump
 *    the task from the controller; the trigger additionally covers comment deletion and every
 *    SQL-function / import / bulk path for assignees and labels. Only `updated_at` is written, so
 *    the column-scoped tasks triggers (status, progress, parent, ...) do not fire.
 *
 * The indexes are built with plain CREATE INDEX IF NOT EXISTS, like the other migrations: node-pg-migrate
 * runs each migration in a transaction, where CREATE INDEX CONCURRENTLY is not allowed. On a very large
 * `tasks` table an operator can pre-create the same index with CONCURRENTLY, and this migration then
 * skips it.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE INDEX IF NOT EXISTS idx_tasks_project_updated_at
        ON tasks (project_id, updated_at, id);

    CREATE INDEX IF NOT EXISTS idx_task_dependencies_related_task
        ON task_dependencies (related_task_id);

    CREATE OR REPLACE FUNCTION touch_task_updated_at_from_child_fn() RETURNS TRIGGER AS
    $$
    BEGIN
        IF TG_OP = 'DELETE' THEN
            UPDATE tasks SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.task_id;
            RETURN OLD;
        END IF;
        UPDATE tasks SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.task_id;
        RETURN NEW;
    END
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS touch_task_on_assignee_change ON tasks_assignees;
    CREATE TRIGGER touch_task_on_assignee_change
        AFTER INSERT OR DELETE
        ON tasks_assignees
        FOR EACH ROW
    EXECUTE FUNCTION touch_task_updated_at_from_child_fn();

    DROP TRIGGER IF EXISTS touch_task_on_label_change ON task_labels;
    CREATE TRIGGER touch_task_on_label_change
        AFTER INSERT OR DELETE
        ON task_labels
        FOR EACH ROW
    EXECUTE FUNCTION touch_task_updated_at_from_child_fn();

    DROP TRIGGER IF EXISTS touch_task_on_comment_insert_delete ON task_comments;
    CREATE TRIGGER touch_task_on_comment_insert_delete
        AFTER INSERT OR DELETE
        ON task_comments
        FOR EACH ROW
    EXECUTE FUNCTION touch_task_updated_at_from_child_fn();

    -- Edits and soft deletes of a comment both write task_comments.updated_at.
    DROP TRIGGER IF EXISTS touch_task_on_comment_update ON task_comments;
    CREATE TRIGGER touch_task_on_comment_update
        AFTER UPDATE
        ON task_comments
        FOR EACH ROW
        WHEN (OLD.updated_at IS DISTINCT FROM NEW.updated_at)
    EXECUTE FUNCTION touch_task_updated_at_from_child_fn();
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS touch_task_on_comment_update ON task_comments;
    DROP TRIGGER IF EXISTS touch_task_on_comment_insert_delete ON task_comments;
    DROP TRIGGER IF EXISTS touch_task_on_label_change ON task_labels;
    DROP TRIGGER IF EXISTS touch_task_on_assignee_change ON tasks_assignees;
    DROP FUNCTION IF EXISTS touch_task_updated_at_from_child_fn();
    DROP INDEX IF EXISTS idx_task_dependencies_related_task;
    DROP INDEX IF EXISTS idx_tasks_project_updated_at;
  `);
};
