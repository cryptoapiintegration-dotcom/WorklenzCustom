jest.mock("../config/db", () => {
  // Real connection pool: the transaction, the unique constraints and the SQL functions are the subject here.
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
import { hashToken } from "../mcp/tokens";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const KEY = "provisioning-users-test-key-5e7a3c9b1d2f";
const BASE = "/api/v1/admin/provisioning";
const auth = { authorization: `Bearer ${KEY}` };

const integration = process.env.TEST_PROVISIONING_DATABASE_URL ? describe : describe.skip;

const count = async (sql: string, params: unknown[] = []): Promise<number> =>
  (await db.query(`SELECT COUNT(*)::INT AS count FROM (${sql}) q`, params)).rows[0].count;

interface IWorkspace {
  suffix: string;
  workspaceKey: string;
  teamId: string;
  organizationId: string;
  projectId: string;
  ownerUserId: string;
  ownerEmail: string;
}

integration("provisioning users and tokens", () => {
  let server: http.Server;
  const original = { key: process.env[PROVISIONING_API_KEY_ENV], encryption: process.env.ENCRYPTION_KEY };

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
    process.env.ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const app = express();
    app.use(express.json());
    app.use(BASE, createProvisioningRouter(createProvisioningRateLimiter(10_000)));
    server = await listen(app);
  });

  afterAll(async () => {
    await closeServer(server);
    await db.pool.end();
    for (const [name, value] of [[PROVISIONING_API_KEY_ENV, original.key], ["ENCRYPTION_KEY", original.encryption]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const post = (path: string, body: unknown) => requestJson(server, "POST", `${BASE}${path}`, { headers: auth, body });

  const workspace = async (): Promise<IWorkspace> => {
    const suffix = randomUUID();
    const res = await post("/workspaces", {
      idempotency_key: `ws-${suffix}`,
      name: `Users ${suffix.slice(0, 8)}`,
      owner: { email: `owner.${suffix}@example.com`, name: "Olga Owner" },
      project: { name: "Onboarding" },
    });
    expect(res.status).toBe(201);
    return {
      suffix,
      workspaceKey: `ws-${suffix}`,
      teamId: res.body.body.workspace.team_id,
      organizationId: res.body.body.workspace.organization_id,
      projectId: res.body.body.project.id,
      ownerUserId: res.body.body.owner_user_id,
      ownerEmail: `owner.${suffix}@example.com`,
    };
  };

  const userBody = (ws: IWorkspace, overrides: Record<string, unknown> = {}) => {
    const id = randomUUID();
    return {
      workspace: { team_id: ws.teamId },
      idempotency_key: `user-${id}`,
      email: `User.${id}@Example.com`,
      name: "Ada Admin",
      role: "admin",
      ...overrides,
    };
  };

  describe("POST /users", () => {
    it("creates the user and team member without a password, invitation or e-mail, and adds the projects", async () => {
      const ws = await workspace();
      const body = userBody(ws, { avatar_url: "https://cdn.example.com/ada.png", is_bot: true, project_ids: [ws.projectId] });

      const res = await post("/users", body);

      expect(res.status).toBe(201);
      const result = res.body.body;
      expect(result.created).toBe(true);
      expect(result.workspace).toEqual({ organization_id: ws.organizationId, team_id: ws.teamId });
      expect(result.user).toEqual({
        id: expect.any(String), email: (body.email as string).toLowerCase(), name: "Ada Admin",
        avatar_url: "https://cdn.example.com/ada.png", is_bot: true,
      });
      expect(result.team_member).toEqual({ id: expect.any(String), role: "admin", active: true, is_guest: false });
      expect(result.project_ids).toEqual([ws.projectId]);

      const user = (await db.query(
        "SELECT email, password, avatar_url, active_team, setup_completed, timezone_id FROM users WHERE id = $1", [result.user.id])).rows[0];
      expect(user).toMatchObject({
        email: (body.email as string).toLowerCase(), password: null, avatar_url: "https://cdn.example.com/ada.png",
        active_team: ws.teamId, setup_completed: true,
      });
      expect((await db.query("SELECT name FROM timezones WHERE id = $1", [user.timezone_id])).rows[0].name).toBe("UTC");
      const member = (await db.query(
        `SELECT r.name, r.admin_role, r.owner, tm.active, tm.is_guest FROM team_members tm JOIN roles r ON r.id = tm.role_id
         WHERE tm.team_id = $1 AND tm.user_id = $2`, [ws.teamId, result.user.id])).rows;
      expect(member).toEqual([{ name: "Admin", admin_role: true, owner: false, active: true, is_guest: false }]);
      expect(await count("SELECT 1 FROM email_invitations WHERE team_id = $1", [ws.teamId])).toBe(0);
      expect(await count(
        `SELECT 1 FROM project_members pm JOIN team_members tm ON tm.id = pm.team_member_id
         WHERE pm.project_id = $1 AND tm.user_id = $2`, [ws.projectId, result.user.id])).toBe(1);
    });

    it.each([
      ["member", "member", false, false],
      ["admin", "admin", true, false],
    ])("maps role %s to the team role created by register_user", async (_label, role, admin, owner) => {
      const ws = await workspace();
      const res = await post("/users", userBody(ws, { role }));

      expect(res.status).toBe(201);
      expect(res.body.body.team_member.role).toBe(role);
      const row = (await db.query(
        "SELECT r.admin_role, r.owner FROM team_members tm JOIN roles r ON r.id = tm.role_id WHERE tm.id = $1",
        [res.body.body.team_member.id])).rows[0];
      expect(row).toEqual({ admin_role: admin, owner });
    });

    it("defaults the role to member and accepts any letter case", async () => {
      const ws = await workspace();
      const { role: _role, ...withoutRole } = userBody(ws);

      expect((await post("/users", withoutRole)).body.body.team_member.role).toBe("member");
      expect((await post("/users", userBody(ws, { role: "ADMIN" }))).body.body.team_member.role).toBe("admin");
    });

    it("selects the workspace by the idempotency key of the workspace call", async () => {
      const ws = await workspace();
      const res = await post("/users", userBody(ws, { workspace: { idempotency_key: ws.workspaceKey } }));

      expect(res.status).toBe(201);
      expect(res.body.body.workspace.team_id).toBe(ws.teamId);
    });

    it("refuses a second owner unless allow_additional_owner is set", async () => {
      const ws = await workspace();
      const refused = await post("/users", userBody(ws, { role: "owner" }));
      const allowed = await post("/users", userBody(ws, { role: "owner", allow_additional_owner: true }));

      expect(refused.status).toBe(409);
      expect(refused.body.message).toMatch(/already has an owner/);
      expect(allowed.status).toBe(201);
      expect(allowed.body.body.team_member.role).toBe("owner");
      // The team owner of record (teams.user_id) does not change.
      expect((await db.query("SELECT user_id FROM teams WHERE id = $1", [ws.teamId])).rows[0].user_id).toBe(ws.ownerUserId);
    });

    describe("idempotency", () => {
      it("replays the same request with the same ids and creates nothing", async () => {
        const ws = await workspace();
        const body = userBody(ws, { project_ids: [ws.projectId], is_bot: true });
        const first = await post("/users", body);
        const members = await count("SELECT 1 FROM team_members WHERE team_id = $1", [ws.teamId]);

        const replay = await post("/users", { ...body, email: (body.email as string).toUpperCase() });

        expect(first.status).toBe(201);
        expect(replay.status).toBe(200);
        expect(replay.body.body.created).toBe(false);
        expect({ ...replay.body.body, created: true }).toEqual(first.body.body);
        expect(await count("SELECT 1 FROM team_members WHERE team_id = $1", [ws.teamId])).toBe(members);
        expect(await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [(body.email as string).toLowerCase()])).toBe(1);
        expect(await count("SELECT 1 FROM provisioning_users WHERE team_id = $1", [ws.teamId])).toBe(1);
      });

      it("returns the existing member for the same e-mail under a new key, without duplicates", async () => {
        const ws = await workspace();
        const body = userBody(ws);
        const first = await post("/users", body);

        const second = await post("/users", { ...body, idempotency_key: `another-${randomUUID()}`, name: "Other name", role: "member" });

        expect(second.status).toBe(200);
        expect(second.body.body.created).toBe(false);
        expect(second.body.body.user.id).toBe(first.body.body.user.id);
        expect(second.body.body.team_member.id).toBe(first.body.body.team_member.id);
        // The existing member is returned as it is: role and name are not modified.
        expect(second.body.body.team_member.role).toBe("admin");
        expect(second.body.body.user.name).toBe("Ada Admin");
        expect(await count("SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2", [ws.teamId, first.body.body.user.id])).toBe(1);
      });

      it("rejects the same key with a different payload (409) and creates nothing", async () => {
        const ws = await workspace();
        const body = userBody(ws);
        await post("/users", body);
        const members = await count("SELECT 1 FROM team_members WHERE team_id = $1", [ws.teamId]);

        const responses = [
          await post("/users", { ...body, name: "Someone Else" }),
          await post("/users", { ...body, role: "member" }),
          await post("/users", { ...body, email: `different.${randomUUID()}@example.com` }),
        ];

        expect(responses.map((r) => r.status)).toEqual([409, 409, 409]);
        expect(await count("SELECT 1 FROM team_members WHERE team_id = $1", [ws.teamId])).toBe(members);
      });

      it("scopes keys by workspace: the same key in another workspace is a different request", async () => {
        const a = await workspace();
        const b = await workspace();
        const key = `shared-${randomUUID()}`;

        const first = await post("/users", userBody(a, { idempotency_key: key }));
        const second = await post("/users", userBody(b, { idempotency_key: key }));

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        expect(second.body.body.user.id).not.toBe(first.body.body.user.id);
      });

      it("creates exactly one user for parallel identical requests", async () => {
        const ws = await workspace();
        const body = userBody(ws, { project_ids: [ws.projectId] });

        const responses = await Promise.all(Array.from({ length: 8 }, () => post("/users", body)));

        expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
        expect(responses.filter((r) => r.status === 200)).toHaveLength(7);
        expect(new Set(responses.map((r) => r.body.body.user.id)).size).toBe(1);
        expect(await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [(body.email as string).toLowerCase()])).toBe(1);
        expect(await count("SELECT 1 FROM project_members WHERE project_id = $1", [ws.projectId])).toBe(2);
      });

      it("creates exactly one user for parallel requests with one e-mail and different keys", async () => {
        const ws = await workspace();
        const email = `shared.${randomUUID()}@example.com`;

        const responses = await Promise.all(
          Array.from({ length: 6 }, () => post("/users", userBody(ws, { email, idempotency_key: `key-${randomUUID()}` }))),
        );

        expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
        expect(responses.filter((r) => r.status === 200)).toHaveLength(5);
        expect(await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [email])).toBe(1);
        expect(await count("SELECT 1 FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE u.email = $1", [email])).toBe(1);
      });

      it("rolls back everything when a project is invalid, so the key can be retried", async () => {
        const ws = await workspace();
        const body = userBody(ws, { project_ids: [randomUUID()] });
        const failed = await post("/users", body);
        const retried = await post("/users", { ...body, project_ids: [ws.projectId] });

        expect(failed.status).toBe(400);
        expect(retried.status).toBe(201);
      });
    });

    describe("tenant isolation", () => {
      it("answers 409 for an e-mail that belongs to a user of another organization, and attaches nothing", async () => {
        const a = await workspace();
        const b = await workspace();
        const members = await count("SELECT 1 FROM team_members WHERE team_id = $1", [a.teamId]);
        const rows = await count("SELECT 1 FROM provisioning_users WHERE team_id = $1", [a.teamId]);

        // The owner of workspace B, in any letter case.
        const res = await post("/users", userBody(a, { email: b.ownerEmail.toUpperCase() }));

        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/another organization/);
        expect(await count("SELECT 1 FROM team_members WHERE team_id = $1", [a.teamId])).toBe(members);
        expect(await count("SELECT 1 FROM team_members WHERE user_id = $1", [b.ownerUserId])).toBe(1);
        expect(await count("SELECT 1 FROM provisioning_users WHERE team_id = $1", [a.teamId])).toBe(rows);
      });

      it("answers 409 for an e-mail that belongs to a user with no organization at all", async () => {
        const ws = await workspace();
        const email = `orphan.${randomUUID()}@example.com`;
        await db.query(
          "INSERT INTO users (name, email, timezone_id) VALUES ('Orphan', $1, (SELECT id FROM timezones WHERE name = 'UTC'))", [email]);

        const res = await post("/users", userBody(ws, { email }));

        expect(res.status).toBe(409);
      });

      it("answers 409 for a deactivated member of the workspace", async () => {
        const ws = await workspace();
        const body = userBody(ws);
        const first = await post("/users", body);
        await db.query("UPDATE team_members SET active = FALSE WHERE id = $1", [first.body.body.team_member.id]);

        const res = await post("/users", { ...body, idempotency_key: `retry-${randomUUID()}` });

        expect(res.status).toBe(409);
      });

      it("answers 409 for a soft-deleted account, both as an existing member and as an organization user outside the team", async () => {
        const ws = await workspace();
        const body = userBody(ws);
        const first = await post("/users", body);
        expect(first.status).toBe(201);
        await db.query("UPDATE users SET is_deleted = TRUE WHERE LOWER(email) = $1", [body.email.toLowerCase()]);
        const members = await count("SELECT 1 FROM team_members WHERE team_id = $1", [ws.teamId]);

        const asMember = await post("/users", { ...body, idempotency_key: `retry-${randomUUID()}` });

        expect(asMember.status).toBe(409);
        expect(asMember.body.message).toMatch(/deleted account/);

        // The owner of the organization, deleted, must not be re-attached to a second team either.
        const second = (await db.query(
          "INSERT INTO teams (name, user_id, organization_id) VALUES ($1, $2, $3) RETURNING id",
          [`Second ${ws.suffix.slice(0, 8)}`, ws.ownerUserId, ws.organizationId])).rows[0].id as string;
        await db.query("INSERT INTO roles (name, team_id, default_role) VALUES ('Member', $1, TRUE)", [second]);
        await db.query("UPDATE users SET is_deleted = TRUE WHERE id = $1", [ws.ownerUserId]);
        const asOutsider = await post("/users", userBody({ ...ws, teamId: second }, { email: ws.ownerEmail }));

        expect(asOutsider.status).toBe(409);
        expect(await count("SELECT 1 FROM team_members WHERE team_id = $1", [ws.teamId])).toBe(members);
        expect(await count("SELECT 1 FROM team_members WHERE team_id = $1", [second])).toBe(0);
      });

      it("adds a user of the same organization to another team of that organization", async () => {
        const ws = await workspace();
        const second = (await db.query(
          "INSERT INTO teams (name, user_id, organization_id) VALUES ($1, $2, $3) RETURNING id",
          [`Second ${ws.suffix.slice(0, 8)}`, ws.ownerUserId, ws.organizationId])).rows[0].id as string;
        await db.query("INSERT INTO roles (name, team_id, default_role) VALUES ('Member', $1, TRUE)", [second]);
        await db.query("INSERT INTO roles (name, team_id, admin_role) VALUES ('Admin', $1, TRUE)", [second]);
        await db.query("INSERT INTO roles (name, team_id, owner) VALUES ('Owner', $1, TRUE)", [second]);
        const first = await post("/users", userBody(ws));

        const res = await post("/users", userBody(ws, {
          workspace: { team_id: second }, email: first.body.body.user.email, role: "member",
        }));

        expect(res.status).toBe(201);
        expect(res.body.body.user.id).toBe(first.body.body.user.id);
        expect(res.body.body.workspace.team_id).toBe(second);
        expect(res.body.body.team_member.id).not.toBe(first.body.body.team_member.id);
        expect(await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [first.body.body.user.email])).toBe(1);
        // The user's own workspace and active team stay as they were.
        expect((await db.query("SELECT active_team FROM users WHERE id = $1", [first.body.body.user.id])).rows[0].active_team).toBe(ws.teamId);
      });

      it("rejects project_ids of another workspace (400) and adds nothing", async () => {
        const a = await workspace();
        const b = await workspace();
        const body = userBody(a, { project_ids: [a.projectId, b.projectId] });

        const res = await post("/users", body);

        expect(res.status).toBe(400);
        expect(await count("SELECT 1 FROM users WHERE LOWER(email) = $1", [(body.email as string).toLowerCase()])).toBe(0);
        expect(await count("SELECT 1 FROM project_members WHERE project_id = $1", [b.projectId])).toBe(1);
      });

      it("answers 404 for an unknown workspace", async () => {
        const ws = await workspace();
        const byTeam = await post("/users", userBody(ws, { workspace: { team_id: randomUUID() } }));
        const byKey = await post("/users", userBody(ws, { workspace: { idempotency_key: `missing-${randomUUID()}` } }));

        expect(byTeam.status).toBe(404);
        expect(byKey.status).toBe(404);
      });
    });

    describe("validation", () => {
      it.each([
        ["a missing idempotency_key", (b: any) => ({ ...b, idempotency_key: undefined })],
        ["a short idempotency_key", (b: any) => ({ ...b, idempotency_key: "short" })],
        ["a missing email", (b: any) => ({ ...b, email: undefined })],
        ["an invalid email", (b: any) => ({ ...b, email: "not-an-email" })],
        ["a missing name", (b: any) => ({ ...b, name: undefined })],
        ["a name that is too long", (b: any) => ({ ...b, name: "x".repeat(56) })],
        ["an unknown role", (b: any) => ({ ...b, role: "superuser" })],
        ["a non-string role", (b: any) => ({ ...b, role: 1 })],
        ["a javascript: avatar URL", (b: any) => ({ ...b, avatar_url: "javascript:alert(1)" })],
        ["a relative avatar URL", (b: any) => ({ ...b, avatar_url: "/avatar.png" })],
        ["a non-boolean is_bot", (b: any) => ({ ...b, is_bot: "yes" })],
        ["a missing workspace", (b: any) => ({ ...b, workspace: undefined })],
        ["an empty workspace selector", (b: any) => ({ ...b, workspace: {} })],
        ["two workspace selectors", (b: any) => ({ ...b, workspace: { team_id: randomUUID(), idempotency_key: "workspace-key-1" } })],
        ["a malformed workspace team_id", (b: any) => ({ ...b, workspace: { team_id: "nope" } })],
        ["a malformed project id", (b: any) => ({ ...b, project_ids: ["nope"] })],
        ["project_ids that is not a list", (b: any) => ({ ...b, project_ids: randomUUID() })],
      ])("answers 400 for %s", async (_label, mutate) => {
        const ws = await workspace();
        const body = mutate(userBody(ws));
        const res = await post("/users", body);

        expect(res.status).toBe(400);
        expect(res.body.done).toBe(false);
        expect(typeof res.body.message).toBe("string");
        expect(await count("SELECT 1 FROM provisioning_users WHERE team_id = $1", [ws.teamId])).toBe(0);
      });

      it("answers 400 for a body that is not an object", async () => {
        expect((await post("/users", [1, 2])).status).toBe(400);
        expect((await requestJson(server, "POST", `${BASE}/users`, { headers: auth })).status).toBe(400);
      });
    });
  });

  describe("POST /tokens", () => {
    const member = async (ws: IWorkspace, overrides: Record<string, unknown> = {}) =>
      (await post("/users", userBody(ws, overrides))).body.body.user.id as string;

    const tokenBody = (ws: IWorkspace, userId: string, overrides: Record<string, unknown> = {}) => ({
      team_id: ws.teamId, user_id: userId, name: "Automation PAT", idempotency_key: `token-${randomUUID()}`, ...overrides,
    });

    it("mints a non-expiring read/write token, returns the plaintext once and stores only its hash", async () => {
      const ws = await workspace();
      const userId = await member(ws);

      const res = await post("/tokens", tokenBody(ws, userId));

      expect(res.status).toBe(201);
      const result = res.body.body;
      expect(result.created).toBe(true);
      expect(result.plaintext_token).toMatch(/^wlz_st_[A-Za-z0-9_-]{43}$/);
      expect(result.token).toMatchObject({
        team_id: ws.teamId, organization_id: ws.organizationId, user_id: userId, name: "Automation PAT",
        scopes: ["read", "write"], expires_at: null, revoked_at: null, token_prefix: result.plaintext_token.slice(0, 14),
      });
      expect(JSON.stringify(result.token)).not.toContain(result.plaintext_token);

      const row = (await db.query("SELECT * FROM mcp_service_tokens WHERE id = $1", [result.token.id])).rows[0];
      expect(row.token_hash).toBe(hashToken(result.plaintext_token));
      expect(JSON.stringify(row)).not.toContain(result.plaintext_token);
      expect(row.expires_at).toBeNull();
      expect(row.scopes).toEqual(["read", "write"]);
    });

    it("replays with the same metadata, no plaintext, and no new token", async () => {
      const ws = await workspace();
      const userId = await member(ws);
      const body = tokenBody(ws, userId);
      const first = await post("/tokens", body);

      const replay = await post("/tokens", body);

      expect(replay.status).toBe(200);
      expect(replay.body.body.created).toBe(false);
      expect(replay.body.body.plaintext_token).toBeUndefined();
      expect(replay.body.body.token).toEqual(first.body.body.token);
      expect(replay.raw).not.toContain(first.body.body.plaintext_token);
      expect(await count("SELECT 1 FROM mcp_service_tokens WHERE team_id = $1", [ws.teamId])).toBe(1);
      expect(await count("SELECT 1 FROM provisioning_tokens WHERE team_id = $1", [ws.teamId])).toBe(1);
    });

    it("rejects the same key with a different payload (409) and mints nothing", async () => {
      const ws = await workspace();
      const userId = await member(ws);
      const other = await member(ws);
      const body = tokenBody(ws, userId);
      await post("/tokens", body);

      const renamed = await post("/tokens", { ...body, name: "Renamed" });
      const otherUser = await post("/tokens", { ...body, user_id: other });

      expect(renamed.status).toBe(409);
      expect(otherUser.status).toBe(409);
      expect(await count("SELECT 1 FROM mcp_service_tokens WHERE team_id = $1", [ws.teamId])).toBe(1);
    });

    it("mints exactly one token for parallel identical requests", async () => {
      const ws = await workspace();
      const userId = await member(ws);
      const body = tokenBody(ws, userId);

      const responses = await Promise.all(Array.from({ length: 8 }, () => post("/tokens", body)));

      expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
      expect(responses.filter((r) => r.status === 200)).toHaveLength(7);
      expect(responses.filter((r) => r.body.body.plaintext_token)).toHaveLength(1);
      expect(await count("SELECT 1 FROM mcp_service_tokens WHERE team_id = $1", [ws.teamId])).toBe(1);
    });

    it("allows several tokens for one user under different keys", async () => {
      const ws = await workspace();
      const userId = await member(ws);

      const first = await post("/tokens", tokenBody(ws, userId));
      const second = await post("/tokens", tokenBody(ws, userId));

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.body.body.token.id).not.toBe(first.body.body.token.id);
    });

    it("rolls back the idempotency row when the user is not eligible, so the key can be retried", async () => {
      const ws = await workspace();
      const stranger = (await workspace()).ownerUserId;
      const body = tokenBody(ws, stranger);
      const failed = await post("/tokens", body);
      const retried = await post("/tokens", { ...body, user_id: await member(ws) });

      expect(failed.status).toBe(400);
      expect(retried.status).toBe(201);
    });

    describe("tenant isolation", () => {
      it("answers 400 for a user that is not a member of team_id, even if the user exists in another workspace", async () => {
        const a = await workspace();
        const b = await workspace();

        const res = await post("/tokens", tokenBody(a, b.ownerUserId));

        expect(res.status).toBe(400);
        expect(await count("SELECT 1 FROM mcp_service_tokens WHERE user_id = $1", [b.ownerUserId])).toBe(0);
        expect(await count("SELECT 1 FROM provisioning_tokens WHERE team_id = $1", [a.teamId])).toBe(0);
      });

      it("answers 400 for a random user id and 404 for an unknown team", async () => {
        const ws = await workspace();

        expect((await post("/tokens", tokenBody(ws, randomUUID()))).status).toBe(400);
        expect((await post("/tokens", { ...tokenBody(ws, ws.ownerUserId), team_id: randomUUID() })).status).toBe(404);
      });

      it("answers 400 for a deactivated member and for a guest", async () => {
        const ws = await workspace();
        const inactive = await member(ws);
        const guest = await member(ws);
        await db.query("UPDATE team_members SET active = FALSE WHERE team_id = $1 AND user_id = $2", [ws.teamId, inactive]);
        await db.query("UPDATE team_members SET is_guest = TRUE WHERE team_id = $1 AND user_id = $2", [ws.teamId, guest]);

        expect((await post("/tokens", tokenBody(ws, inactive))).status).toBe(400);
        expect((await post("/tokens", tokenBody(ws, guest))).status).toBe(400);
        expect(await count("SELECT 1 FROM mcp_service_tokens WHERE team_id = $1", [ws.teamId])).toBe(0);
      });

      it("answers 400 for a soft-deleted account and mints no token", async () => {
        const ws = await workspace();
        const deleted = await member(ws);
        await db.query("UPDATE users SET is_deleted = TRUE WHERE id = $1", [deleted]);

        const res = await post("/tokens", tokenBody(ws, deleted));

        expect(res.status).toBe(400);
        expect(await count("SELECT 1 FROM mcp_service_tokens WHERE user_id = $1", [deleted])).toBe(0);
        expect(await count("SELECT 1 FROM provisioning_tokens WHERE team_id = $1", [ws.teamId])).toBe(0);
      });

      it("scopes keys by team: the same key in another workspace is a different request", async () => {
        const a = await workspace();
        const b = await workspace();
        const key = `shared-${randomUUID()}`;

        const first = await post("/tokens", tokenBody(a, a.ownerUserId, { idempotency_key: key }));
        const second = await post("/tokens", tokenBody(b, b.ownerUserId, { idempotency_key: key }));

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
      });
    });

    describe("validation", () => {
      it.each([
        ["a missing idempotency_key", (b: any) => ({ ...b, idempotency_key: undefined })],
        ["a short idempotency_key", (b: any) => ({ ...b, idempotency_key: "abc" })],
        ["a missing name", (b: any) => ({ ...b, name: undefined })],
        ["a blank name", (b: any) => ({ ...b, name: "   " })],
        ["a name that is too long", (b: any) => ({ ...b, name: "x".repeat(256) })],
        ["a missing team_id", (b: any) => ({ ...b, team_id: undefined })],
        ["a malformed team_id", (b: any) => ({ ...b, team_id: "nope" })],
        ["a missing user_id", (b: any) => ({ ...b, user_id: undefined })],
        ["a malformed user_id", (b: any) => ({ ...b, user_id: "nope" })],
      ])("answers 400 for %s", async (_label, mutate) => {
        const ws = await workspace();
        const res = await post("/tokens", mutate(tokenBody(ws, ws.ownerUserId)));

        expect(res.status).toBe(400);
        expect(res.body.done).toBe(false);
        expect(await count("SELECT 1 FROM mcp_service_tokens WHERE team_id = $1", [ws.teamId])).toBe(0);
      });

      it("ignores client-supplied scopes and expiry: tokens are always read/write and non-expiring", async () => {
        const ws = await workspace();
        const res = await post("/tokens", {
          ...tokenBody(ws, ws.ownerUserId), scopes: ["read"], expires_at: "2099-01-01T00:00:00Z",
        });

        expect(res.status).toBe(201);
        expect(res.body.body.token.scopes).toEqual(["read", "write"]);
        expect(res.body.body.token.expires_at).toBeNull();
      });
    });
  });
});
