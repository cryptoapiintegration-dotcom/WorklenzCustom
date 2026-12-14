import { randomUUID } from "crypto";
import { Pool } from "pg";

interface Migration {
  up(pgm: { sql(statement: string): void }): void;
  down(pgm: { sql(statement: string): void }): void;
}

const migration: Migration = require("../../database/pg-migrations/1797100000000_create_webhooks");
const integration = process.env.TEST_SECURITY_DATABASE_URL ? describe : describe.skip;

integration("Webhooks migration & SKIP LOCKED queue integration", () => {
  const schema = `webhooks_test_${randomUUID().replace(/-/g, "")}`;
  let admin: Pool;
  let pool: Pool;
  let teamId: string;
  let orgId: string;
  let projectId: string;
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
      CREATE TABLE organizations (id UUID PRIMARY KEY DEFAULT uuid_generate_v4());
      CREATE TABLE teams (id UUID PRIMARY KEY DEFAULT uuid_generate_v4());
      CREATE TABLE projects (id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), team_id UUID NOT NULL);
      CREATE TABLE users (id UUID PRIMARY KEY DEFAULT uuid_generate_v4());
    `);
    await apply("up");
    orgId = (await pool.query("INSERT INTO organizations DEFAULT VALUES RETURNING id")).rows[0].id;
    teamId = (await pool.query("INSERT INTO teams DEFAULT VALUES RETURNING id")).rows[0].id;
    projectId = (await pool.query("INSERT INTO projects (team_id) VALUES ($1) RETURNING id", [teamId])).rows[0].id;
    userId = (await pool.query("INSERT INTO users DEFAULT VALUES RETURNING id")).rows[0].id;
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it("creates webhooks and webhook_deliveries tables with constraints and supports SKIP LOCKED", async () => {
    const whRes = await pool.query(
      `INSERT INTO webhooks (team_id, organization_id, project_id, name, url, secret_encrypted, events, created_by)
       VALUES ($1, $2, $3, 'Hook 1', 'https://example.com/hook', 'enc', ARRAY['task.created'], $4)
       RETURNING id`,
      [teamId, orgId, projectId, userId],
    );
    const webhookId = whRes.rows[0].id;

    // Invalid status must violate CHECK constraint
    await expect(
      pool.query(
        `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status)
         VALUES ($1, uuid_generate_v4(), 'task.created', '{}'::jsonb, 'invalid_status')`,
        [webhookId],
      ),
    ).rejects.toThrow();

    const d1 = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{"seq":1}'::jsonb)
       RETURNING id`,
      [webhookId],
    )).rows[0].id;
    const d2 = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{"seq":2}'::jsonb)
       RETURNING id`,
      [webhookId],
    )).rows[0].id;

    const c1 = await pool.connect();
    const c2 = await pool.connect();
    try {
      await c1.query("BEGIN");
      await c2.query("BEGIN");

      const claimSql = `
        WITH next_delivery AS (
          SELECT id FROM webhook_deliveries
          WHERE status = 'pending' AND next_attempt_at <= NOW()
          ORDER BY next_attempt_at ASC, created_at ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE webhook_deliveries d
        SET status = 'processing', attempts = d.attempts + 1
        FROM next_delivery
        WHERE d.id = next_delivery.id
        RETURNING d.id
      `;

      const r1 = await c1.query(claimSql);
      const r2 = await c2.query(claimSql);

      expect(r1.rows[0].id).toBe(d1);
      expect(r2.rows[0].id).toBe(d2);

      await c1.query("COMMIT");
      await c2.query("COMMIT");
    } finally {
      c1.release();
      c2.release();
    }
  });

  it("can roll back migration cleanly", async () => {
    await apply("down");
    const tables = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 AND tablename IN ('webhooks', 'webhook_deliveries')`,
      [schema],
    );
    expect(tables.rows).toHaveLength(0);
    await apply("up");
  });
});
