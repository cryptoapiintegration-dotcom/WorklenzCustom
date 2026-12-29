jest.mock("../config/db", () => {
  // Real connection pool: the SQL guards, the session function and the constraints are the subject here.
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
// No object storage here: an upload must succeed so that the attachment rows stay.
jest.mock("../shared/storage", () => ({
  ...jest.requireActual("../shared/storage"),
  uploadBase64: jest.fn().mockResolvedValue("https://storage.example.com/file"),
}));
jest.mock("../shared/s3", () => ({
  ...jest.requireActual("../shared/s3"),
  uploadBase64: jest.fn().mockResolvedValue("https://storage.example.com/file"),
}));
// The MCP audit/rate-limit side tables are not under test.
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));

import { randomUUID } from "crypto";
import express, { NextFunction, Request, Response } from "express";
import http from "http";
import db from "../config/db";
import mcpRouter from "../mcp/mcp-router";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import { ACCESS_TOKEN_PREFIX, generateToken, hashToken } from "../mcp/tokens";
import { deserializeInTeam } from "../passport/deserialize";
import apiRouter from "../routes/apis";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { PROVISIONING_SERVICE_TOKEN_ACCESS_ENV } from "../services/provisioning/provisioned-token-access";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";
import { PROJECT_ROLE_PERMISSIONS } from "../shared/organization-permissions";
import { IO } from "../shared/io";

const KEY = "member-token-e2e-test-key-4b1c9d7e2a5f";
const BASE = "/api/v1/admin/provisioning";
const TOKENS = "/api/v1/webhooks/tokens";
const master = { authorization: `Bearer ${KEY}` };
const COMMON_REJECTION = "user_id must be an active, non-guest member of this workspace";

const integration = process.env.TEST_PROVISIONING_DATABASE_URL ? describe : describe.skip;

/**
 * Mirrors the order in app.ts: mcpBearerAuth, the provisioning router, then the session-protected API. The browser
 * session is stood in for by a test header naming the signed-in user and workspace; the session object itself is
 * built by the real deserialize function.
 */
const createApp = () => {
  const app = express();
  app.use(express.json());
  app.use(mcpBearerAuth);
  app.use(BASE, createProvisioningRouter(createProvisioningRateLimiter(10_000)));
  app.use("/mcp", mcpRouter);
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const session = req.headers["x-test-session"];
    if ((req as any).user || typeof session !== "string") return next();
    const [userId, teamId] = session.split(":");
    void deserializeInTeam({ id: userId }, teamId, (error: unknown, user: unknown) => {
      (req as any).user = user;
      next(error);
    });
  });
  app.use("/api/v1", (req: Request, res: Response, next: NextFunction) => {
    if (!(req as any).user) return res.status(401).json({ done: false, message: "Unauthorized" });
    return next();
  }, apiRouter);
  return app;
};

interface IWorkspace {
  teamId: string;
  organizationId: string;
  projectId: string;
  ownerId: string;
  adminId: string;
  memberId: string;
}

integration("service tokens issued for Member accounts", () => {
  let server: http.Server;
  const names = [
    PROVISIONING_API_KEY_ENV, PROVISIONING_SERVICE_TOKEN_ACCESS_ENV, "WORKLENZ_DEPLOYMENT_MODE", "ENCRYPTION_KEY",
  ];
  const original = names.map((name) => [name, process.env[name]] as const);

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
    process.env.ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    delete process.env[PROVISIONING_SERVICE_TOKEN_ACCESS_ENV];
    server = await listen(createApp());
  });

  afterAll(async () => {
    await closeServer(server);
    await db.pool.end();
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const provisionUser = async (teamId: string, projectId: string, label: string, role: "admin" | "member") => {
    const suffix = randomUUID();
    const res = await requestJson(server, "POST", `${BASE}/users`, {
      headers: master,
      body: {
        workspace: { team_id: teamId },
        idempotency_key: `user-${suffix}`,
        email: `${label}.${suffix}@example.com`,
        name: `${label} user`,
        role,
        project_ids: [projectId],
      },
    });
    expect(res.status).toBeLessThan(300);
    return res.body.body.user.id as string;
  };

  const provision = async (): Promise<IWorkspace> => {
    const suffix = randomUUID();
    const res = await requestJson(server, "POST", `${BASE}/workspaces`, {
      headers: master,
      body: {
        idempotency_key: `ws-${suffix}`,
        name: `Tokens ${suffix.slice(0, 8)}`,
        owner: { email: `owner.${suffix}@example.com`, name: "Olga Owner" },
        project: { name: "Onboarding" },
      },
    });
    expect(res.status).toBe(201);
    const teamId = res.body.body.workspace.team_id as string;
    const projectId = res.body.body.project.id as string;
    const team = (await db.query("SELECT user_id, organization_id FROM teams WHERE id = $1", [teamId])).rows[0];
    return {
      teamId,
      projectId,
      organizationId: team.organization_id,
      ownerId: team.user_id,
      adminId: await provisionUser(teamId, projectId, "admin", "admin"),
      memberId: await provisionUser(teamId, projectId, "bot", "member"),
    };
  };

  /** Provisioning never attaches a user across organizations; an accepted invitation does. */
  const joinAsMember = async (w: IWorkspace, userId: string) => {
    const membership = await db.query(
      `INSERT INTO team_members (user_id, team_id, role_id)
       SELECT $1, $2, id FROM roles WHERE team_id = $2 AND name = 'Member' RETURNING id`,
      [userId, w.teamId],
    );
    await db.query("SELECT create_project_member($1::JSON)", [
      JSON.stringify({ team_member_id: membership.rows[0].id, team_id: w.teamId, project_id: w.projectId }),
    ]);
  };

  const session = (w: IWorkspace, userId: string) => ({ "x-test-session": `${userId}:${w.teamId}` });
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const taskList = (projectId: string) => `/api/v1/tasks/list/v3/${projectId}`;

  const issue = (w: IWorkspace, actorId: string, body: Record<string, unknown> = {}) =>
    requestJson(server, "POST", TOKENS, { headers: session(w, actorId), body: { name: "Agent", ...body } });

  /** Issues a token and returns its id and secret. */
  const mint = async (w: IWorkspace, actorId: string, body: Record<string, unknown> = {}) => {
    const res = await issue(w, actorId, body);
    expect(res.status).toBe(201);
    return { id: res.body.body.id as string, secret: res.body.body.token as string };
  };

  const listTokens = (w: IWorkspace, actorId: string, query = "") =>
    requestJson(server, "GET", `${TOKENS}${query}`, { headers: session(w, actorId) });
  const rotate = (w: IWorkspace, actorId: string, tokenId: string) =>
    requestJson(server, "POST", `${TOKENS}/${tokenId}/rotate`, { headers: session(w, actorId) });
  const revoke = (w: IWorkspace, actorId: string, tokenId: string) =>
    requestJson(server, "DELETE", `${TOKENS}/${tokenId}`, { headers: session(w, actorId) });
  const use = (token: string, path: string) => requestJson(server, "GET", path, { headers: bearer(token) });
  const quickTask = (token: string, projectId: string, name: string) =>
    requestJson(server, "POST", "/api/v1/tasks/quick-task", { headers: bearer(token), body: { name, project_id: projectId } });

  const callTool = (token: string, name: string, args: Record<string, unknown>) =>
    requestJson(server, "POST", "/mcp", {
      headers: { ...bearer(token), accept: "application/json, text/event-stream" },
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });

  const setRole = (teamId: string, userId: string, role: string) =>
    db.query(
      `UPDATE team_members SET role_id = (SELECT id FROM roles WHERE team_id = $1 AND name = $3)
        WHERE team_id = $1 AND user_id = $2`,
      [teamId, userId, role],
    );

  const tokenRow = async (tokenId: string) =>
    (await db.query("SELECT * FROM mcp_service_tokens WHERE id = $1", [tokenId])).rows[0];

  describe("issuing, listing and revoking", () => {
    it.each(["ownerId", "adminId"] as const)("lets the %s do all three for a Member", async (who) => {
      const w = await provision();
      const actorId = w[who];
      const created = await issue(w, actorId, { user_id: w.memberId });
      expect(created.status).toBe(201);
      const secret = created.body.body.token as string;
      expect(secret).toMatch(/^wlz_st_/);

      const row = await tokenRow(created.body.body.id);
      expect(row).toMatchObject({ user_id: w.memberId, team_id: w.teamId, issued_by: actorId, on_behalf: true });
      expect(row.token_hash).toBe(hashToken(secret));
      expect(JSON.stringify(row)).not.toContain(secret);

      const own = await mint(w, actorId);
      expect(await tokenRow(own.id)).toMatchObject({ user_id: actorId, issued_by: actorId, on_behalf: false });

      const filtered = await listTokens(w, actorId, `?user_id=${w.memberId}`);
      expect(filtered.status).toBe(200);
      const actorName = (await db.query("SELECT name FROM users WHERE id = $1", [actorId])).rows[0].name;
      expect(filtered.body.body).toHaveLength(1);
      expect(filtered.body.body[0]).toMatchObject({
        id: created.body.body.id, user_name: "bot user", issued_by: actorId, issued_by_name: actorName, can_rotate: true,
      });
      expect(filtered.raw).not.toContain(secret);
      expect(filtered.raw).not.toContain("token_hash");
      expect((await listTokens(w, actorId)).body.body).toHaveLength(2);

      // The token acts as the Member: it works on the Member's project and has no administrator rights.
      expect((await quickTask(secret, w.projectId, "By the agent")).status).toBe(200);
      const task = (await db.query("SELECT reporter_id FROM tasks WHERE project_id = $1", [w.projectId])).rows[0];
      expect(task.reporter_id).toBe(w.memberId);
      expect((await use(secret, "/api/v1/webhooks")).status).toBe(401);

      expect((await revoke(w, actorId, created.body.body.id)).status).toBe(200);
      expect((await use(secret, taskList(w.projectId))).status).toBe(401);
    });

    it("offers only eligible Members as accounts", async () => {
      const w = await provision();
      const res = await requestJson(server, "GET", `${TOKENS}/accounts`, { headers: session(w, w.adminId) });
      expect(res.status).toBe(200);
      expect(res.body.body.map((account: any) => account.id)).toEqual([w.memberId]);
    });

    it("keeps issuing for yourself unchanged when user_id is absent or your own", async () => {
      const w = await provision();
      for (const body of [{}, { user_id: null }, { user_id: w.adminId }, { user_id: w.adminId.toUpperCase() }]) {
        const own = await mint(w, w.adminId, body);
        expect(await tokenRow(own.id)).toMatchObject({ user_id: w.adminId, on_behalf: false });
      }
    });

    it("rejects privileged targets with 403", async () => {
      const w = await provision();
      const lead = await provisionUser(w.teamId, w.projectId, "lead", "member");
      await setRole(w.teamId, lead, "Team Lead");
      const otherAdmin = await provisionUser(w.teamId, w.projectId, "admin2", "admin");

      for (const userId of [w.ownerId, otherAdmin, lead]) {
        expect((await issue(w, w.adminId, { user_id: userId })).status).toBe(403);
      }
      // The workspace owner of record stays protected even if their role row says Member.
      await setRole(w.teamId, w.ownerId, "Member");
      expect((await issue(w, w.adminId, { user_id: w.ownerId })).status).toBe(403);
    });

    it("treats Team Lead as privileged by its name, as in a workspace created in the app", async () => {
      const w = await provision();
      // create_new_team gives this role no admin_role, unlike a provisioned workspace.
      await db.query("UPDATE roles SET admin_role = FALSE WHERE team_id = $1 AND name = 'Team Lead'", [w.teamId]);
      const lead = await provisionUser(w.teamId, w.projectId, "lead", "member");
      const token = await mint(w, w.adminId, { user_id: lead });
      await setRole(w.teamId, lead, "Team Lead");

      expect((await issue(w, w.adminId, { user_id: lead })).status).toBe(403);
      const accounts = await requestJson(server, "GET", `${TOKENS}/accounts`, { headers: session(w, w.adminId) });
      expect(accounts.body.body.map((account: any) => account.id)).toEqual([w.memberId]);
      expect((await listTokens(w, w.adminId, `?user_id=${lead}`)).body.body[0].can_rotate).toBe(false);
      expect((await rotate(w, w.adminId, token.id)).status).toBe(403);
      const promoted = await use(token.secret, taskList(w.projectId));
      expect([promoted.status, promoted.body.body]).toEqual([403, { code: "role_not_allowed" }]);
    });

    it("rejects unknown, foreign, deactivated, guest and deleted accounts with one message", async () => {
      const w = await provision();
      const other = await provision();
      const deactivated = await provisionUser(w.teamId, w.projectId, "off", "member");
      const guest = await provisionUser(w.teamId, w.projectId, "guest", "member");
      const deleted = await provisionUser(w.teamId, w.projectId, "gone", "member");
      await db.query("UPDATE team_members SET active = FALSE WHERE team_id = $1 AND user_id = $2", [w.teamId, deactivated]);
      await db.query("UPDATE team_members SET is_guest = TRUE WHERE team_id = $1 AND user_id = $2", [w.teamId, guest]);
      await db.query("UPDATE users SET is_deleted = TRUE WHERE id = $1", [deleted]);

      for (const userId of [randomUUID(), other.memberId, deactivated, guest, deleted, "not-a-uuid", "", 42]) {
        const res = await issue(w, w.adminId, { user_id: userId });
        expect([userId, res.status, res.body.message]).toEqual([userId, 400, COMMON_REJECTION]);
      }
      const count = await db.query("SELECT COUNT(*)::INT AS n FROM mcp_service_tokens WHERE team_id = $1", [w.teamId]);
      expect(count.rows[0].n).toBe(0);
    });

    it("refuses a Member or Team Lead caller, and every bearer token on token management", async () => {
      const w = await provision();
      const lead = await provisionUser(w.teamId, w.projectId, "lead", "member");
      await setRole(w.teamId, lead, "Team Lead");
      const target = await provisionUser(w.teamId, w.projectId, "target", "member");
      const token = await mint(w, w.adminId, { user_id: target });
      const adminToken = await mint(w, w.adminId);

      for (const actorId of [w.memberId, lead]) {
        expect((await issue(w, actorId, { user_id: target })).status).toBe(401);
        expect((await listTokens(w, actorId)).status).toBe(401);
        expect((await rotate(w, actorId, token.id)).status).toBe(401);
        expect((await revoke(w, actorId, token.id)).status).toBe(401);
      }

      const routes = [
        ["GET", TOKENS], ["GET", `${TOKENS}/accounts`], ["POST", TOKENS],
        ["POST", `${TOKENS}/${token.id}/rotate`], ["DELETE", `${TOKENS}/${token.id}`],
      ] as const;
      for (const [method, path] of routes) {
        const res = await requestJson(server, method, path, { headers: bearer(adminToken.secret), body: { name: "x" } });
        expect([method, path, res.status, res.body.body]).toEqual([method, path, 403, { code: "route_not_allowed" }]);
      }
      expect((await tokenRow(token.id)).revoked_at).toBeNull();
    });

    it("does not let a read token write", async () => {
      const w = await provision();
      const token = await mint(w, w.adminId, { user_id: w.memberId, scopes: ["read"] });
      expect((await use(token.secret, taskList(w.projectId))).status).toBe(200);
      const res = await quickTask(token.secret, w.projectId, "No");
      expect([res.status, res.body.body]).toEqual([403, { code: "insufficient_scope" }]);
    });

    it("keeps a token of workspace A out of workspace B even when its user belongs to both", async () => {
      const a = await provision();
      const b = await provision();
      await joinAsMember(b, a.memberId);
      const workspaceB = `Secret workspace ${randomUUID()}`;
      await db.query("UPDATE teams SET name = $2 WHERE id = $1", [b.teamId, workspaceB]);
      const secretName = `Workspace B only ${randomUUID()}`;
      const inB = await mint(b, b.adminId, { user_id: a.memberId });
      const taskB = (await quickTask(inB.secret, b.projectId, secretName)).body.body.task_id.id as string;

      const token = await mint(a, a.adminId, { user_id: a.memberId });
      const attempts = [
        await use(token.secret, taskList(b.projectId)),
        await use(token.secret, `/api/v1/projects/${b.projectId}`),
        await use(token.secret, `/api/v1/tasks/info?task_id=${taskB}&project_id=${b.projectId}`),
        await use(token.secret, "/api/v1/home/tasks?group_by=0&current_tab=All&is_calendar_view=false&time_zone=UTC"),
        await use(token.secret, `/api/v1/tasks/search?projectId=${b.projectId}&searchQuery=Workspace`),
        await quickTask(token.secret, b.projectId, "Intruder"),
      ];
      for (const res of attempts) expect(res.raw).not.toContain(secretName);
      // The member list names nobody's other workspaces, to a token or to a browser session.
      for (const headers of [bearer(token.secret), session(a, a.adminId)]) {
        const members = await requestJson(server, "GET", "/api/v1/team-members/list", { headers });
        expect([members.status, members.raw.includes("bot user"), members.raw.includes(workspaceB)])
          .toEqual([200, true, false]);
      }
      expect(attempts.map((res) => res.status)).toEqual([403, 403, 403, 200, 403, 403]);
      expect((await db.query("SELECT COUNT(*)::INT AS n FROM tasks WHERE project_id = $1", [b.projectId])).rows[0].n).toBe(1);

      // A task of A must not pull in rows of B by their ids.
      const taskA = (await quickTask(token.secret, a.projectId, "Own task")).body.body.task_id.id as string;

      // A browser session of that user may switch to B for a task of B, but one request logs in one workspace.
      const split = await requestJson(server, "POST", "/api/v1/task-time-log", {
        headers: session(a, a.memberId),
        body: { id: taskA, entries: [{ id: taskB, seconds_spent: 60, formatted_start: new Date().toISOString() }] },
      });
      expect(split.status).toBe(403);
      expect((await db.query("SELECT COUNT(*)::INT AS n FROM task_work_log WHERE task_id = $1", [taskB])).rows[0].n).toBe(0);
      const label = async (w: IWorkspace, name: string) =>
        (await db.query(
          "INSERT INTO team_labels (name, team_id, color_code) VALUES ($1, $2, '#000000') RETURNING id",
          [name, w.teamId],
        )).rows[0].id as string;
      const labelA = await label(a, "Own label");
      const secretLabel = `B only ${randomUUID().slice(0, 8)}`;
      const labelB = await label(b, secretLabel);
      const info = (projectId: string) => use(token.secret, `/api/v1/tasks/info?task_id=${taskA}&project_id=${projectId}`);
      const setLabels = (labels: string[]) =>
        requestJson(server, "PUT", `/api/v1/tasks/labels/${taskA}`, { headers: bearer(token.secret), body: { labels } });
      const labelsOfTaskA = async () =>
        (await db.query("SELECT label_id FROM task_labels WHERE task_id = $1", [taskA])).rows.map((row) => row.label_id);

      expect((await info(a.projectId)).status).toBe(200);
      // Inside the workspace, another project needs what the project routes need.
      const otherProject = (await db.query(
        `INSERT INTO projects (name, key, owner_id, team_id, color_code, status_id, health_id)
         SELECT 'Other project', 'OTH', owner_id, team_id, color_code, status_id, health_id
           FROM projects WHERE id = $1 RETURNING id`,
        [a.projectId],
      )).rows[0].id as string;
      expect((await info(otherProject)).status).toBe(400);
      const admin = await mint(a, a.adminId);
      expect((await use(admin.secret, `/api/v1/tasks/info?task_id=${taskA}&project_id=${otherProject}`)).status).toBe(200);
      await db.query("SELECT create_project_member($1::JSON)", [
        JSON.stringify({
          team_member_id: (await db.query(
            "SELECT id FROM team_members WHERE team_id = $1 AND user_id = $2", [a.teamId, a.memberId],
          )).rows[0].id,
          team_id: a.teamId,
          project_id: otherProject,
        }),
      ]);
      expect((await info(otherProject)).status).toBe(200);
      // The project's own permission scheme can still hide it from Members.
      const schemeId = (await db.query(
        "INSERT INTO permission_schemes (team_id, name) VALUES ($1, 'Closed') RETURNING id",
        [a.teamId],
      )).rows[0].id as string;
      await db.query(
        "INSERT INTO permission_scheme_grants (scheme_id, permission, role_name, granted) VALUES ($1, $2, 'Member', FALSE)",
        [schemeId, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT],
      );
      await db.query("INSERT INTO project_scheme_assignments (project_id, scheme_id) VALUES ($1, $2)", [otherProject, schemeId]);
      expect((await info(otherProject)).status).toBe(400);
      const foreignInfo = await info(b.projectId);
      expect([foreignInfo.status, foreignInfo.body.body]).toEqual([400, null]);
      expect((await setLabels([labelA])).status).toBe(200);
      const foreignLabel = await setLabels([labelA, labelB]);
      expect([foreignLabel.status, foreignLabel.raw.includes(secretLabel)]).toEqual([400, false]);
      expect(await labelsOfTaskA()).toEqual([labelA]);
      expect((await setLabels([])).status).toBe(200);
      expect(await labelsOfTaskA()).toEqual([]);

      // The Member may delete this attachment from B, but not with the token of A.
      const attachmentId = (await db.query(
        `INSERT INTO task_attachments (name, size, type, task_id, team_id, project_id, uploaded_by)
         VALUES ('b.txt', 3, 'txt', $1, $2, $3, $4) RETURNING id`,
        [taskB, b.teamId, b.projectId, a.memberId],
      )).rows[0].id as string;
      const remove = (secret: string) =>
        requestJson(server, "DELETE", `/api/v1/attachments/tasks/${attachmentId}`, { headers: bearer(secret) });
      expect((await remove(token.secret)).status).toBe(403);
      expect((await db.query("SELECT 1 FROM task_attachments WHERE id = $1", [attachmentId])).rowCount).toBe(1);
      expect((await remove(inB.secret)).status).toBe(200);
    });
  });

  describe("MCP idempotency_key", () => {
    it("replays a saved result only inside the workspace of the token that saved it", async () => {
      const a = await provision();
      const b = await provision();
      await joinAsMember(b, a.memberId);
      const inA = await mint(a, a.adminId, { user_id: a.memberId });
      const inB = await mint(b, b.adminId, { user_id: a.memberId });
      const secretName = `Workspace B only ${randomUUID()}`;
      const inProjectB = { project_id: b.projectId, name: secretName, idempotency_key: "nightly-1" };
      const tasksOfB = async () =>
        (await db.query("SELECT COUNT(*)::INT AS n FROM tasks WHERE project_id = $1", [b.projectId])).rows[0].n;

      const saved = await callTool(inB.secret, "create_task", inProjectB);
      expect([saved.body.result.isError, saved.raw.includes(secretName)]).toEqual([undefined, true]);

      const fromA = await callTool(inA.secret, "create_task", inProjectB);
      expect([fromA.body.result.isError, fromA.raw.includes(secretName)]).toEqual([true, false]);
      const own = await callTool(inA.secret, "create_task", { ...inProjectB, project_id: a.projectId, name: "Own task" });
      expect(own.body.result.isError).toBeUndefined();

      const replayed = await callTool(inB.secret, "create_task", inProjectB);
      const task = (res: typeof saved) => JSON.parse(res.body.result.content[0].text);
      expect(task(replayed)).toEqual(task(saved));
      expect(await tasksOfB()).toBe(1);
    });
  });

  describe("rotation", () => {
    it("refuses to hand an Admin the secret of an Owner's or another Admin's token", async () => {
      const w = await provision();
      const otherAdmin = await provisionUser(w.teamId, w.projectId, "admin2", "admin");
      const ownersToken = await mint(w, w.ownerId);
      const otherToken = await mint(w, otherAdmin);

      for (const [actorId, token] of [[w.adminId, ownersToken], [w.adminId, otherToken], [w.ownerId, otherToken]] as const) {
        const before = await tokenRow(token.id);
        expect((await rotate(w, actorId, token.id)).status).toBe(403);
        expect((await tokenRow(token.id)).token_hash).toBe(before.token_hash);
      }
      const listed = (await listTokens(w, w.adminId)).body.body as any[];
      expect(listed.map((t) => t.can_rotate)).toEqual([false, false]);

      expect((await rotate(w, w.ownerId, ownersToken.id)).status).toBe(200);
      expect(await tokenRow(ownersToken.id)).toMatchObject({ on_behalf: false, issued_by: w.ownerId });
      // List and revoke keep their rules.
      expect((await revoke(w, w.adminId, ownersToken.id)).status).toBe(200);
    });

    it("turns a Member's own token into an on-behalf token when someone else rotates it", async () => {
      const w = await provision();
      const provisioned = await requestJson(server, "POST", `${BASE}/tokens`, {
        headers: master,
        body: { team_id: w.teamId, user_id: w.memberId, name: "Own PAT", idempotency_key: `token-${randomUUID()}` },
      });
      const id = provisioned.body.body.token.id as string;
      expect(await tokenRow(id)).toMatchObject({ on_behalf: false, issued_by: null });
      expect((await use(provisioned.body.body.plaintext_token, "/api/v1/todo-list")).status).toBe(200);

      const rotated = await rotate(w, w.adminId, id);
      expect(rotated.status).toBe(200);
      expect(await tokenRow(id)).toMatchObject({ on_behalf: true, issued_by: w.adminId });
      expect((await use(provisioned.body.body.plaintext_token, taskList(w.projectId))).status).toBe(401);
      expect((await use(rotated.body.body.token, taskList(w.projectId))).status).toBe(200);
      expect((await use(rotated.body.body.token, "/api/v1/todo-list")).status).toBe(403);
    });

    it("is refused for an on-behalf token while its user is not an eligible Member", async () => {
      const w = await provision();
      const token = await mint(w, w.adminId, { user_id: w.memberId });
      await setRole(w.teamId, w.memberId, "Admin");
      expect((await rotate(w, w.adminId, token.id)).status).toBe(403);
      await setRole(w.teamId, w.memberId, "Member");
      expect((await rotate(w, w.adminId, token.id)).status).toBe(200);
    });
  });

  describe("guards of on-behalf tokens", () => {
    it.each(["Admin", "Team Lead", "Owner"])("is refused after promotion to %s and works again after demotion", async (role) => {
      const w = await provision();
      const token = await mint(w, w.adminId, { user_id: w.memberId });
      await setRole(w.teamId, w.memberId, role);
      const refused = await use(token.secret, taskList(w.projectId));
      expect([refused.status, refused.body.body]).toEqual([403, { code: "role_not_allowed" }]);
      await setRole(w.teamId, w.memberId, "Member");
      expect((await use(token.secret, taskList(w.projectId))).status).toBe(200);
    });

    it("is refused once its user becomes the workspace owner of record", async () => {
      const w = await provision();
      const token = await mint(w, w.adminId, { user_id: w.memberId });
      await db.query("UPDATE teams SET user_id = $2 WHERE id = $1", [w.teamId, w.memberId]);
      expect((await use(token.secret, taskList(w.projectId))).status).toBe(403);
    });

    it("keeps its restrictions after the issuer's account is deleted", async () => {
      const w = await provision();
      const issuer = await provisionUser(w.teamId, w.projectId, "issuer", "admin");
      const token = await mint(w, issuer, { user_id: w.memberId });
      // What ON DELETE SET NULL leaves behind.
      const rule = await db.query(
        `SELECT rc.delete_rule FROM information_schema.referential_constraints rc
           JOIN information_schema.key_column_usage k ON k.constraint_name = rc.constraint_name
          WHERE k.table_name = 'mcp_service_tokens' AND k.column_name = 'issued_by'`,
      );
      expect(rule.rows).toEqual([{ delete_rule: "SET NULL" }]);
      await db.query("UPDATE mcp_service_tokens SET issued_by = NULL WHERE id = $1", [token.id]);
      await db.query("UPDATE users SET is_deleted = TRUE WHERE id = $1", [issuer]);

      expect((await use(token.secret, taskList(w.projectId))).status).toBe(200);
      expect((await use(token.secret, "/api/v1/todo-list")).status).toBe(403);
      await setRole(w.teamId, w.memberId, "Admin");
      expect((await use(token.secret, taskList(w.projectId))).status).toBe(403);
    });

    it("cannot reach the personal to-do list, unlike the user's own token", async () => {
      const w = await provision();
      const onBehalf = await mint(w, w.adminId, { user_id: w.memberId });
      const own = await mint(w, w.adminId);
      const calls = [
        ["GET", "/api/v1/todo-list"],
        ["GET", "/api/v1/todo-list/?filter=x"],
        ["POST", "/api/v1/todo-list"],
        ["PUT", `/api/v1/todo-list/status/${randomUUID()}`],
      ] as const;
      for (const [method, path] of calls) {
        const res = await requestJson(server, method, path, { headers: bearer(onBehalf.secret), body: { name: "x" } });
        expect([method, path, res.status, res.body.body]).toEqual([method, path, 403, { code: "route_not_allowed" }]);
      }
      expect((await use(own.secret, "/api/v1/todo-list")).status).toBe(200);
    });

    it("survives its issuer being demoted", async () => {
      const w = await provision();
      const token = await mint(w, w.adminId, { user_id: w.memberId });
      await setRole(w.teamId, w.adminId, "Member");
      expect((await use(token.secret, taskList(w.projectId))).status).toBe(200);
    });
  });

  const oauthToken = async (w: IWorkspace, userId: string) => {
    const accessToken = generateToken(ACCESS_TOKEN_PREFIX);
    const client = await db.query(
      `INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris)
       VALUES ($1, 'E2E client', ARRAY['https://client.example.com/cb']) RETURNING id`,
      [`e2e-${randomUUID()}`],
    );
    await db.query(
      `INSERT INTO mcp_connections (client_id, user_id, team_id, organization_id, scopes, access_token_hash,
         access_token_expires_at, refresh_token_hash, refresh_token_expires_at)
       VALUES ($1, $2, $3, $4, ARRAY['read','write'], $5, NOW() + INTERVAL '1 hour', $6, NOW() + INTERVAL '1 day')`,
      [client.rows[0].id, userId, w.teamId, w.organizationId, hashToken(accessToken), hashToken(randomUUID())],
    );
    return accessToken;
  };

  it("does not authenticate a soft-deleted account with any bearer token", async () => {
    const w = await provision();
    const service = await mint(w, w.adminId, { user_id: w.memberId });
    const oauth = await oauthToken(w, w.memberId);
    for (const token of [service.secret, oauth]) {
      expect((await use(token, taskList(w.projectId))).status).toBe(200);
    }
    await db.query("UPDATE users SET is_deleted = TRUE WHERE id = $1", [w.memberId]);
    for (const token of [service.secret, oauth]) {
      expect((await use(token, taskList(w.projectId))).status).toBe(401);
    }
  });

  describe("cloud mode", () => {
    /** A provisioned workspace on the Free plan, with a Member token, seen in cloud mode. */
    const cloudWorkspace = async () => {
      const w = await provision();
      const token = await mint(w, w.adminId, { user_id: w.memberId });
      await db.query(
        `UPDATE organizations
            SET license_type_id = (SELECT id FROM sys_license_types WHERE key = 'FREE'),
                subscription_status = 'free', trial_in_progress = FALSE
          WHERE id = $1`,
        [w.organizationId],
      );
      return { w, token };
    };

    const inCloud = async <T>(setting: string | undefined, run: () => Promise<T>): Promise<T> => {
      const mode = process.env.WORKLENZ_DEPLOYMENT_MODE;
      process.env.WORKLENZ_DEPLOYMENT_MODE = "cloud";
      if (setting !== undefined) process.env[PROVISIONING_SERVICE_TOKEN_ACCESS_ENV] = setting;
      try {
        return await run();
      } finally {
        if (mode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
        else process.env.WORKLENZ_DEPLOYMENT_MODE = mode;
        delete process.env[PROVISIONING_SERVICE_TOKEN_ACCESS_ENV];
      }
    };

    it("lets the service token of a provisioned workspace in when the setting is true", async () => {
      const { w, token } = await cloudWorkspace();
      await inCloud("true", async () => {
        expect((await use(token.secret, taskList(w.projectId))).status).toBe(200);
        expect((await quickTask(token.secret, w.projectId, "From the cloud")).status).toBe(200);
      });
    });

    it.each([undefined, "false", "1", "TRUE"])("answers plan_required when the setting is %s", async (setting) => {
      const { w, token } = await cloudWorkspace();
      const res = await inCloud(setting, () => use(token.secret, taskList(w.projectId)));
      expect([res.status, res.body.body]).toEqual([403, { code: "plan_required" }]);
    });

    it("still refuses a workspace that was not provisioned", async () => {
      const { w, token } = await cloudWorkspace();
      await db.query("DELETE FROM provisioning_workspaces WHERE team_id = $1", [w.teamId]);
      const res = await inCloud("true", () => use(token.secret, taskList(w.projectId)));
      expect([res.status, res.body.body]).toEqual([403, { code: "plan_required" }]);
    });

    it("still refuses an OAuth token", async () => {
      const { w } = await cloudWorkspace();
      const oauth = await oauthToken(w, w.memberId);
      const res = await inCloud("true", () => use(oauth, taskList(w.projectId)));
      expect([res.status, res.body.body]).toEqual([403, { code: "plan_required" }]);
    });
  });

  describe("writes that name objects of another workspace", () => {
    type Caller = "token" | "session";

    /** A workspace with one row of every kind a write can reference. */
    const seed = async (tag: string) => {
      const w = await provision();
      const one = async (text: string, params: unknown[]) => (await db.query(text, params)).rows[0];
      const teamMember = async (userId: string) =>
        (await one("SELECT id FROM team_members WHERE team_id = $1 AND user_id = $2", [w.teamId, userId])).id as string;
      const owner = await teamMember(w.ownerId);
      const member = await teamMember(w.memberId);
      const statuses = (await db.query("SELECT id FROM task_statuses WHERE project_id = $1 ORDER BY sort_order", [w.projectId])).rows;
      const priority = (await one("SELECT id FROM task_priorities WHERE value = 1", [])).id as string;
      let order = 0;
      const task = async (name: string) => (await one(
        `INSERT INTO tasks (name, priority_id, project_id, reporter_id, status_id, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [`${tag} ${name}`, priority, w.projectId, w.ownerId, statuses[0].id, ++order],
      )).id as string;
      const taskId = await task("task");
      const otherTaskId = await task("other task");
      const phase = (await one(
        "INSERT INTO project_phases (name, color_code, project_id) VALUES ($1, '#000000', $2) RETURNING id",
        [`${tag} phase`, w.projectId],
      )).id as string;
      const columnKey = `${tag}people`;
      await db.query(
        "INSERT INTO cc_custom_columns (project_id, name, key, field_type, is_custom_column) VALUES ($1, $2, $2, 'people', TRUE)",
        [w.projectId, columnKey],
      );
      const comment = (await one(
        "INSERT INTO task_comments (user_id, team_member_id, task_id) VALUES ($1, $2, $3) RETURNING id",
        [w.ownerId, owner, taskId],
      )).id as string;
      await db.query("INSERT INTO task_comment_contents (index, comment_id, text_content) VALUES (0, $1, $2)", [comment, `${tag} words`]);
      const attachment = (await one(
        `INSERT INTO task_attachments (name, type, task_id, team_id, project_id, uploaded_by)
         VALUES ($1, 'txt', $2, $3, $4, $5) RETURNING id`,
        [`${tag} file`, taskId, w.teamId, w.projectId, w.ownerId],
      )).id as string;
      const projectMember = (await one(
        "SELECT id FROM project_members WHERE project_id = $1 AND team_member_id = $2", [w.projectId, member],
      )).id as string;
      const category = (await one(
        "INSERT INTO project_categories (name, color_code, team_id, created_by) VALUES ($1, '#000000', $2, $3) RETURNING id",
        [`${tag} category`, w.teamId, w.ownerId],
      )).id as string;
      const folder = (await one(
        `INSERT INTO project_folders (name, key, color_code, created_by, team_id)
         VALUES ($1, $1, '#000000', $2, $3) RETURNING id`,
        [`${tag}folder`, w.ownerId, w.teamId],
      )).id as string;
      return {
        ...w, owner, member, priority, task: taskId, otherTask: otherTaskId, phase, columnKey, comment, attachment,
        projectMember, category, folder, status: statuses[0].id as string, otherStatus: statuses[1].id as string,
      };
    };
    type Seeded = Awaited<ReturnType<typeof seed>>;

    let a: Seeded;
    let b: Seeded;
    let token: string;
    /** A second project of workspace A, without the Member in it. */
    let secondProject: string;
    let snapshotQuery: string;

    beforeAll(async () => {
      a = await seed("aside");
      b = await seed("bsecret");
      token = (await mint(a, a.ownerId)).secret;
      const project = (await db.query("SELECT status_id, health_id FROM projects WHERE id = $1", [a.projectId])).rows[0];
      const created = await requestJson(server, "POST", "/api/v1/projects", {
        headers: session(a, a.ownerId),
        body: { name: "Second", color_code: "#154c9b", status_id: project.status_id, health_id: project.health_id, key: "SEC" },
      });
      expect(created.body.done).toBe(true);
      secondProject = (await db.query("SELECT id FROM projects WHERE team_id = $1 AND name = 'Second'", [a.teamId])).rows[0].id;

      const tables = (await db.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
      )).rows as Array<{ table_name: string }>;
      snapshotQuery = tables.map(({ table_name }) =>
        `SELECT '${table_name}' AS t, md5(string_agg(x::text, '|' ORDER BY x::text)) AS h
           FROM "${table_name}" x WHERE x::text ~ $1`).join(" UNION ALL ") + " ORDER BY t";
    });

    /** Every row of the database that mentions an id of workspace B: a refused write leaves all of them as they were. */
    const rowsOfB = async () => {
      const ids = [
        b.teamId, b.projectId, b.ownerId, b.memberId, b.owner, b.member, b.task, b.otherTask, b.status, b.phase,
        b.comment, b.attachment, b.projectMember, b.category, b.folder,
      ];
      return (await db.query(snapshotQuery, [ids.join("|")])).rows;
    };

    const send = (caller: Caller, method: string, path: string, body?: unknown) =>
      requestJson(server, method, `/api/v1${path}`, {
        headers: caller === "token" ? bearer(token) : session(a, a.ownerId),
        body,
      });

    const taskBody = (over: Record<string, unknown>) =>
      ({ name: "n", project_id: a.projectId, priority_id: a.priority, status_id: a.status, assignees: [], labels: [], ...over });

    const projectBody = async (over: Record<string, unknown>) => {
      const project = (await db.query("SELECT status_id, health_id, key FROM projects WHERE id = $1", [a.projectId])).rows[0];
      return { name: "Onboarding", color_code: "#154c9b", ...project, ...over };
    };

    interface ICase {
      name: string;
      method: string;
      /** Builds the request with the referenced ids taken from `from`: workspace B to be refused, A to be accepted. */
      request: (from: Seeded) => Promise<{ path: string; body?: unknown }> | { path: string; body?: unknown };
    }

    const comment = (from: Seeded) =>
      ({ task_id: a.task, content: "hello [0]", attachments: [], mentions: [{ team_member_id: from.member, name: "bot user" }] });

    const cases: ICase[] = [
      {
        name: "POST /project-members team_member_id", method: "POST",
        request: (from) => ({
          path: `/project-members?current_project_id=${secondProject}`,
          body: { project_id: secondProject, team_member_id: from.member, access_level: "MEMBER" },
        }),
      },
      {
        name: "POST /project-members project_id other than the authorized one", method: "POST",
        request: (from) => ({
          path: `/project-members?current_project_id=${a.projectId}`,
          body: { project_id: from.projectId, team_member_id: a.owner, access_level: "MEMBER" },
        }),
      },
      { name: "POST /tasks assignees", method: "POST", request: (from) => ({ path: "/tasks", body: taskBody({ assignees: [from.member] }) }) },
      { name: "POST /tasks parent_task_id", method: "POST", request: (from) => ({ path: "/tasks", body: taskBody({ parent_task_id: from.task }) }) },
      { name: "POST /tasks status_id", method: "POST", request: (from) => ({ path: "/tasks", body: taskBody({ status_id: from.status }) }) },
      { name: "POST /tasks phase_id", method: "POST", request: (from) => ({ path: "/tasks", body: taskBody({ phase_id: from.phase }) }) },
      ...([["assignees", (from: Seeded) => [from.member]], ["parent_task_id", (from: Seeded) => from.task],
        ["status_id", (from: Seeded) => from.status], ["phase_id", (from: Seeded) => from.phase]] as const).map(
        ([field, value]): ICase => ({
          name: `POST /tasks/quick-task ${field}`, method: "POST",
          request: (from) => ({ path: "/tasks/quick-task", body: { name: "n", project_id: a.projectId, [field]: value(from) } }),
        })),
      {
        name: "POST /task-dependencies related_task_id", method: "POST",
        request: (from) => ({
          path: "/task-dependencies",
          body: { task_id: a.task, related_task_id: from === a ? a.otherTask : from.otherTask, dependency_type: "blocked_by" },
        }),
      },
      {
        name: "PUT custom-column people value", method: "PUT",
        request: (from) => ({ path: `/tasks/${a.task}/custom-column`, body: { column_key: a.columnKey, value: [a.owner, from.member] } }),
      },
      {
        name: "PUT custom-column people value sent as a JSON string", method: "PUT",
        request: (from) => ({
          path: `/tasks/${a.task}/custom-column`,
          body: { column_key: a.columnKey, value: JSON.stringify([from.member]) },
        }),
      },
      { name: "PUT /tasks/:id assignees", method: "PUT", request: (from) => ({ path: `/tasks/${a.task}`, body: taskBody({ assignees: [from.member] }) }) },
      { name: "PUT /tasks/:id status_id", method: "PUT", request: (from) => ({ path: `/tasks/${a.task}`, body: taskBody({ status_id: from.status }) }) },
      {
        name: "PUT /tasks/:id/group phase", method: "PUT",
        request: (from) => ({ path: `/tasks/${a.task}/group`, body: { group_type: "phase", group_value: from.phase, project_id: a.projectId } }),
      },
      {
        name: "PUT /tasks/bulk/assign-me project_id", method: "PUT",
        request: (from) => ({ path: "/tasks/bulk/assign-me", body: { tasks: [a.task], project_id: from.projectId } }),
      },
      {
        name: "PUT /tasks/bulk/priority ?project=", method: "PUT",
        request: (from) => ({ path: `/tasks/bulk/priority?project=${from.projectId}`, body: { tasks: [a.task], priority_id: a.priority } }),
      },
      { name: "POST /task-comments mentions", method: "POST", request: (from) => ({ path: "/task-comments", body: comment(from) }) },
      { name: "PUT /task-comments/:id mentions", method: "PUT", request: (from) => ({ path: `/task-comments/${a.comment}`, body: comment(from) }) },
      {
        name: "PUT /task-comments/:id mentions with the task of the mentioned member", method: "PUT",
        request: (from) => ({ path: `/task-comments/${a.comment}`, body: { ...comment(from), task_id: from.task } }),
      },
      {
        name: "PUT /projects/:id project_manager", method: "PUT",
        request: async (from) => ({
          path: `/projects/${a.projectId}?current_project_id=${a.projectId}`,
          body: await projectBody({ project_manager: { id: from.member } }),
        }),
      },
      ...(["category_id", "folder_id"] as const).map((field): ICase => ({
        name: `PUT /projects/:id ${field}`, method: "PUT",
        request: async (from) => ({
          path: `/projects/${a.projectId}?current_project_id=${a.projectId}`,
          body: await projectBody({ [field]: field === "category_id" ? from.category : from.folder }),
        }),
      })),
    ];

    it.each(cases)("refuses $name from workspace B and accepts it from workspace A", async ({ method, request }) => {
      const foreign = await request(b);
      const before = await rowsOfB();
      for (const caller of ["token", "session"] as const) {
        const refused = await send(caller, method, foreign.path, foreign.body);
        expect([caller, refused.status, refused.body.done]).toEqual([caller, 400, false]);
        expect(refused.raw).not.toContain("bsecret");
      }
      expect(await rowsOfB()).toEqual(before);

      const own = await request(a);
      const accepted = await send("token", method, own.path, own.body);
      expect([accepted.status, accepted.body.done]).toEqual([200, true]);
    });

    const logEntry = (taskId: string) => ({ id: taskId, seconds_spent: 60, formatted_start: new Date().toISOString() });
    const logCount = async (taskId: string) =>
      (await db.query("SELECT count(*)::int AS n FROM task_work_log WHERE task_id = $1", [taskId])).rows[0].n as number;

    it("logs time only on tasks of the caller's workspace, whichever field names them", async () => {
      // A validator that reads a task of B would answer with this date instead of the refusal.
      await db.query("UPDATE projects SET start_date = NOW() + INTERVAL '1 year' WHERE id = $1", [b.projectId]);
      const before = await rowsOfB();
      const ownLogs = await logCount(a.task);
      for (const caller of ["token", "session"] as const) {
        for (const body of [
          { id: b.task, seconds_spent: 60, formatted_start: new Date().toISOString() },
          { id: a.task, entries: [logEntry(b.task)] },
          { id: a.task, entries: [logEntry(a.task), logEntry(b.task)] },
          { id: a.task, entries: [logEntry(randomUUID())] },
        ]) {
          const refused = await send(caller, "POST", "/task-time-log", body);
          expect([caller, refused.status, refused.body.done]).toEqual([caller, 403, false]);
        }
        const empty = await send(caller, "POST", "/task-time-log", { id: a.task, entries: [null] });
        expect([caller, empty.status]).toEqual([caller, 400]);
      }
      expect(await rowsOfB()).toEqual(before);
      // A refused request writes none of its entries.
      expect(await logCount(a.task)).toBe(ownLogs);

      // Creating a log does not move it, so `new_task_id` is not looked at.
      const ignored = await send("token", "POST", "/task-time-log", { ...logEntry(a.task), new_task_id: b.task });
      expect([ignored.status, ignored.body.done]).toEqual([200, true]);

      const otherLogs = await logCount(a.otherTask);
      const accepted = await send("token", "POST", "/task-time-log",
        { id: a.task, entries: [logEntry(a.task), logEntry(a.otherTask)] });
      expect([accepted.status, accepted.body.done]).toEqual([200, true]);
      expect(await logCount(a.otherTask)).toBe(otherLogs + 1);
      await db.query("UPDATE projects SET start_date = NULL WHERE id = $1", [b.projectId]);
    });

    it("asks for the same access to every time log entry as to the task of the request", async () => {
      const assigned = await send("token", "PUT", `/tasks/${a.task}`, taskBody({ assignees: [a.member] }));
      expect(assigned.body.done).toBe(true);
      await db.query("DELETE FROM tasks_assignees WHERE task_id = $1", [a.otherTask]);
      const memberToken = (await mint(a, a.ownerId, { user_id: a.memberId })).secret;
      const log = () => requestJson(server, "POST", "/api/v1/task-time-log", {
        headers: bearer(memberToken),
        body: { id: a.task, entries: [logEntry(a.otherTask)] },
      });

      await db.query("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1", [a.projectId]);
      expect((await log()).status).toBe(403);
      await db.query("UPDATE projects SET restrict_tasks_to_assignee = FALSE WHERE id = $1", [a.projectId]);
      expect((await log()).body.done).toBe(true);
    });

    it("refuses assignees of a quick task that are not a list", async () => {
      const before = await rowsOfB();
      for (const caller of ["token", "session"] as const) {
        // The database function would parse such a string back into a list.
        const refused = await send(caller, "POST", "/tasks/quick-task",
          { name: "n", project_id: a.projectId, assignees: JSON.stringify([b.member]) });
        expect([caller, refused.status, refused.body.done]).toEqual([caller, 400, false]);
      }
      expect(await rowsOfB()).toEqual(before);
    });

    it("updates a project only with the permission for that project", async () => {
      const before = await rowsOfB();
      for (const caller of ["token", "session"] as const) {
        const refused = await send(caller, "PUT", `/projects/${b.projectId}?current_project_id=${a.projectId}`,
          await projectBody({ name: "renamed" }));
        expect([caller, refused.status, refused.body.done]).toEqual([caller, 403, false]);
      }
      expect(await rowsOfB()).toEqual(before);
    });

    it("confirms an uploaded file only through its own task", async () => {
      const fileId = (await db.query("SELECT id FROM task_attachments WHERE task_id = $1 LIMIT 1", [a.task])).rows[0].id;
      for (const caller of ["token", "session"] as const) {
        const refused = await send(caller, "POST", "/attachments/tasks/confirm", { file_id: fileId, task_id: a.otherTask });
        expect([caller, refused.status, refused.body.done]).toEqual([caller, 404, false]);
      }
      expect((await db.query("SELECT 1 FROM task_attachments WHERE id = $1", [fileId])).rows).toHaveLength(1);
    });

    // Only the refusal: `updateTaskGroup` fails for a status of the own project too, with or without this check.
    it("refuses a status of workspace B in the group of a task", async () => {
      const before = await rowsOfB();
      for (const caller of ["token", "session"] as const) {
        const refused = await send(caller, "PUT", `/tasks/${a.task}/group`,
          { group_type: "status", group_value: b.status, project_id: a.projectId });
        expect([refused.status, refused.body.done]).toEqual([400, false]);
      }
      expect(await rowsOfB()).toEqual(before);
    });

    it("removes a project member only through the project of the membership", async () => {
      const remove = (caller: Caller, id: string) =>
        send(caller, "DELETE", `/project-members/${id}?current_project_id=${a.projectId}`);
      for (const caller of ["token", "session"] as const) {
        const refused = await remove(caller, b.projectMember);
        expect([refused.status, refused.body.done]).toEqual([400, false]);
      }
      expect((await db.query("SELECT 1 FROM project_members WHERE id = $1", [b.projectMember])).rows).toHaveLength(1);

      const removed = await remove("token", a.projectMember);
      expect([removed.status, removed.body.done]).toEqual([200, true]);
      expect((await db.query("SELECT 1 FROM project_members WHERE id = $1", [a.projectMember])).rows).toHaveLength(0);
    });

    it("answers a reaction with the comments of the reacted comment only", async () => {
      for (const caller of ["token", "session"] as const) {
        const res = await send(caller, "PUT", `/task-comments/reaction/${a.comment}?reaction_type=like&task_id=${b.task}`);
        expect([res.status, res.body.done]).toEqual([200, true]);
        expect(res.raw).not.toContain("bsecret");
        expect(res.raw).toContain(a.comment);
      }
    });

    it("takes the project of a new file from its task and ignores ids of stored files and schedules", async () => {
      const before = await rowsOfB();
      const file = { file: "data:text/plain;base64,aGk=", file_name: "note.txt", project_id: b.projectId, size: 2 };
      const projectsOf = async (table: string, taskId: string) =>
        (await db.query(`SELECT DISTINCT project_id FROM ${table} WHERE task_id = $1`, [taskId])).rows.map((row) => row.project_id);

      const uploaded = await send("token", "POST", "/attachments/tasks", { ...file, task_id: a.otherTask });
      expect(uploaded.body.done).toBe(true);
      expect(await projectsOf("task_attachments", a.otherTask)).toEqual([a.projectId]);

      for (const path of ["/task-comments", "/task-comments/attachment"]) {
        const commented = await send("token", "POST", path,
          { task_id: a.otherTask, content: "file", attachments: [{ ...file }] });
        expect(commented.body.done).toBe(true);
      }
      expect(await projectsOf("task_comment_attachments", a.otherTask)).toEqual([a.projectId]);

      const created = await send("token", "POST", "/tasks",
        taskBody({ name: "with file", attachments: [b.attachment], attachments_raw: [{ ...file }] }));
      expect(created.body.done).toBe(true);
      const newTask = (await db.query("SELECT id FROM tasks WHERE project_id = $1 AND name = 'with file'", [a.projectId])).rows[0].id;
      expect(await projectsOf("task_attachments", newTask)).toEqual([a.projectId]);

      // With no new file to store, nothing else replaces the ids of the request.
      const linked = await send("token", "POST", "/tasks", taskBody({ name: "with id", attachments: [b.attachment] }));
      expect(linked.body.done).toBe(true);

      const quick = await send("token", "POST", "/tasks/quick-task",
        { name: "scheduled", project_id: a.projectId, schedule_id: b.task });
      expect(quick.body.done).toBe(true);
      expect((await db.query("SELECT schedule_id FROM tasks WHERE project_id = $1 AND name = 'scheduled'", [a.projectId])).rows)
        .toEqual([{ schedule_id: null }]);

      const updated = await send("token", "PUT", `/tasks/${a.otherTask}`, taskBody({ project_id: b.projectId, assignees: [a.owner] }));
      expect(updated.body.done).toBe(true);
      const rooms: string[] = [];
      const socket = jest.spyOn(IO, "getInstance")
        .mockReturnValue({ to: (room: string) => (rooms.push(room), { emit: () => true }) } as never);
      const grouped = await send("token", "PUT", `/tasks/${a.otherTask}/group`,
        { group_type: "phase", group_value: a.phase, project_id: b.projectId });
      socket.mockRestore();
      expect(grouped.body.done).toBe(true);
      expect(rooms).toEqual([a.projectId]);

      expect(await rowsOfB()).toEqual(before);
    });

    it("keeps a saved people value of a removed member editable", async () => {
      const res = await send("token", "PUT", `/tasks/${a.task}/custom-column`,
        { column_key: a.columnKey, value: [randomUUID(), a.owner] });
      expect([res.status, res.body.done]).toEqual([200, true]);
    });
  });

  describe("audit log", () => {
    const events = async (w: IWorkspace, expected: number) => {
      // The write is fire-and-forget.
      for (let attempt = 0; ; attempt++) {
        const rows = (await db.query(
          `SELECT event_type, actor_user_id, description FROM audit_events
            WHERE team_id = $1 AND event_type LIKE 'api_token_%' ORDER BY created_at`,
          [w.teamId],
        )).rows;
        if (rows.length >= expected || attempt >= 100) return rows;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };

    it("records issue, rotate and revoke of another user's token only, without the secret", async () => {
      const w = await provision();
      const own = await mint(w, w.adminId);
      expect((await rotate(w, w.adminId, own.id)).status).toBe(200);
      expect((await revoke(w, w.adminId, own.id)).status).toBe(200);

      const token = await mint(w, w.adminId, { user_id: w.memberId, name: "Agent key" });
      const rotated = await rotate(w, w.ownerId, token.id);
      expect((await revoke(w, w.adminId, token.id)).status).toBe(200);

      const rows = await events(w, 3);
      expect(rows.map((row) => [row.event_type, row.actor_user_id, row.description])).toEqual([
        ["api_token_issued", w.adminId, 'Service token "Agent key" of bot user issued'],
        ["api_token_rotated", w.ownerId, 'Service token "Agent key" of bot user rotated'],
        ["api_token_revoked", w.adminId, 'Service token "Agent key" of bot user revoked'],
      ]);
      expect(JSON.stringify(rows)).not.toContain(token.secret);
      expect(JSON.stringify(rows)).not.toContain(rotated.body.body.token);
    });
  });
});
