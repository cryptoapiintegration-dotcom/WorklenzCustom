import { randomUUID } from "crypto";
import dns from "dns";
import axios from "axios";
import db from "../config/db";
import { WebhookService } from "../services/webhooks/webhook.service";
import { WebhookDeliveryWorker, WEBHOOK_MAX_ATTEMPTS } from "../services/webhooks/webhook-delivery-worker";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";

const integration = process.env.TEST_SECURITY_DATABASE_URL && process.env.DB_HOST ? describe : describe.skip;

integration("WebhookService & WebhookDeliveryWorker PG integration", () => {
  const prevEncKey = process.env.ENCRYPTION_KEY;
  let orgId: string;
  let userId: string;
  let team1Id: string;
  let team2Id: string;
  let project1Id: string;
  let project2Id: string;
  let lookupSpy: jest.SpyInstance;

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    const tzRes = await db.query(`SELECT id FROM timezones LIMIT 1`);
    const timezoneId = tzRes.rows[0]?.id ?? randomUUID();
    const statusRes = await db.query(`SELECT id FROM sys_project_statuses LIMIT 1`);
    const projectStatusId = statusRes.rows[0]?.id ?? randomUUID();

    userId = (await db.query(
      `INSERT INTO users (name, email, password, timezone_id) VALUES ('WH Test', $1, 'hash', $2) RETURNING id`,
      [`wh-int-${Date.now()}@example.com`, timezoneId],
    )).rows[0].id;
    orgId = (await db.query(
      `INSERT INTO organizations (organization_name, user_id) VALUES ('WH Org', $1) RETURNING id`,
      [userId],
    )).rows[0].id;
    team1Id = (await db.query(
      `INSERT INTO teams (name, organization_id, user_id) VALUES ('WH Team 1', $1, $2) RETURNING id`,
      [orgId, userId],
    )).rows[0].id;
    team2Id = (await db.query(
      `INSERT INTO teams (name, organization_id, user_id) VALUES ('WH Team 2', $1, $2) RETURNING id`,
      [orgId, userId],
    )).rows[0].id;
    project1Id = (await db.query(
      `INSERT INTO projects (name, key, team_id, owner_id, status_id) VALUES ('Proj 1', 'WHP1', $1, $2, $3) RETURNING id`,
      [team1Id, userId, projectStatusId],
    )).rows[0].id;
    project2Id = (await db.query(
      `INSERT INTO projects (name, key, team_id, owner_id, status_id) VALUES ('Proj 2', 'WHP2', $1, $2, $3) RETURNING id`,
      [team2Id, userId, projectStatusId],
    )).rows[0].id;
  });

  beforeEach(() => {
    lookupSpy = jest.spyOn(dns.promises, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ] as never);
  });

  afterEach(() => {
    lookupSpy?.mockRestore();
  });

  afterAll(async () => {
    if (prevEncKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = prevEncKey;

    if (team1Id && team2Id) {
      await db.query(`DELETE FROM webhooks WHERE team_id IN ($1, $2)`, [team1Id, team2Id]).catch(() => undefined);
      await db.query(`DELETE FROM projects WHERE id IN ($1, $2)`, [project1Id, project2Id]).catch(() => undefined);
      await db.query(`DELETE FROM teams WHERE id IN ($1, $2)`, [team1Id, team2Id]).catch(() => undefined);
    }
    if (orgId) await db.query(`DELETE FROM organizations WHERE id = $1`, [orgId]).catch(() => undefined);
    if (userId) await db.query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => undefined);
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
    const staleRegular = (await db.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, updated_at)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{}'::jsonb, 'processing', 1, NOW() - INTERVAL '20 minutes')
       RETURNING id`,
      [hook.id],
    )).rows[0].id;
    const staleMax = (await db.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, updated_at)
       VALUES ($1, uuid_generate_v4(), 'task.created', '{}'::jsonb, 'processing', $2, NOW() - INTERVAL '20 minutes')
       RETURNING id`,
      [hook.id, WEBHOOK_MAX_ATTEMPTS],
    )).rows[0].id;
    const stalePing = (await db.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload, status, attempts, updated_at)
       VALUES ($1, uuid_generate_v4(), 'webhook.ping', '{}'::jsonb, 'processing', 1, NOW() - INTERVAL '20 minutes')
       RETURNING id`,
      [hook.id],
    )).rows[0].id;

    const worker = new WebhookDeliveryWorker();
    await worker.recoverStale();

    const statuses = await db.query(
      `SELECT id, status FROM webhook_deliveries WHERE id IN ($1, $2, $3)`,
      [staleRegular, staleMax, stalePing],
    );
    const byId = Object.fromEntries(statuses.rows.map((r: { id: string; status: string }) => [r.id, r.status]));
    expect(byId[staleRegular]).toBe("pending");
    expect(byId[staleMax]).toBe("failed");
    expect(byId[stalePing]).toBe("failed");

    // 2. NUL byte in response & 3xx redirect
    const postSpy = jest.spyOn(axios, "post")
      .mockResolvedValueOnce({ status: 302, data: "redirect\0body" } as never);
    const claimed = await worker.claim();
    expect(claimed?.id).toBe(staleRegular);
    if (claimed) {
      await worker.processDelivery(claimed);
    }
    const after302 = (await db.query(
      `SELECT status, response_status, response_body_excerpt FROM webhook_deliveries WHERE id = $1`,
      [staleRegular],
    )).rows[0];
    expect(after302.status).toBe("pending");
    expect(after302.response_status).toBe(302);
    expect(after302.response_body_excerpt).toBe("redirectbody");
    postSpy.mockRestore();
  });
});
