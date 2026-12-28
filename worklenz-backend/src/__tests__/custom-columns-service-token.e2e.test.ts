jest.mock("../config/db", () => {
  // Real connection pool: the SQL ownership checks, constraints and stored values are the subject here.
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
import { generateToken, hashToken, SERVICE_TOKEN_PREFIX } from "../mcp/tokens";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import verifyCustomColumnAccess from "../middlewares/verify-custom-column-access";
import apiRouter from "../routes/apis";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { createMockRequest, createMockResponse } from "../tests/utils/express-mock";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const KEY = "custom-columns-e2e-test-key-4b9e2d7a1c6f";
const BASE = "/api/v1/admin/provisioning";
const master = { authorization: `Bearer ${KEY}` };

const integration = process.env.TEST_PROVISIONING_DATABASE_URL ? describe : describe.skip;

/**
 * Mirrors the order in app.ts: mcpBearerAuth, the provisioning router, then the real aggregate API router behind a
 * minimal isLoggedIn. There is no session middleware, so only a bearer token can authenticate a request.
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

interface IUser {
  userId: string;
  token: string;
}

interface IColumn {
  id: string;
  key: string;
}

interface IWorkspace {
  key: string;
  teamId: string;
  projectId: string;
  taskId: string;
  column: IColumn;
  admin: IUser;
  member: IUser;
}

integration("custom columns with service tokens (end to end)", () => {
  let server: http.Server;
  let a: IWorkspace;
  let b: IWorkspace;
  /** Member of workspace A who is not added to any project. */
  let outsider: IUser;
  const original = {
    key: process.env[PROVISIONING_API_KEY_ENV],
    mode: process.env.WORKLENZ_DEPLOYMENT_MODE,
    encryption: process.env.ENCRYPTION_KEY,
  };

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const call = (token: string, method: string, path: string, body?: unknown) =>
    requestJson(server, method, `/api/v1${path}`, { headers: bearer(token), body });

  const addUser = async (workspaceKey: string, teamId: string, email: string, role: string, projectIds: string[]): Promise<IUser> => {
    const user = await requestJson(server, "POST", `${BASE}/users`, {
      headers: master,
      body: {
        workspace: { idempotency_key: workspaceKey },
        idempotency_key: `user-${randomUUID()}`,
        email,
        name: "Fields user",
        role,
        project_ids: projectIds,
      },
    });
    expect([200, 201]).toContain(user.status);
    const userId = user.body.body.user.id as string;

    const token = await requestJson(server, "POST", `${BASE}/tokens`, {
      headers: master,
      body: { team_id: teamId, user_id: userId, name: "Connector", idempotency_key: `token-${randomUUID()}` },
    });
    expect(token.status).toBe(201);
    return { userId, token: token.body.body.plaintext_token as string };
  };

  /** Column definitions cannot be created with a token, so they are inserted the way the create handler does. */
  const addTextColumn = async (projectId: string, key: string): Promise<IColumn> => {
    const { rows } = await db.query(
      `INSERT INTO cc_custom_columns (project_id, name, key, field_type, is_custom_column)
       VALUES ($1, $2, $2, 'text', TRUE) RETURNING id`,
      [projectId, key],
    );
    await db.query(
      "INSERT INTO cc_column_configurations (column_id, field_title, field_type) VALUES ($1, $2, 'text')",
      [rows[0].id, key],
    );
    return { id: rows[0].id, key };
  };

  const provision = async (): Promise<IWorkspace> => {
    const suffix = randomUUID();
    const key = `ws-${suffix}`;
    const workspace = await requestJson(server, "POST", `${BASE}/workspaces`, {
      headers: master,
      body: {
        idempotency_key: key,
        name: `Fields ${suffix.slice(0, 8)}`,
        owner: { email: `owner.${suffix}@example.com`, name: "Olga Owner" },
        project: { name: "Onboarding" },
      },
    });
    expect(workspace.status).toBe(201);
    const teamId = workspace.body.body.workspace.team_id as string;
    const projectId = workspace.body.body.project.id as string;

    const admin = await addUser(key, teamId, `admin.${suffix}@example.com`, "admin", [projectId]);
    const member = await addUser(key, teamId, `member.${suffix}@example.com`, "member", [projectId]);
    const task = await call(admin.token, "POST", "/tasks/quick-task", { name: "Summarise me", project_id: projectId });
    const created = task.body.body.task_id;
    const taskId = typeof created === "string" ? created : created.id;
    expect(taskId).toMatch(/^[0-9a-f-]{36}$/);
    const column = await addTextColumn(projectId, `tracker_summary_${suffix.slice(0, 8)}`);

    return { key, teamId, projectId, taskId, column, admin, member };
  };

  /** Adds a user to a second workspace and its project, as accepting an invitation does, copying `like`'s roles. */
  const joinWorkspace = async (userId: string, workspace: IWorkspace, like: IUser): Promise<void> => {
    const source = [workspace.teamId, like.userId];
    const member = await db.query(
      `INSERT INTO team_members (user_id, team_id, role_id)
       SELECT $3, team_id, role_id FROM team_members WHERE team_id = $1 AND user_id = $2
       RETURNING id`,
      [...source, userId],
    );
    const added = await db.query(
      `INSERT INTO project_members (project_id, team_member_id, project_access_level_id, role_id)
       SELECT pm.project_id, $3, pm.project_access_level_id, pm.role_id
       FROM project_members pm JOIN team_members tm ON tm.id = pm.team_member_id
       WHERE tm.team_id = $1 AND tm.user_id = $2`,
      [...source, member.rows[0].id],
    );
    expect(added.rowCount).toBe(1);
  };

  /** Runs the column guard as a session request does: no bearer token, the given active workspace. */
  const sessionGuard = async (userId: string, teamId: string, columnId: string) => {
    const res = createMockResponse();
    const next = jest.fn();
    await verifyCustomColumnAccess("params", "id")(
      createMockRequest({ user: { id: userId, team_id: teamId }, params: { id: columnId } }), res, next);
    return { status: res.statusCode, allowed: next.mock.calls.length === 1 };
  };

  const storedValue = async (taskId: string, columnId: string): Promise<string | undefined> =>
    (await db.query("SELECT text_value FROM cc_column_values WHERE task_id = $1 AND column_id = $2", [taskId, columnId]))
      .rows[0]?.text_value;

  const writeValue = (token: string, taskId: string, columnKey: string, value: string | null) =>
    call(token, "PUT", `/tasks/${taskId}/custom-column`, { column_key: columnKey, value });

  const readPaths = (projectId: string, columnId: string) => [
    `/custom-columns?project_id=${projectId}`,
    `/custom-columns/project/${projectId}/columns`,
    `/custom-columns/${columnId}`,
  ];

  const tokenWithScopes = async (user: IUser, scopes: string[]): Promise<string> => {
    const token = generateToken(SERVICE_TOKEN_PREFIX);
    await db.query(
      `INSERT INTO mcp_service_tokens (team_id, organization_id, user_id, name, token_hash, token_prefix, scopes)
       SELECT team_id, organization_id, user_id, 'Scoped', $2, $3, $4 FROM mcp_service_tokens WHERE token_hash = $1`,
      [hashToken(user.token), hashToken(token), token.slice(0, 12), scopes],
    );
    return token;
  };

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
    process.env.ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    server = await listen(createApp());
    a = await provision();
    b = await provision();
    outsider = await addUser(a.key, a.teamId, `outsider.${randomUUID()}@example.com`, "member", []);
    // Both of A's users are also members of workspace B and its project, while their tokens belong to A. Membership
    // alone would let them into B, so only the token's workspace can reject the requests below.
    await joinWorkspace(a.admin.userId, b, b.admin);
    await joinWorkspace(a.member.userId, b, b.member);
  }, 60_000);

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

  describe.each(["member", "admin"] as const)("a token of a user with the %s role", (role) => {
    it("reads the project's custom text fields through every read route", async () => {
      const [list, projectColumns, byId] = await Promise.all(
        readPaths(a.projectId, a.column.id).map((path) => call(a[role].token, "GET", path)),
      );

      expect([list.status, projectColumns.status, byId.status]).toEqual([200, 200, 200]);
      expect(list.body.body).toEqual([expect.objectContaining({ id: a.column.id, key: a.column.key, field_type: "text" })]);
      expect(projectColumns.body.body).toEqual([expect.objectContaining({ id: a.column.id, key: a.column.key })]);
      expect(byId.body.body).toMatchObject({ id: a.column.id, key: a.column.key, field_type: "text" });
    });

    it("writes and overwrites a task's custom text value", async () => {
      for (const value of [`first by ${role}`, `second by ${role}`]) {
        const res = await writeValue(a[role].token, a.taskId, a.column.key, value);

        expect(res.status).toBe(200);
        expect(res.body.body).toMatchObject({ task_id: a.taskId, column_key: a.column.key, value });
        expect(await storedValue(a.taskId, a.column.id)).toBe(value);
      }
    });
  });

  it.each(["", null])("sends task.updated when a value is cleared with %j", async (empty) => {
    await writeValue(a.member.token, a.taskId, a.column.key, "to be cleared");
    const emit = jest.spyOn(DomainEventEmitter, "emit");
    try {
      const res = await writeValue(a.member.token, a.taskId, a.column.key, empty);

      expect(res.status).toBe(200);
      expect(await storedValue(a.taskId, a.column.id)).toBeUndefined();
      expect(emit.mock.calls.map(([event]) => event)).toEqual([expect.objectContaining({
        teamId: a.teamId,
        projectId: a.projectId,
        eventType: "task.updated",
        data: { task_id: a.taskId, project_id: a.projectId, column_key: a.column.key, value: null },
      })]);
    } finally {
      emit.mockRestore();
    }
  });

  describe("a project restricted to assignees", () => {
    const restrict = (on: boolean) =>
      db.query("UPDATE projects SET restrict_tasks_to_assignee = $1 WHERE id = $2", [on, a.projectId]);

    const assign = (taskId: string, userId: string) =>
      db.query(
        `INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
         SELECT $1, pm.id, tm.id, tm.user_id
         FROM project_members pm JOIN team_members tm ON tm.id = pm.team_member_id
         WHERE pm.project_id = $2 AND tm.user_id = $3`,
        [taskId, a.projectId, userId],
      );

    beforeAll(async () => {
      await writeValue(a.admin.token, a.taskId, a.column.key, "before restriction");
      await restrict(true);
    });

    afterAll(async () => {
      await db.query("DELETE FROM tasks_assignees WHERE task_id IN (SELECT id FROM tasks WHERE project_id = $1)", [a.projectId]);
      await restrict(false);
    });

    it.each(["overwrite", null])("refuses an unassigned Member to write %j", async (value) => {
      const res = await writeValue(a.member.token, a.taskId, a.column.key, value);

      expect(res.status).toBe(403);
      expect(res.body.body.code).toBe("TASK_ASSIGNEE_RESTRICTED");
      expect(await storedValue(a.taskId, a.column.id)).toBe("before restriction");
    });

    it("keeps a task read-only for a Member assigned only to its subtask", async () => {
      const subtask = await call(a.admin.token, "POST", "/tasks/quick-task",
        { name: "Part of it", project_id: a.projectId, parent_task_id: a.taskId });
      const created = subtask.body.body.task_id;
      const subtaskId = typeof created === "string" ? created : created.id;
      expect((await assign(subtaskId, a.member.userId)).rowCount).toBe(1);

      const res = await writeValue(a.member.token, a.taskId, a.column.key, "parent context");

      expect(res.status).toBe(403);
      expect(res.body.body.code).toBe("TASK_ASSIGNEE_READONLY");
      expect(await storedValue(a.taskId, a.column.id)).toBe("before restriction");
    });

    it("lets an unassigned Admin and then the assigned Member write", async () => {
      const byAdmin = await writeValue(a.admin.token, a.taskId, a.column.key, "by the admin");
      expect((await assign(a.taskId, a.member.userId)).rowCount).toBe(1);
      const byAssignee = await writeValue(a.member.token, a.taskId, a.column.key, "by the assignee");

      expect([byAdmin.status, byAssignee.status]).toEqual([200, 200]);
      expect(await storedValue(a.taskId, a.column.id)).toBe("by the assignee");
    });
  });

  describe("insufficient scope", () => {
    it("refuses a write with a read-only token", async () => {
      const token = await tokenWithScopes(a.member, ["read"]);
      const before = await storedValue(a.taskId, a.column.id);

      const res = await writeValue(token, a.taskId, a.column.key, "read-only write");

      expect(res.status).toBe(403);
      expect(res.body.body.code).toBe("insufficient_scope");
      expect(await storedValue(a.taskId, a.column.id)).toBe(before);
    });

    it("refuses every read with a write-only token", async () => {
      const token = await tokenWithScopes(a.member, ["write"]);

      for (const path of readPaths(a.projectId, a.column.id)) {
        const res = await call(token, "GET", path);
        expect([path, res.status, res.body.body.code]).toEqual([path, 403, "insufficient_scope"]);
      }
    });
  });

  describe("cross-tenant requests", () => {
    it.each(["member", "admin"] as const)("refuses another workspace's project and column to a %s token", async (role) => {
      for (const path of readPaths(b.projectId, b.column.id)) {
        const res = await call(a[role].token, "GET", path);
        expect([path, res.status]).toEqual([path, 403]);
        expect(JSON.stringify(res.body)).not.toContain(b.column.key);
      }
    });

    it.each(["member", "admin"] as const)("refuses to write another workspace's task with a %s token", async (role) => {
      const res = await writeValue(a[role].token, b.taskId, b.column.key, "cross-tenant");

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/permission to access this task/);
      expect(await storedValue(b.taskId, b.column.id)).toBeUndefined();
    });

    it("refuses another workspace's column key on an own task", async () => {
      const res = await writeValue(a.member.token, a.taskId, b.column.key, "cross-tenant key");

      expect(res.status).toBe(404);
      expect(await storedValue(a.taskId, b.column.id)).toBeUndefined();
    });

    it("refuses the column key of another project in the same workspace", async () => {
      const { rows } = await db.query(
        `INSERT INTO projects (name, key, color_code, team_id, owner_id, status_id, priority_id)
         SELECT 'Second', 'SEC', color_code, team_id, owner_id, status_id, priority_id FROM projects WHERE id = $1
         RETURNING id`,
        [a.projectId],
      );
      const other = await addTextColumn(rows[0].id, `other_project_${randomUUID().slice(0, 8)}`);

      const res = await writeValue(a.admin.token, a.taskId, other.key, "wrong project");

      expect(res.status).toBe(404);
      expect(await storedValue(a.taskId, other.id)).toBeUndefined();
    });

    it("refuses unknown project, column and task ids", async () => {
      for (const path of readPaths(randomUUID(), randomUUID())) {
        const res = await call(a.admin.token, "GET", path);
        expect([403, 404]).toContain(res.status);
      }
      const write = await writeValue(a.admin.token, randomUUID(), a.column.key, "unknown task");
      expect(write.status).toBe(403);
      expect(write.body.message).toMatch(/permission to access this task/);
    });

    it("does not switch the user's active workspace and still serves the token's one", async () => {
      await db.query("UPDATE users SET active_team = $1 WHERE id = $2", [b.teamId, a.member.userId]);
      try {
        const own = await call(a.member.token, "GET", `/custom-columns/${a.column.id}`);
        const foreign = await call(a.member.token, "GET", `/custom-columns/${b.column.id}`);

        expect([own.status, foreign.status]).toEqual([200, 403]);
        const { rows } = await db.query("SELECT active_team FROM users WHERE id = $1", [a.member.userId]);
        expect(rows[0].active_team).toBe(b.teamId);
      } finally {
        await db.query("UPDATE users SET active_team = $1 WHERE id = $2", [a.teamId, a.member.userId]);
      }
    });
  });

  it("refuses a Member who is not on the project", async () => {
    for (const path of readPaths(a.projectId, a.column.id)) {
      const res = await call(outsider.token, "GET", path);
      expect([path, res.status]).toEqual([path, 403]);
    }
    const write = await writeValue(outsider.token, a.taskId, a.column.key, "outsider");
    expect(write.status).toBe(403);
    expect(write.body.message).toMatch(/permission to modify this task/);
  });

  it("keeps column definitions session-only", async () => {
    const attempts = [
      ["POST", "/custom-columns"],
      ["PUT", `/custom-columns/${a.column.id}`],
      ["DELETE", `/custom-columns/${a.column.id}`],
    ];
    for (const [method, path] of attempts) {
      const res = await call(a.admin.token, method, path, { project_id: a.projectId, name: "Renamed" });
      expect([method, res.status, res.body.body.code]).toEqual([method, 403, "route_not_allowed"]);
    }
    const { rows } = await db.query("SELECT name FROM cc_custom_columns WHERE id = $1", [a.column.id]);
    expect(rows).toEqual([{ name: a.column.key }]);
  });

  // Session requests reach the same guard: membership opens a column by id only while it is active.
  it("refuses a column by id to a deactivated member of a session request", async () => {
    expect(await sessionGuard(a.member.userId, a.teamId, b.column.id)).toEqual({ status: 200, allowed: true });

    await db.query("UPDATE team_members SET active = FALSE WHERE team_id = $1 AND user_id = $2", [b.teamId, a.member.userId]);
    try {
      expect(await sessionGuard(a.member.userId, a.teamId, b.column.id)).toEqual({ status: 403, allowed: false });
    } finally {
      await db.query("UPDATE team_members SET active = TRUE WHERE team_id = $1 AND user_id = $2", [b.teamId, a.member.userId]);
    }
  });
});
