'use strict';

/**
 * Migration: Restore `AND deleted_at IS NULL` when looking up an existing client
 * by name in `create_project` (dropped accidentally in 1796500000000).
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    DO $$
    DECLARE
      _fn_def text;
      _old text := 'SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id INTO _client_id;';
      _new text := 'SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id AND deleted_at IS NULL INTO _client_id;';
    BEGIN
      SELECT pg_get_functiondef('create_project(json)'::regprocedure) INTO _fn_def;
      IF position(_old in _fn_def) > 0 THEN
        _fn_def := replace(_fn_def, _old, _new);
        EXECUTE _fn_def;
      END IF;
    END;
    $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DO $$
    DECLARE
      _fn_def text;
      _old text := 'SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id AND deleted_at IS NULL INTO _client_id;';
      _new text := 'SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id INTO _client_id;';
    BEGIN
      SELECT pg_get_functiondef('create_project(json)'::regprocedure) INTO _fn_def;
      IF position(_old in _fn_def) > 0 THEN
        _fn_def := replace(_fn_def, _old, _new);
        EXECUTE _fn_def;
      END IF;
    END;
    $$;
  `);
};
