import { randomUUID } from "crypto";
import { Pool } from "pg";
import { hashToken } from "../mcp/tokens";

interface Migration {
  up(pgm: { sql(statement: string): void }): void;
  down(pgm: { sql(statement: string): void }): void;
}

const migration: Migration = require("../../database/pg-migrations/1797200000000_create_mcp_service_tokens");
const integration = process.env.TEST_SECURITY_DATABASE_URL ? describe : describe.skip;

integration("MCP service tokens migration & SQL lifecycle integration", () => {
  const schema = `mcp_tokens_test_${randomUUID().replace(/-/g, "")}`;
  let admin: Pool;
  let pool: Pool;
  let teamId: string;
  let orgId: string;
  let userId: string;

  const apply = async (direction: "up" | "down") => {
    const statements: string[] = [];
    migration[direction]({ sql: statement => { statements.push(statement); } });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const sql of statements) await client.query(sql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.TEST_SECURITY_DATABASE_URL });
    await admin.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: process.env.TEST_SECURITY_DATABASE_URL,
      options: `-c search_path=${schema},public`,
      max: 10,
    });

    await pool.query(`
      CREATE TABLE organizations (id UUID DEFAULT uuid_generate_v4() PRIMARY KEY);
      CREATE TABLE users (id UUID DEFAULT uuid_generate_v4() PRIMARY KEY);
      CREATE TABLE teams (id UUID DEFAULT uuid_generate_v4() PRIMARY KEY);
    `);

    orgId = randomUUID();
    userId = randomUUID();
    teamId = randomUUID();
    await pool.query(`INSERT INTO organizations (id) VALUES ($1)`, [orgId]);
    await pool.query(`INSERT INTO users (id) VALUES ($1)`, [userId]);
    await pool.query(`INSERT INTO teams (id) VALUES ($1)`, [teamId]);
    await apply("up");
  });

  afterAll(async () => {
    await apply("down").catch(() => undefined);
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  it("creates, rotates and revokes service tokens with UUID PK", async () => {
    const token1 = "wlz_st_integration_1";
    const inserted = await pool.query(
      `INSERT INTO mcp_service_tokens (team_id, organization_id, user_id, name, token_prefix, token_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, scopes, expires_at, revoked_at`,
      [teamId, orgId, userId, "Emplair", "wlz_st_integra", hashToken(token1)],
    );

    const row = inserted.rows[0];
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(row.scopes).toEqual(["read", "write"]);
    expect(row.expires_at).toBeNull();
    expect(row.revoked_at).toBeNull();

    const token2 = "wlz_st_integration_2";
    await pool.query(
      `UPDATE mcp_service_tokens SET token_hash = $2, token_prefix = $3 WHERE id = $1`,
      [row.id, hashToken(token2), "wlz_st_integra"],
    );

    const foundNew = await pool.query(
      `SELECT id FROM mcp_service_tokens WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hashToken(token2)],
    );
    expect(foundNew.rows).toHaveLength(1);

    await pool.query(
      `UPDATE mcp_service_tokens SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1`,
      [row.id, userId],
    );

    const afterRevoke = await pool.query(
      `SELECT id FROM mcp_service_tokens WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hashToken(token2)],
    );
    expect(afterRevoke.rows).toHaveLength(0);
  });
});
