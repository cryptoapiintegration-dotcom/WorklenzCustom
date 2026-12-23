'use strict';

/**
 * Idempotency stores for the master-key provisioning API:
 *   POST /api/v1/admin/provisioning/users   -> provisioning_users
 *   POST /api/v1/admin/provisioning/tokens  -> provisioning_tokens
 * Keys are scoped per workspace, so the same key may be used in two different teams. The unique
 * (team_id, idempotency_key) constraint is what makes concurrent first-time requests produce one entity.
 * provisioning_workspaces (the previous migration) is intentionally untouched.
 */

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS provisioning_users (
      id              UUID                     DEFAULT uuid_generate_v4() PRIMARY KEY,
      team_id         UUID                     NOT NULL REFERENCES teams ON DELETE CASCADE,
      idempotency_key TEXT                     NOT NULL
        CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
      request_hash    TEXT                     NOT NULL,
      user_id         UUID                     REFERENCES users ON DELETE SET NULL,
      team_member_id  UUID                     REFERENCES team_members ON DELETE SET NULL,
      is_bot          BOOLEAN                  DEFAULT FALSE NOT NULL,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      CONSTRAINT provisioning_users_team_key_uq UNIQUE (team_id, idempotency_key)
    );

    CREATE TABLE IF NOT EXISTS provisioning_tokens (
      id              UUID                     DEFAULT uuid_generate_v4() PRIMARY KEY,
      team_id         UUID                     NOT NULL REFERENCES teams ON DELETE CASCADE,
      idempotency_key TEXT                     NOT NULL
        CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
      request_hash    TEXT                     NOT NULL,
      token_id        UUID                     REFERENCES mcp_service_tokens ON DELETE SET NULL,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      CONSTRAINT provisioning_tokens_team_key_uq UNIQUE (team_id, idempotency_key)
    );
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS provisioning_tokens;
    DROP TABLE IF EXISTS provisioning_users;
  `);
};
