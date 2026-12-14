'use strict';

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS mcp_service_tokens (
      id              UUID                     DEFAULT uuid_generate_v4() PRIMARY KEY,
      team_id         UUID                     NOT NULL REFERENCES teams ON DELETE CASCADE,
      organization_id UUID                     NOT NULL REFERENCES organizations ON DELETE CASCADE,
      user_id         UUID                     NOT NULL REFERENCES users ON DELETE CASCADE,
      name            TEXT                     NOT NULL,
      token_prefix    TEXT                     NOT NULL,
      token_hash      TEXT                     NOT NULL UNIQUE,
      scopes          TEXT[]                   DEFAULT ARRAY['read', 'write']::TEXT[] NOT NULL
        CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY['read', 'write']::TEXT[]),
      last_used_at    TIMESTAMP WITH TIME ZONE,
      expires_at      TIMESTAMP WITH TIME ZONE,
      revoked_at      TIMESTAMP WITH TIME ZONE,
      revoked_by      UUID                     REFERENCES users ON DELETE SET NULL,
      created_at      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mcp_service_tokens_team_active
      ON mcp_service_tokens (team_id) WHERE revoked_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_mcp_service_tokens_hash
      ON mcp_service_tokens (token_hash);
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS mcp_service_tokens;
  `);
};
