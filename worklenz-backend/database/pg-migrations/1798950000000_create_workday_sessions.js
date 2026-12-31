'use strict';

/**
 * Workday clock-in/out sessions. Duration is derived from the two timestamps and never stored.
 * The partial unique index is what keeps a single open session per user and workspace,
 * including under concurrent starts.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS workday_sessions (
      id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      team_id    UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL,
      ended_at   TIMESTAMPTZ,
      CONSTRAINT workday_sessions_ended_after_started CHECK (ended_at >= started_at)
    );

    CREATE INDEX IF NOT EXISTS idx_workday_sessions_team_user_started
      ON workday_sessions (team_id, user_id, started_at);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_workday_sessions_one_open
      ON workday_sessions (team_id, user_id) WHERE ended_at IS NULL;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql('DROP TABLE IF EXISTS workday_sessions;');
};
