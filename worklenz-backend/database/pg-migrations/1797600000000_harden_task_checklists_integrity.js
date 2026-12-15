'use strict';

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'task_checklists_id_task_id_unique'
          AND conrelid = 'task_checklists'::regclass
      ) THEN
        ALTER TABLE task_checklists
          ADD CONSTRAINT task_checklists_id_task_id_unique UNIQUE (id, task_id);
      END IF;
    END $$;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'task_checklist_items_checklist_task_fk'
          AND conrelid = 'task_checklist_items'::regclass
      ) THEN
        ALTER TABLE task_checklist_items
          ADD CONSTRAINT task_checklist_items_checklist_task_fk
          FOREIGN KEY (checklist_id, task_id)
          REFERENCES task_checklists (id, task_id)
          ON DELETE CASCADE;
      END IF;
    END $$;

    CREATE OR REPLACE FUNCTION enforce_task_checklist_item_hierarchy()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    AS $$
    DECLARE
      _parent_checklist_id UUID;
      _parent_parent_id UUID;
    BEGIN
      IF NEW.parent_item_id IS NOT NULL THEN
        SELECT checklist_id, parent_item_id
        INTO _parent_checklist_id, _parent_parent_id
        FROM task_checklist_items
        WHERE id = NEW.parent_item_id;

        IF NOT FOUND OR _parent_checklist_id IS DISTINCT FROM NEW.checklist_id THEN
          RAISE EXCEPTION 'Parent item does not belong to this checklist';
        END IF;

        IF _parent_parent_id IS NOT NULL THEN
          RAISE EXCEPTION 'Checklist items support only 1 level of nesting';
        END IF;

        IF TG_OP = 'UPDATE' AND OLD.parent_item_id IS DISTINCT FROM NEW.parent_item_id THEN
          IF EXISTS (
            SELECT 1
            FROM task_checklist_items
            WHERE parent_item_id = NEW.id
          ) THEN
            RAISE EXCEPTION 'Cannot nest an item that already has child items';
          END IF;
        END IF;
      END IF;

      RETURN NEW;
    END;
    $$;

    DROP TRIGGER IF EXISTS trg_task_checklist_items_hierarchy ON task_checklist_items;
    CREATE TRIGGER trg_task_checklist_items_hierarchy
      BEFORE INSERT OR UPDATE ON task_checklist_items
      FOR EACH ROW
      EXECUTE FUNCTION enforce_task_checklist_item_hierarchy();
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS trg_task_checklist_items_hierarchy ON task_checklist_items;
    DROP FUNCTION IF EXISTS enforce_task_checklist_item_hierarchy();
    ALTER TABLE task_checklist_items DROP CONSTRAINT IF EXISTS task_checklist_items_checklist_task_fk;
    ALTER TABLE task_checklists DROP CONSTRAINT IF EXISTS task_checklists_id_task_id_unique;
  `);
};
