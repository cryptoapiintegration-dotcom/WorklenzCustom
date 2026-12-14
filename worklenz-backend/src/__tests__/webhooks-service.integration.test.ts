import { randomUUID } from "crypto";
import dns from "dns";
import axios from "axios";
import { Pool } from "pg";
import db from "../config/db";
import { WebhookService } from "../services/webhooks/webhook.service";
import { WebhookDeliveryWorker, WEBHOOK_MAX_ATTEMPTS } from "../services/webhooks/webhook-delivery-worker";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";

interface Migration {
  up(pgm: { sql(statement: string): void }): void;
  down(pgm: { sql(statement: string): void }): void;
}

const migration: Migration = require("../../database/pg-migrations/1797100000000_create_webhooks");
const integration = process.env.TEST_SECURITY_DATABASE_URL ? describe : describe.skip;

integration("WebhookService & WebhookDeliveryWorker PG integration", () => {
  const schema = `webhooks_svc_test_${randomUUID().replace(/-/g, "")}`;
  const prevEncKey = process.env.ENCRYPTION_KEY;
  let admin: Pool;
  let pool: Pool;
  let orgId: string;
  let userId: string;
  let team1Id: string;
  let team2Id: string;
  let project1Id: string;
  let project2Id: string;
  let lookupSpy: jest.SpyInstance;
  let dbQuerySpy: jest.SpyInstance;

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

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
      CREATE TABLE projects (id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), name TEXT, team_id UUID NOT NULL);
      CREATE TABLE users (id UUID PRIMARY KEY DEFAULT uuid_generate_v4());
    `);

    const statements: string[] = [];
    migration.up({ sql: statement => { statements.push(statement); } });
    for (const sql of statements) {
      await pool.query(sql);
    }

    orgId = (await pool.query("INSERT INTO organizations DEFAULT VALUES RETURNING id")).rows[0].id;
    userId = (await pool.query("INSERT INTO users DEFAULT VALUES RETURNING id")).rows[0].id;
    team1Id = (await pool.query("INSERT INTO teams DEFAULT VALUES RETURNING id")).rows[0].id;
    team2Id = (await pool.query("INSERT INTO teams DEFAULT VALUES RETURNING id")).rows[0].id;
    project1Id = (await pool.query(
      "INSERT INTO projects (name, team_id) VALUES ('Proj 1', $1) RETURNING id",
      [team1Id],
    )).rows[0].id;
    project2Id = (await pool.query(
      "INSERT INTO projects (name, team_id) VALUES ('Proj 2', $1) RETURNING id",
      [team2Id],
    )).rows[0].id;
  });

  beforeEach(() => {
    lookupSpy = jest.spyOn(dns.promises, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ] as never);
    dbQuerySpy = jest.spyOn(db, "query").mockImplementation(
      ((text: string, params?: unknown[]) => pool.query(text, params)) as never,
    );
  });

  afterEach(() => {
    dbQuerySpy?.mockRestore();
    lookupSpy?.mockRestore();
  });

  afterAll(async () => {
    if (prevEncKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = prevEncKey;

    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it("enforces team isolation (IDOR), foreign project_id rejection, and hides secret in GET", async () => {
    await expect(
      WebhookService.createWebhook({
        teamId: team1Id,
        organizationId: orgId,
        createdBy: userId,
        name: "Foreign Project Hook",
        url: "https://hooks.example.com/ok",
        events: [WEBHOOK_EVENTS.TASK_CREATED],
        projectId: project2Id,
      }),
    ).rejects.toThrow(/Project not found/i);

    const created = await WebhookService.createWebhook({
      teamId: team1Id,
      organizationId: orgId,
      createdBy: userId,
      name: "Team 1 Hook",
      url: "https://hooks.example.com/ok",
      events: [WEBHOOK_EVENTS.TASK_CREATED],
      projectId: project1Id,
    });
    expect(created.secret).toBeTruthy();

    const listed = await WebhookService.listWebhooks(team1Id);
    const found = listed.find(w => w.id === created.id) as unknown as Record<string, unknown>;
    expect(found).toBeDefined();
    expect(found.secret).toBeUndefined();
    expect(found.secret_encrypted).toBeUndefined();

    const fetched = await WebhookService.getWebhookById(team1Id, created.id) as unknown as Record<string, unknown>;
    expect(fetched.secret).toBeUndefined();
    expect(fetched.secret_encrypted).toBeUndefined();

    // Cross-team IDOR checks
    expect(await WebhookService.getWebhookById(team2Id, created.id)).toBeNull();
    expect(await WebhookService.updateWebhook({ teamId: team2Id, webhookId: created.id, name: "Hacked" })).toBeNull();
    expect(await WebhookService.listDeliveries(team2Id, created.id)).toBeNull();
    expect(await WebhookService.sendPing(team2Id, created.id, null)).toBeNull();
    expect(await WebhookService.deleteWebhook(team2Id, created.id)).toBe(false);
  });

  it("handles claim, recoverStale, error isolation, NUL bytes, and 3xx in PG", async () => {
    const hook = await WebhookService.createWebhook({
      teamId: team1Id,
      organizationId: orgId,
      createdBy: userId,
      name: "Worker Test Hook",
      url: "https://hooks.example.com/worker",
      events: [WEBHOOK_EVENTS.TASK_CREATED],
    });

    // 1. recoverStale: max attempts & webhook.ping -> failed; regular -> pending
    const staleRegular = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, updated_at)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{}'::jsonb, 'processing', 1, NOW() - INTERVAL '20 minutes')
       RETURNING id`,
      [hook.id],
    )).rows[0].id;
    const staleMax = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, updated_at)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{}'::jsonb, 'processing', $2, NOW() - INTERVAL '20 minutes')
       RETURNING id`,
      [hook.id, WEBHOOK_MAX_ATTEMPTS],
    )).rows[0].id;
    const stalePing = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, updated_at)
       VALUES ($1, uuid_generate_v4(), 'webhook.ping', '{}'::jsonb, 'processing', 1, NOW() - INTERVAL '20 minutes')
       RETURNING id`,
      [hook.id],
    )).rows[0].id;

    const worker = new WebhookDeliveryWorker();
    await worker.recoverStale();

    const statuses = await pool.query(
      `SELECT id, status FROM webhook_deliveries WHERE id IN ($1, $2, $3)`,
      [staleRegular, staleMax, stalePing],
    );
    const byId = Object.fromEntries(statuses.rows.map((r: { id: string; status: string }) => [r.id, r.status]));
    expect(byId[staleRegular]).toBe("pending");
    expect(byId[staleMax]).toBe("failed");
    expect(byId[stalePing]).toBe("failed");

    // 2. NUL byte in payload/response & 3xx redirect
    const postSpy = jest.spyOn(axios, "post")
      .mockResolvedValueOnce({ status: 302, data: "redirect\0body" } as never);
    const claimed = await worker.claim();
    expect(claimed?.id).toBe(staleRegular);
    if (claimed) {
      await worker.processDelivery(claimed);
    }
    const after302 = (await pool.query(
      `SELECT status, response_status, response_body_excerpt FROM webhook_deliveries WHERE id = $1`,
      [staleRegular],
    )).rows[0];
    expect(after302.status).toBe("pending");
    expect(after302.response_status).toBe(302);
    expect(after302.response_body_excerpt).toBe("redirectbody");
    postSpy.mockRestore();

    // 3. Real worker.tick() batch: error isolation + NUL-byte sanitization
    await pool.query(`DELETE FROM webhook_deliveries WHERE id = $1`, [staleRegular]);
    const failingDeliveryId = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, next_attempt_at)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{}'::jsonb, 'pending', 0, NOW() - INTERVAL '2 seconds')
       RETURNING id`,
      [hook.id],
    )).rows[0].id;
    const succeedingDeliveryId = (await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, next_attempt_at)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{"note":"ok"}'::jsonb, 'pending', 0, NOW() - INTERVAL '1 second')
       RETURNING id`,
      [hook.id],
    )).rows[0].id;

    const origProcessDelivery = worker.processDelivery.bind(worker);
    const processSpy = jest.spyOn(worker, "processDelivery")
      .mockRejectedValueOnce(new Error("boom\0tick"))
      .mockImplementationOnce((delivery) => origProcessDelivery(delivery));
    const tickPostSpy = jest.spyOn(axios, "post")
      .mockResolvedValueOnce({ status: 200, data: "ok\0tick" } as never);

    try {
      await worker.tick();
    } finally {
      processSpy.mockRestore();
      tickPostSpy.mockRestore();
    }

    const tickResults = await pool.query(
      `SELECT id, status, response_status, response_body_excerpt, error_message
       FROM webhook_deliveries
       WHERE id IN ($1, $2)`,
      [failingDeliveryId, succeedingDeliveryId],
    );
    interface ITickDeliveryRow {
      id: string;
      status: string;
      response_status: number | null;
      response_body_excerpt: string | null;
      error_message: string | null;
    }
    const tickById = Object.fromEntries(
      (tickResults.rows as ITickDeliveryRow[]).map((r) => [r.id, r]),
    );
    expect(tickById[failingDeliveryId].status).toBe("pending");
    expect(tickById[failingDeliveryId].error_message).toBe("boomtick");
    expect(tickById[succeedingDeliveryId].status).toBe("delivered");
    expect(tickById[succeedingDeliveryId].response_status).toBe(200);
    expect(tickById[succeedingDeliveryId].response_body_excerpt).toBe("oktick");
  });
});
