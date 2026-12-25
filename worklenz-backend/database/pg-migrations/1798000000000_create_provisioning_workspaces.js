'use strict';

/**
 * Idempotency store for the master-key provisioning API (POST /api/v1/admin/provisioning/workspaces).
 * One row per idempotency key; the unique constraint is what makes concurrent first-time requests
 * produce exactly one workspace.
 */

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS provisioning_workspaces (
      id              UUID                     DEFAULT uuid_generate_v4() PRIMARY KEY,
      idempotency_key TEXT                     NOT NULL UNIQUE
        CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
      request_hash    TEXT                     NOT NULL,
      organization_id UUID                     REFERENCES organizations ON DELETE SET NULL,
      team_id         UUID                     REFERENCES teams ON DELETE SET NULL,
      owner_user_id   UUID                     REFERENCES users ON DELETE SET NULL,
      project_id      UUID                     REFERENCES projects ON DELETE SET NULL,
      webhook_id      UUID                     REFERENCES webhooks ON DELETE SET NULL,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS provisioning_workspaces;
  `);
};
