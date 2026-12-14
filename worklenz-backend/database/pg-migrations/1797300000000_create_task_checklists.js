'use strict';

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS task_checklists (
      id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      task_id     UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      created_by  UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_task_checklists_task_sort
      ON task_checklists (task_id, sort_order, created_at);

    CREATE TABLE IF NOT EXISTS task_checklist_items (
      id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      checklist_id    UUID NOT NULL REFERENCES task_checklists (id) ON DELETE CASCADE,
      task_id         UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      parent_item_id  UUID REFERENCES task_checklist_items (id) ON DELETE CASCADE,
      title           TEXT NOT NULL,
      resolved        BOOLEAN NOT NULL DEFAULT FALSE,
      assignee_id     UUID REFERENCES users (id) ON DELETE SET NULL,
      sort_order      INTEGER NOT NULL DEFAULT 0,
      created_by      UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT task_checklist_items_no_self_parent
        CHECK (parent_item_id IS NULL OR parent_item_id <> id)
    );

    CREATE INDEX IF NOT EXISTS idx_task_checklist_items_checklist_sort
      ON task_checklist_items (checklist_id, sort_order, created_at);

    CREATE INDEX IF NOT EXISTS idx_task_checklist_items_task_resolved
      ON task_checklist_items (task_id, resolved);

    CREATE INDEX IF NOT EXISTS idx_task_checklist_items_parent
      ON task_checklist_items (parent_item_id) WHERE parent_item_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_task_checklist_items_assignee
      ON task_checklist_items (assignee_id) WHERE assignee_id IS NOT NULL;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS task_checklist_items;
    DROP TABLE IF EXISTS task_checklists;
  `);
};
