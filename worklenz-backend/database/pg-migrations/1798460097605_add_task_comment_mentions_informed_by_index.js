'use strict';

/**
 * Index for the "comments addressed to me" feed, which looks mentions up by the
 * mentioned team member.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE INDEX IF NOT EXISTS idx_task_comment_mentions_informed_by
      ON task_comment_mentions (informed_by);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`DROP INDEX IF EXISTS idx_task_comment_mentions_informed_by;`);
};
