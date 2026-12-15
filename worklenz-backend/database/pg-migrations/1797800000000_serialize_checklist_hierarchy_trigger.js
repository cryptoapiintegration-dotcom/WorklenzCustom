'use strict';

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION enforce_task_checklist_item_hierarchy()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    AS $$
    DECLARE
      _parent_checklist_id UUID;
      _parent_parent_id UUID;
    BEGIN
      PERFORM 1 FROM task_checklists WHERE id = NEW.checklist_id FOR UPDATE;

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
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`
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
  `);
};
