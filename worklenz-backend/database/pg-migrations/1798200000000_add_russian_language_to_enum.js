'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  // ALTER TYPE ... ADD VALUE must not run inside a transaction block together
  // with statements that use the new value, so run this migration outside one.
  pgm.noTransaction();
  pgm.sql("ALTER TYPE LANGUAGE_TYPE ADD VALUE IF NOT EXISTS 'ru';");
};

/** @param {import('node-pg-migrate').MigrationBuilder} _pgm */
exports.down = async (_pgm) => {
  // Forward-only: PostgreSQL has no `ALTER TYPE ... DROP VALUE`. Rolling back
  // would require recreating LANGUAGE_TYPE and rewriting `users.language`,
  // which is deliberately not done. The value stays in the enum.
};
