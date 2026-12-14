'use strict';

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS webhooks (
      id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      team_id          UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      organization_id  UUID NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      project_id       UUID REFERENCES projects (id) ON DELETE CASCADE,
      name             TEXT NOT NULL,
      url              TEXT NOT NULL,
      secret_encrypted TEXT NOT NULL,
      events           TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
      is_active        BOOLEAN NOT NULL DEFAULT TRUE,
      created_by       UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_webhooks_team_active
      ON webhooks (team_id, is_active);

    CREATE INDEX IF NOT EXISTS idx_webhooks_project
      ON webhooks (project_id) WHERE project_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      webhook_id            UUID NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE,
      event_id              UUID NOT NULL,
      event_type            TEXT NOT NULL,
      payload               JSONB NOT NULL,
      status                TEXT NOT NULL DEFAULT 'pending',
      attempts              INTEGER NOT NULL DEFAULT 0,
      next_attempt_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      response_status       INTEGER,
      response_body_excerpt TEXT,
      error_message         TEXT,
      delivered_at          TIMESTAMPTZ,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT webhook_deliveries_status_check
        CHECK (status IN ('pending', 'processing', 'delivered', 'failed'))
    );

    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_queue
      ON webhook_deliveries (next_attempt_at, created_at) WHERE status = 'pending';

    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_processing
      ON webhook_deliveries (updated_at) WHERE status = 'processing';

    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook_created
      ON webhook_deliveries (webhook_id, created_at DESC);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS webhook_deliveries;
    DROP TABLE IF EXISTS webhooks;
  `);
};
