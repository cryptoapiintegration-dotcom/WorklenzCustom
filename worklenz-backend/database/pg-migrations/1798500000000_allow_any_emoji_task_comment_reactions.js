'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  // Task comment reactions are no longer limited to the six REACTION_TYPES values. Existing rows keep
  // their keys ('like', 'love', ...); the unique constraint and the index are rebuilt by PostgreSQL.
  pgm.sql(`
ALTER TABLE task_comment_reactions ALTER COLUMN reaction_type DROP DEFAULT;
ALTER TABLE task_comment_reactions ALTER COLUMN reaction_type TYPE VARCHAR(32) USING reaction_type::TEXT;
ALTER TABLE task_comment_reactions ALTER COLUMN reaction_type SET DEFAULT 'like';
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} _pgm */
exports.down = async (_pgm) => {
  // Forward-only: going back to the enum would mean deleting the emoji reactions added since.
};
