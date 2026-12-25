jest.mock("../config/db", () => {
  // Real connection pool: the transaction, the unique constraint and the SQL functions are the subject here.
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.TEST_PROVISIONING_DATABASE_URL, max: 12 });
  return {
    __esModule: true,
    default: {
      pool,
      query: (text: string, params?: unknown[]) => pool.query(text, params),
      connect: () => pool.connect(),
    },
  };
});

import { randomUUID } from "crypto";
import express from "express";
import http from "http";
import db from "../config/db";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const KEY = "provisioning-db-test-key-4c1e9a7b2d6f";
const PATH = "/api/v1/admin/provisioning/workspaces";
const auth = { authorization: `Bearer ${KEY}` };
const PUBLIC_HOOK = "https://93.184.216.34/hooks/worklenz";

const integration = process.env.TEST_PROVISIONING_DATABASE_URL ? describe : describe.skip;

const count = async (sql: string, params: unknown[] = []): Promise<number> =>
  (await db.query(`SELECT COUNT(*)::INT AS count FROM (${sql}) q`, params)).rows[0].count;

// Rows tied to one request. Other suites create and delete users and organizations in the same database,
// so global table counts would be racy; everything here is keyed by this test's own e-mail, name and key.
const footprint = async (body: { idempotency_key: string; name: string; owner: { email: string } }) => ({
  users: await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [body.owner.email.toLowerCase()]),
  organizations: await count("SELECT 1 FROM organizations WHERE organization_name = $1", [body.name]),
  teams: await count("SELECT 1 FROM teams WHERE name = $1", [body.name]),
  idempotencyRows: await count("SELECT 1 FROM provisioning_workspaces WHERE idempotency_key = $1", [body.idempotency_key]),
});

integration("POST /api/v1/admin/provisioning/workspaces", () => {
  let server: http.Server;
  const original = {
    key: process.env[PROVISIONING_API_KEY_ENV],
    local: process.env.WEBHOOK_ALLOW_LOCAL_URLS,
    encryption: process.env.ENCRYPTION_KEY,
  };

  const payload = (overrides: Record<string, unknown> = {}) => {
    const suffix = randomUUID();
    return {
      idempotency_key: `idem-${suffix}`,
      name: `Acme ${suffix.slice(0, 8)}`,
      owner: { email: `Owner.${suffix}@Example.com`, name: "Olga Owner" },
      project: { name: "Onboarding" },
      ...overrides,
    };
  };

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
    delete process.env.WEBHOOK_ALLOW_LOCAL_URLS;
    process.env.ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const app = express();
    app.use(express.json());
    app.use("/api/v1/admin/provisioning", createProvisioningRouter(createProvisioningRateLimiter(10_000)));
    server = await listen(app);
  });

  afterAll(async () => {
    await closeServer(server);
    await db.pool.end();
    for (const [name, value] of [
      [PROVISIONING_API_KEY_ENV, original.key], ["WEBHOOK_ALLOW_LOCAL_URLS", original.local], ["ENCRYPTION_KEY", original.encryption],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const post = (body: unknown) => requestJson(server, "POST", PATH, { headers: auth, body });

  it("creates owner, organization, team, project and the default statuses without a password", async () => {
    const body = payload({ owner: { email: `Owner.${randomUUID()}@Example.com`, name: "Olga Owner", avatar_url: "https://cdn.example.com/a.png" } });
    const res = await post(body);

    expect(res.status).toBe(201);
    const result = res.body.body;
    expect(result.created).toBe(true);
    expect(result.webhook).toBeUndefined();
    expect(result.project.name).toBe("Onboarding");
    expect(result.project.statuses.map((s: { name: string }) => s.name)).toEqual(
      expect.arrayContaining(["To Do", "In Progress", "In Review", "Done"]),
    );

    const user = (await db.query("SELECT email, password, avatar_url, active_team, setup_completed FROM users WHERE id = $1", [result.owner_user_id])).rows[0];
    expect(user).toEqual({
      email: body.owner.email.toLowerCase(), password: null, avatar_url: "https://cdn.example.com/a.png",
      active_team: result.workspace.team_id, setup_completed: true,
    });
    const team = (await db.query("SELECT user_id, organization_id FROM teams WHERE id = $1", [result.workspace.team_id])).rows[0];
    expect(team).toEqual({ user_id: result.owner_user_id, organization_id: result.workspace.organization_id });
    const member = (await db.query(
      `SELECT r.owner, tm.active FROM team_members tm JOIN roles r ON r.id = tm.role_id
       WHERE tm.team_id = $1 AND tm.user_id = $2`, [result.workspace.team_id, result.owner_user_id])).rows;
    expect(member).toEqual([{ owner: true, active: true }]);
    const project = (await db.query("SELECT team_id, owner_id, key FROM projects WHERE id = $1", [result.project.id])).rows[0];
    expect(project.team_id).toBe(result.workspace.team_id);
    expect(project.owner_id).toBe(result.owner_user_id);
    expect(project.key).toMatch(/^[A-Z0-9]{1,5}$/);
  });

  it("replays the same request with the same ids and creates nothing", async () => {
    const body = payload();
    const first = await post(body);
    const before = await footprint(body);

    const replay = await post({ ...body, project: { ...body.project } });

    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.body.created).toBe(false);
    expect({ ...replay.body.body, created: true }).toEqual(first.body.body);
    expect(before).toEqual({ users: 1, organizations: 1, teams: 1, idempotencyRows: 1 });
    expect(await footprint(body)).toEqual(before);
  });

  it("rejects the same key with a different payload (409) and creates nothing", async () => {
    const body = payload();
    await post(body);
    const before = await footprint(body);

    const conflicting = await post({ ...body, project: { name: "Another project" } });
    const differentOwner = await post({ ...body, owner: { ...body.owner, name: "Someone Else" } });

    expect(conflicting.status).toBe(409);
    expect(differentOwner.status).toBe(409);
    expect(await footprint(body)).toEqual(before);
    expect(before.organizations).toBe(1);
  });

  it("creates exactly one workspace for parallel identical requests", async () => {
    const body = payload();

    const responses = await Promise.all(Array.from({ length: 8 }, () => post(body)));

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 200)).toHaveLength(7);
    expect(new Set(responses.map((r) => r.body.body.workspace.team_id)).size).toBe(1);
    expect(await count("SELECT 1 FROM users WHERE email = $1", [body.owner.email.toLowerCase()])).toBe(1);
    expect(await count("SELECT 1 FROM provisioning_workspaces WHERE idempotency_key = $1", [body.idempotency_key])).toBe(1);
  });

  it("stores custom statuses with the matching category", async () => {
    const statuses = [
      { name: "Inbox", category: "todo", color_code: "#112233" },
      { name: "Working", category: "doing" },
      { name: "Review", category: "doing", color_code: "#abc" },
      { name: "Shipped", category: "done", is_closed: true },
      { name: "Dropped", category: "cancelled" },
    ];
    const res = await post(payload({ project: { name: "Custom", key: "cus", statuses } }));

    expect(res.status).toBe(201);
    const rows = (await db.query(
      `SELECT ts.name, ts.color_code, ts.is_closed, ts.sort_order, c.is_todo, c.is_doing, c.is_done, c.is_cancelled
       FROM task_statuses ts JOIN sys_task_status_categories c ON c.id = ts.category_id
       WHERE ts.project_id = $1 ORDER BY ts.sort_order`, [res.body.body.project.id])).rows;
    expect(rows.map((r) => [r.name, r.is_todo ? "todo" : r.is_doing ? "doing" : r.is_done ? "done" : "cancelled", r.is_closed]))
      .toEqual([["Inbox", "todo", false], ["Working", "doing", false], ["Review", "doing", false], ["Shipped", "done", true], ["Dropped", "cancelled", false]]);
    expect(rows[0].color_code).toBe("#112233");
    expect(res.body.body.project.statuses.map((s: { name: string; category: string }) => [s.name, s.category]))
      .toEqual(rows.map((r, i) => [r.name, ["todo", "doing", "doing", "done", "cancelled"][i]]));
    expect((await db.query("SELECT key FROM projects WHERE id = $1", [res.body.body.project.id])).rows[0].key).toBe("CUS");
  });

  it.each([
    ["no todo status", [{ name: "Doing", category: "doing" }, { name: "Done", category: "done" }]],
    ["no done status", [{ name: "Todo", category: "todo" }]],
    ["an unknown category", [{ name: "Todo", category: "todo" }, { name: "Done", category: "finished" }]],
    ["is_closed outside done", [{ name: "Todo", category: "todo", is_closed: true }, { name: "Done", category: "done" }]],
    ["duplicate names", [{ name: "Todo", category: "todo" }, { name: "todo", category: "done" }]],
  ])("rejects statuses with %s (400) without creating anything", async (_label, statuses) => {
    const body = payload({ project: { name: "Bad", statuses } });

    const res = await post(body);

    expect(res.status).toBe(400);
    expect(await count("SELECT 1 FROM users WHERE email = $1", [body.owner.email.toLowerCase()])).toBe(0);
    expect(await count("SELECT 1 FROM provisioning_workspaces WHERE idempotency_key = $1", [body.idempotency_key])).toBe(0);
  });

  it.each([
    ["a missing body", undefined],
    ["a short idempotency_key", { idempotency_key: "short" }],
    ["a missing name", { name: undefined }],
    ["an invalid owner email", { owner: { email: "not-an-email", name: "O" } }],
    ["a missing owner name", { owner: { email: "o@example.com" } }],
    ["a missing project", { project: undefined }],
    ["an invalid avatar_url", { owner: { email: "o@example.com", name: "O", avatar_url: "javascript:alert(1)" } }],
    ["an over-long workspace name", { name: "x".repeat(56) }],
    ["an invalid project key", { project: { name: "P", key: "TOO-LONG-KEY" } }],
  ])("rejects a malformed body with %s (400)", async (_label, overrides) => {
    const res = await post(overrides === undefined ? undefined : payload(overrides));
    expect(res.status).toBe(400);
    expect(res.body.done).toBe(false);
    expect(typeof res.body.message).toBe("string");
  });

  it("answers 409 for an existing user and never attaches them as owner", async () => {
    const first = payload();
    const created = await post(first);

    const second = payload({ owner: { email: first.owner.email.toUpperCase(), name: "Impostor" } });
    const res = await post(second);

    expect(created.status).toBe(201);
    expect(res.status).toBe(409);
    // The second request left nothing behind: no organization, team or idempotency row of its own,
    // and the e-mail still belongs to exactly the first owner.
    expect(await footprint({ ...second, owner: { email: "nobody@example.invalid" } })).toEqual({ users: 0, organizations: 0, teams: 0, idempotencyRows: 0 });
    expect(await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [first.owner.email.toLowerCase()])).toBe(1);
    expect(await count("SELECT 1 FROM users WHERE id = $1 AND name = 'Olga Owner'", [created.body.body.owner_user_id])).toBe(1);
    expect(await count("SELECT 1 FROM teams WHERE user_id = $1", [created.body.body.owner_user_id])).toBe(1);
  });

  describe("webhook", () => {
    it.each(["http://localhost:9000/hook", "http://127.0.0.1/hook", "http://10.1.2.3/hook", "http://169.254.169.254/latest"])(
      "rejects %s (400) and rolls back the whole workspace", async (url) => {
        const body = payload({ webhook: { url } });

        const res = await post(body);

        expect(res.status).toBe(400);
        expect(await count("SELECT 1 FROM users WHERE email = $1", [body.owner.email.toLowerCase()])).toBe(0);
        expect(await count("SELECT 1 FROM teams WHERE name = $1", [body.name])).toBe(0);
        expect(await count("SELECT 1 FROM provisioning_workspaces WHERE idempotency_key = $1", [body.idempotency_key])).toBe(0);
      });

    it("accepts a local URL when WEBHOOK_ALLOW_LOCAL_URLS=true", async () => {
      process.env.WEBHOOK_ALLOW_LOCAL_URLS = "true";
      try {
        const res = await post(payload({ webhook: { url: "http://localhost:9000/hook" } }));
        expect(res.status).toBe(201);
      } finally {
        delete process.env.WEBHOOK_ALLOW_LOCAL_URLS;
      }
    });

    it("returns the secret once, stores it encrypted, and omits it on replay", async () => {
      const body = payload({ webhook: { url: PUBLIC_HOOK, name: "Connector", events: ["task.created", "project.created"] } });

      const first = await post(body);
      const replay = await post(body);

      expect(first.status).toBe(201);
      const hook = first.body.body.webhook;
      expect(hook).toEqual({ id: expect.any(String), url: PUBLIC_HOOK, events: ["project.created", "task.created"], secret: expect.any(String) });
      expect(hook.secret.length).toBeGreaterThanOrEqual(32);

      const row = (await db.query("SELECT team_id, project_id, name, secret_encrypted, created_by FROM webhooks WHERE id = $1", [hook.id])).rows[0];
      expect(row).toMatchObject({ team_id: first.body.body.workspace.team_id, project_id: null, name: "Connector", created_by: first.body.body.owner_user_id });
      expect(row.secret_encrypted).not.toContain(hook.secret);

      expect(replay.status).toBe(200);
      expect(replay.body.body.webhook).toEqual({ id: hook.id, url: PUBLIC_HOOK, events: ["project.created", "task.created"] });
      expect(replay.raw).not.toContain(hook.secret);
    });

    it("subscribes to every event when events are omitted and rejects unknown events", async () => {
      const all = await post(payload({ webhook: { url: PUBLIC_HOOK } }));
      expect(all.status).toBe(201);
      expect(all.body.body.webhook.events.length).toBeGreaterThan(1);

      const unknown = await post(payload({ webhook: { url: PUBLIC_HOOK, events: ["nope.nothing"] } }));
      expect(unknown.status).toBe(400);
    });
  });

  it("allows retrying a key after a failed attempt", async () => {
    const body = payload({ webhook: { url: "http://localhost:9000/hook" } });
    expect((await post(body)).status).toBe(400);

    const retry = await post({ ...body, webhook: undefined });

    expect(retry.status).toBe(201);
  });
});
