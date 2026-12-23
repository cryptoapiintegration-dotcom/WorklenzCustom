jest.mock("../config/db", () => {
  // Real connection pool: the whole flow (SQL functions, constraints, session deserialization) is the subject here.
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
// The MCP audit/rate-limit side tables are not under test.
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));

import { randomUUID } from "crypto";
import express, { NextFunction, Request, Response } from "express";
import http from "http";
import db from "../config/db";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import apiRouter from "../routes/apis";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const KEY = "provisioning-e2e-test-key-8d2f6b1a7c3e";
const BASE = "/api/v1/admin/provisioning";
const master = { authorization: `Bearer ${KEY}` };

const integration = process.env.TEST_PROVISIONING_DATABASE_URL ? describe : describe.skip;

/**
 * Mirrors the order in app.ts: mcpBearerAuth, then the provisioning router (before any session middleware), then the
 * session-protected API behind a minimal isLoggedIn. There is no session middleware at all, so a request can only
 * be authenticated by a bearer token: a call without one proves that no cookie or e-mail step is involved.
 */
const createApp = () => {
  const app = express();
  app.use(express.json());
  app.use(mcpBearerAuth);
  app.use(BASE, createProvisioningRouter(createProvisioningRateLimiter(10_000)));
  app.use("/api/v1", (req: Request, res: Response, next: NextFunction) => {
    if (!(req as any).user) return res.status(401).json({ done: false, message: "Unauthorized" });
    return next();
  }, apiRouter);
  return app;
};

interface IProvisioned {
  teamId: string;
  projectId: string;
  admin: { userId: string; pat: string };
  member: { userId: string; pat: string };
}

integration("provisioning -> PAT end-to-end", () => {
  let server: http.Server;
  const original = {
    key: process.env[PROVISIONING_API_KEY_ENV],
    mode: process.env.WORKLENZ_DEPLOYMENT_MODE,
    encryption: process.env.ENCRYPTION_KEY,
  };

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
    process.env.ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    server = await listen(createApp());
  });

  afterAll(async () => {
    await closeServer(server);
    await db.pool.end();
    for (const [name, value] of [
      [PROVISIONING_API_KEY_ENV, original.key], ["WORKLENZ_DEPLOYMENT_MODE", original.mode], ["ENCRYPTION_KEY", original.encryption],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const provision = async (): Promise<IProvisioned> => {
    const suffix = randomUUID();
    const workspace = await requestJson(server, "POST", `${BASE}/workspaces`, {
      headers: master,
      body: {
        idempotency_key: `ws-${suffix}`,
        name: `E2E ${suffix.slice(0, 8)}`,
        owner: { email: `owner.${suffix}@example.com`, name: "Olga Owner" },
        project: { name: "Onboarding" },
      },
    });
    expect(workspace.status).toBe(201);
    const teamId = workspace.body.body.workspace.team_id as string;
    const projectId = workspace.body.body.project.id as string;

    const addUser = async (label: string, role: string, isBot: boolean) => {
      const res = await requestJson(server, "POST", `${BASE}/users`, {
        headers: master,
        body: {
          workspace: { idempotency_key: `ws-${suffix}` },
          idempotency_key: `user-${label}-${suffix}`,
          email: `${label}.${suffix}@example.com`,
          name: `${label} user`,
          role,
          is_bot: isBot,
          project_ids: [projectId],
        },
      });
      expect(res.status).toBe(201);
      const userId = res.body.body.user.id as string;

      const token = await requestJson(server, "POST", `${BASE}/tokens`, {
        headers: master,
        body: { team_id: teamId, user_id: userId, name: `${label} PAT`, idempotency_key: `token-${label}-${suffix}` },
      });
      expect(token.status).toBe(201);
      const pat = token.body.body.plaintext_token as string;
      expect(pat).toMatch(/^wlz_st_/);
      return { userId, pat };
    };

    return { teamId, projectId, admin: await addUser("admin", "admin", false), member: await addUser("bot", "member", true) };
  };

  const bearer = (pat: string) => ({ authorization: `Bearer ${pat}` });

  const taskNames = (list: any): string[] =>
    (list.body.body.groups ?? []).flatMap((group: any) => (group.tasks ?? []).map((task: any) => task.name));

  it.each([
    ["admin", "admin" as const],
    ["member/bot", "member" as const],
  ])("a fresh PAT of the %s creates and reads a task with no session and no e-mail step", async (_label, who) => {
    const p = await provision();
    const actor = p[who];
    const name = `Task by ${who} ${randomUUID()}`;

    const created = await requestJson(server, "POST", "/api/v1/tasks/quick-task", {
      headers: bearer(actor.pat),
      body: { name, project_id: p.projectId },
    });
    expect(created.status).toBe(200);
    expect(created.body.done).toBe(true);
    const taskId = created.body.body.task_id.id as string;

    const row = (await db.query("SELECT project_id, reporter_id, name FROM tasks WHERE id = $1", [taskId])).rows[0];
    expect(row).toEqual({ project_id: p.projectId, reporter_id: actor.userId, name });

    const list = await requestJson(server, "GET", `/api/v1/tasks/list/v3/${p.projectId}`, { headers: bearer(actor.pat) });
    expect(list.status).toBe(200);
    expect(taskNames(list)).toContain(name);

    // A request without any credentials reaches nothing: the PAT is the only way in.
    const anonymous = await requestJson(server, "GET", `/api/v1/tasks/list/v3/${p.projectId}`);
    expect(anonymous.status).toBe(401);
  });

  it("creates a task through POST /api/v1/tasks as well", async () => {
    const p = await provision();
    const name = `Full create ${randomUUID()}`;
    // The full create endpoint takes explicit status and priority ids (the UI loads them from the project).
    const statusId = (await db.query(
      `SELECT ts.id FROM task_statuses ts JOIN sys_task_status_categories c ON c.id = ts.category_id
       WHERE ts.project_id = $1 AND c.is_todo IS TRUE LIMIT 1`, [p.projectId])).rows[0].id;
    const priorityId = (await db.query("SELECT id FROM task_priorities WHERE value = 1")).rows[0].id;

    const created = await requestJson(server, "POST", "/api/v1/tasks", {
      headers: bearer(p.admin.pat),
      body: { name, project_id: p.projectId, status_id: statusId, priority_id: priorityId },
    });
    expect(created.status).toBe(200);
    expect(created.body.done).toBe(true);
    const list = await requestJson(server, "GET", `/api/v1/tasks/list/v3/${p.projectId}`, { headers: bearer(p.admin.pat) });
    expect(taskNames(list)).toContain(name);
  });

  it("stores only the hash of the PAT and keeps it out of every read-back", async () => {
    const p = await provision();
    const rows = (await db.query("SELECT * FROM mcp_service_tokens WHERE team_id = $1", [p.teamId])).rows;

    expect(rows).toHaveLength(2);
    for (const pat of [p.admin.pat, p.member.pat]) {
      expect(JSON.stringify(rows)).not.toContain(pat);
    }
    expect(rows.every((row) => row.expires_at === null && row.scopes.join() === "read,write")).toBe(true);
  });

  it("denies a PAT of workspace A on workspace B projects and tasks (read and mutation)", async () => {
    const a = await provision();
    const b = await provision();
    const secret = `Workspace B task ${randomUUID()}`;
    const priorityId = (await db.query("SELECT id FROM task_priorities WHERE value = 1")).rows[0].id;
    const created = await requestJson(server, "POST", "/api/v1/tasks/quick-task", {
      headers: bearer(b.admin.pat), body: { name: secret, project_id: b.projectId },
    });
    const taskId = created.body.body.task_id.id as string;
    const before = (await db.query("SELECT COUNT(*)::INT AS n FROM tasks WHERE project_id = $1", [b.projectId])).rows[0].n;

    const read = await requestJson(server, "GET", `/api/v1/tasks/list/v3/${b.projectId}`, { headers: bearer(a.admin.pat) });
    const create = await requestJson(server, "POST", "/api/v1/tasks/quick-task", {
      headers: bearer(a.admin.pat), body: { name: "Intruder", project_id: b.projectId },
    });
    const createFull = await requestJson(server, "POST", "/api/v1/tasks", {
      headers: bearer(a.admin.pat), body: { name: "Intruder", project_id: b.projectId },
    });
    const doneStatusId = (await db.query(
      `SELECT ts.id FROM task_statuses ts JOIN sys_task_status_categories c ON c.id = ts.category_id
       WHERE ts.project_id = $1 AND c.is_done IS TRUE LIMIT 1`, [b.projectId])).rows[0].id;
    const update = await requestJson(server, "PUT", `/api/v1/tasks/${taskId}`, {
      headers: bearer(a.admin.pat), body: { name: "Hijacked", project_id: b.projectId, priority_id: priorityId, status_id: doneStatusId },
    });
    const changeStatus = await requestJson(server, "PUT", `/api/v1/tasks/status/${doneStatusId}/${taskId}`, {
      headers: bearer(a.admin.pat), body: { project_id: b.projectId },
    });
    const remove = await requestJson(server, "DELETE", `/api/v1/tasks/${taskId}`, { headers: bearer(a.admin.pat) });

    for (const res of [read, create, createFull, update, changeStatus, remove]) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.raw).not.toContain(secret);
    }
    const after = await db.query("SELECT name, status_id FROM tasks WHERE project_id = $1", [b.projectId]);
    expect(after.rows).toHaveLength(before);
    expect(after.rows.map((row) => row.name)).toEqual([secret]);
    expect(after.rows[0].status_id).not.toBe(doneStatusId);
  });

  it("stops working when the member is deactivated or the token revoked", async () => {
    const p = await provision();
    const url = `/api/v1/tasks/list/v3/${p.projectId}`;
    expect((await requestJson(server, "GET", url, { headers: bearer(p.member.pat) })).status).toBe(200);

    await db.query("UPDATE team_members SET active = FALSE WHERE team_id = $1 AND user_id = $2", [p.teamId, p.member.userId]);
    expect((await requestJson(server, "GET", url, { headers: bearer(p.member.pat) })).status).toBe(401);

    await db.query("UPDATE mcp_service_tokens SET revoked_at = NOW() WHERE team_id = $1 AND user_id = $2", [p.teamId, p.admin.userId]);
    expect((await requestJson(server, "GET", url, { headers: bearer(p.admin.pat) })).status).toBe(401);
  });

  it("replays the whole onboarding without duplicates and without any plaintext secret", async () => {
    const suffix = randomUUID();
    const workspaceBody = {
      idempotency_key: `ws-${suffix}`, name: `Replay ${suffix.slice(0, 8)}`,
      owner: { email: `owner.${suffix}@example.com`, name: "Olga" }, project: { name: "P" },
    };
    const ws = await requestJson(server, "POST", `${BASE}/workspaces`, { headers: master, body: workspaceBody });
    const teamId = ws.body.body.workspace.team_id as string;
    const userBody = {
      workspace: { team_id: teamId }, idempotency_key: `user-${suffix}`, email: `u.${suffix}@example.com`, name: "U",
      role: "admin", project_ids: [ws.body.body.project.id],
    };
    const user = await requestJson(server, "POST", `${BASE}/users`, { headers: master, body: userBody });
    const tokenBody = { team_id: teamId, user_id: user.body.body.user.id, name: "PAT", idempotency_key: `token-${suffix}` };
    const token = await requestJson(server, "POST", `${BASE}/tokens`, { headers: master, body: tokenBody });
    const footprint = async () => (await db.query(
      `SELECT (SELECT COUNT(*)::INT FROM team_members WHERE team_id = $1) AS members,
              (SELECT COUNT(*)::INT FROM mcp_service_tokens WHERE team_id = $1) AS tokens,
              (SELECT COUNT(*)::INT FROM users WHERE LOWER(email) IN ($2, $3)) AS users`,
      [teamId, workspaceBody.owner.email, userBody.email])).rows[0];
    const before = await footprint();

    const replays = [
      await requestJson(server, "POST", `${BASE}/workspaces`, { headers: master, body: workspaceBody }),
      await requestJson(server, "POST", `${BASE}/users`, { headers: master, body: userBody }),
      await requestJson(server, "POST", `${BASE}/tokens`, { headers: master, body: tokenBody }),
    ];

    expect(replays.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(replays.map((r) => r.body.body.created)).toEqual([false, false, false]);
    expect(await footprint()).toEqual(before);
    expect(before).toEqual({ members: 2, tokens: 1, users: 2 });
    const combined = replays.map((r) => r.raw).join("\n");
    expect(combined).not.toContain(token.body.body.plaintext_token);
    // The metadata carries the 14-character display prefix, never the secret or its hash.
    expect(combined).not.toContain("plaintext_token");
    expect(combined).not.toContain("token_hash");
    expect(combined).not.toContain(token.body.body.plaintext_token.slice(0, 20));
    expect(replays[2].body.body.token.id).toBe(token.body.body.token.id);
    expect(replays[2].body.body.token.token_prefix).toBe(token.body.body.token.token_prefix);
    expect(replays[2].body.body.token.scopes).toEqual(["read", "write"]);
  });

  describe("deployment mode", () => {
    // WORKLENZ_DEPLOYMENT_MODE is read per call by the entitlement gate, so one process can exercise both modes.
    const createAndRead = async (p: IProvisioned) => ({
      created: await requestJson(server, "POST", "/api/v1/tasks/quick-task", {
        headers: bearer(p.member.pat), body: { name: `Mode ${randomUUID()}`, project_id: p.projectId },
      }),
      list: await requestJson(server, "GET", `/api/v1/tasks/list/v3/${p.projectId}`, { headers: bearer(p.member.pat) }),
    });
    const inMode = async <T>(mode: string, run: () => Promise<T>): Promise<T> => {
      process.env.WORKLENZ_DEPLOYMENT_MODE = mode;
      try {
        return await run();
      } finally {
        if (original.mode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
        else process.env.WORKLENZ_DEPLOYMENT_MODE = original.mode;
      }
    };

    it("a fresh PAT creates and reads tasks in the default self-hosted deployment mode", async () => {
      const p = await provision();
      const { created, list } = await inMode("self_hosted", () => createAndRead(p));

      expect(created.status).toBe(200);
      expect(created.body.done).toBe(true);
      expect(list.status).toBe(200);
    });

    // Documented limit (see docs/provisioning-api.md): in cloud mode the entitlement gate ignores the organization's
    // SELF_HOSTED license type, so a provisioned workspace needs a Business plan source there. Provisioning does not
    // grant one; this test pins the current behavior so a change is noticed.
    it("is refused with plan_required in cloud mode, where a provisioned organization has no Business plan", async () => {
      const p = await provision();
      const { created, list } = await inMode("cloud", () => createAndRead(p));

      expect(created.status).toBe(403);
      expect(created.body.body).toEqual({ code: "plan_required" });
      expect(list.status).toBe(403);
    });
  });
});
