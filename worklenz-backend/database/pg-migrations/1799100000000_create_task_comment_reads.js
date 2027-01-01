'use strict';

/**
 * Per-user read watermarks for task comments.
 *
 * One row covers the root comment feed of a task (thread_root_id IS NULL), and one row covers
 * the replies of each thread. The table has no trigger on tasks, so reading comments never
 * moves tasks.updated_at and never produces a webhook.
 *
 * team_members.comment_unread_since is the baseline below which nothing is unread. The column
 * default gives existing members the time of this migration (the feature rollout) and later
 * members the time they joined, which is the later of the two in both cases.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS task_comment_reads (
      id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      team_id        UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      task_id        UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      thread_root_id UUID REFERENCES task_comments (id) ON DELETE CASCADE,
      last_read_at   TIMESTAMPTZ NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_comment_reads_feed
      ON task_comment_reads (team_id, user_id, task_id) WHERE thread_root_id IS NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_comment_reads_thread
      ON task_comment_reads (team_id, user_id, task_id, thread_root_id) WHERE thread_root_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_task_comment_reads_task_user
      ON task_comment_reads (task_id, user_id);

    CREATE INDEX IF NOT EXISTS idx_task_comment_reads_thread_root
      ON task_comment_reads (thread_root_id) WHERE thread_root_id IS NOT NULL;

    ALTER TABLE team_members
      ADD COLUMN IF NOT EXISTS comment_unread_since TIMESTAMPTZ NOT NULL DEFAULT NOW();
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS task_comment_reads;
    ALTER TABLE team_members DROP COLUMN IF EXISTS comment_unread_since;
  `);
};
