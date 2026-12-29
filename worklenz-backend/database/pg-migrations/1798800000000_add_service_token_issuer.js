'use strict';

/**
 * Records who issued a service token and whether it was issued on behalf of another user.
 *
 * `on_behalf` is a separate flag because `issued_by` becomes NULL when the issuer's account is
 * deleted, and the restrictions of an on-behalf token must survive that.
 * Existing tokens and tokens of the provisioning API are not on-behalf tokens.
 */

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE mcp_service_tokens
      ADD COLUMN IF NOT EXISTS issued_by UUID REFERENCES users ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS on_behalf BOOLEAN NOT NULL DEFAULT FALSE;
  `);
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.down = (pgm) => {
  // Without the flag the on-behalf restrictions cannot be enforced, so such tokens are revoked.
  pgm.sql(`
    UPDATE mcp_service_tokens SET revoked_at = NOW(), updated_at = NOW()
      WHERE on_behalf IS TRUE AND revoked_at IS NULL;

    ALTER TABLE mcp_service_tokens
      DROP COLUMN IF EXISTS on_behalf,
      DROP COLUMN IF EXISTS issued_by;
  `);
};
