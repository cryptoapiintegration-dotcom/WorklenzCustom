'use strict';

/**
 * Task comment threads: single-level replies, comment assignee and
 * resolve/reopen state for root comments.
 *
 * All columns are nullable and additive, so comments created before this
 * migration keep working unchanged (every new field reads as NULL).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE task_comments
      ADD COLUMN IF NOT EXISTS parent_comment_id UUID REFERENCES task_comments (id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS assignee_id       UUID REFERENCES users (id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS resolved_at       TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS resolved_by       UUID REFERENCES users (id) ON DELETE SET NULL;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'task_comments_no_self_parent'
          AND conrelid = 'task_comments'::regclass
      ) THEN
        ALTER TABLE task_comments
          ADD CONSTRAINT task_comments_no_self_parent
          CHECK (parent_comment_id IS NULL OR parent_comment_id <> id);
      END IF;
    END
    $$;

    CREATE INDEX IF NOT EXISTS idx_task_comments_parent_comment
      ON task_comments (parent_comment_id) WHERE parent_comment_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_task_comments_assignee
      ON task_comments (assignee_id) WHERE assignee_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_task_comments_open_roots
      ON task_comments (task_id) WHERE resolved_at IS NULL AND parent_comment_id IS NULL;
  `);
};

/**
 * Removes only what `up` added. Existing comment rows are untouched; thread
 * data (parent links, assignees, resolved state) is dropped with the columns.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_task_comments_open_roots;
    DROP INDEX IF EXISTS idx_task_comments_assignee;
    DROP INDEX IF EXISTS idx_task_comments_parent_comment;

    ALTER TABLE task_comments DROP CONSTRAINT IF EXISTS task_comments_no_self_parent;

    ALTER TABLE task_comments
      DROP COLUMN IF EXISTS resolved_by,
      DROP COLUMN IF EXISTS resolved_at,
      DROP COLUMN IF EXISTS assignee_id,
      DROP COLUMN IF EXISTS parent_comment_id;
  `);
};
