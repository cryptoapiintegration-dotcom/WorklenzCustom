/**
 * Database-backed checks for TAS-188 (D110, full schema + migrations required): a task whose priority nobody chose
 * stays "No priority" (null) through the real routes, and webhooks report it as `data.priority_id: null`.
 */
jest.mock("../config/db", () => {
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
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));
// Permission checks of the socket layer need a live Socket.IO server; the REST tests above cover permissions.
jest.mock("../socket.io/util", () => ({
  ...jest.requireActual("../socket.io/util"),
  notifyProjectUpdates: jest.fn(),
}));

import { randomUUID } from "crypto";
import express, { NextFunction, Request, Response } from "express";
import http from "http";
import TasksRecurringController from "../controllers/task-recurring-controller";
import db from "../config/db";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import { deserialize } from "../passport/deserialize";
import apiRouter from "../routes/apis";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { on_quick_task } from "../socket.io/commands/on-quick-task";
import { on_task_priority_change } from "../socket.io/commands/on-task-priority-change";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const KEY = "nullable-priority-e2e-test-key-7c1d9a40b2e8";
const BASE = "/api/v1/admin/provisioning";
const SESSION_HEADER = "x-test-session-user";

const integration = process.env.TEST_PROVISIONING_DATABASE_URL ? describe : describe.skip;

/** As in app.ts, plus a stand-in for the cookie session used by the routes closed to service tokens. */
const createApp = () => {
  const app = express();
  app.use(express.json());
  app.use(mcpBearerAuth);
  app.use(BASE, createProvisioningRouter(createProvisioningRateLimiter(10_000)));
  app.use("/api/v1", (req: Request, res: Response, next: NextFunction) => {
    const sessionUserId = req.headers[SESSION_HEADER] as string | undefined;
    if (!sessionUserId) {
      if (!(req as any).user) return res.status(401).json({ done: false, message: "Unauthorized" });
      return next();
    }
    void deserialize({ id: sessionUserId }, (error: unknown, user: unknown) => {
      (req as any).user = user;
      next(error as Error | undefined);
    });
  }, apiRouter);
  return app;
};

integration("No priority (null) end to end", () => {
  let server: http.Server;
  let teamId: string;
  let projectId: string;
  let memberId: string;
  let memberToken: string;
  let ownerId: string;
  let statusId: string;
  let highId: string;

  const original = {
    key: process.env[PROVISIONING_API_KEY_ENV],
    mode: process.env.WORKLENZ_DEPLOYMENT_MODE,
    encryption: process.env.ENCRYPTION_KEY,
  };

  const call = (method: string, path: string, body?: unknown) =>
    requestJson(server, method, `/api/v1${path}`, { headers: { authorization: `Bearer ${memberToken}` }, body });
  const asOwner = (method: string, path: string, body?: unknown) =>
    requestJson(server, method, `/api/v1${path}`, { headers: { [SESSION_HEADER]: ownerId }, body });

  const storedPriority = async (taskId: string): Promise<string | null> => {
    const { rows } = await db.query("SELECT priority_id FROM tasks WHERE id = $1", [taskId]);
    expect(rows).toHaveLength(1);
    return rows[0].priority_id;
  };

  /** Payloads of the outbox rows about one task, oldest first. */
  const deliveries = async (taskId: string, eventType: string): Promise<Array<Record<string, unknown>>> => {
    const { rows } = await db.query(
      `SELECT payload -> 'data' AS data FROM webhook_deliveries
        WHERE event_type = $1 AND (payload #>> '{data,task_id}' = $2 OR payload #>> '{data,task,id}' = $2)
        ORDER BY created_at, id`,
      [eventType, taskId],
    );
    return rows.map((row: { data: Record<string, unknown> }) => row.data);
  };

  const expectNullInLast = async (taskId: string, eventType: string) => {
    const all = await deliveries(taskId, eventType);
    expect(all.length).toBeGreaterThan(0);
    expect(all[all.length - 1]).toHaveProperty("priority_id", null);
  };

  const quickTask = async (name: string, extra: Record<string, unknown> = {}): Promise<string> => {
    const res = await call("POST", "/tasks/quick-task", { name, project_id: projectId, ...extra });
    expect(res.body.done).toBe(true);
    const created = res.body.body.task_id;
    return typeof created === "string" ? created : created.id;
  };

  const updateBody = (name: string, extra: Record<string, unknown> = {}) => ({
    name, status_id: statusId, project_id: projectId, ...extra,
  });

  const fakeSocket = (userId: string) => ({
    id: randomUUID(),
    request: { session: { passport: { user: { id: userId, team_id: teamId } } } },
    emit: jest.fn(),
    to: jest.fn().mockReturnValue({ emit: jest.fn() }),
  });
  const fakeIo = () => ({ to: jest.fn().mockReturnValue({ emit: jest.fn() }), emit: jest.fn() });

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
    process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
    process.env.ENCRYPTION_KEY = original.encryption || "0123456789abcdef".repeat(4);
    server = await listen(createApp());

    const master = { authorization: `Bearer ${KEY}` };
    const suffix = randomUUID();
    const key = `ws-${suffix}`;
    const workspace = await requestJson(server, "POST", `${BASE}/workspaces`, {
      headers: master,
      body: {
        idempotency_key: key,
        name: `Priority ${suffix.slice(0, 8)}`,
        owner: { email: `owner.${suffix}@example.com`, name: "Olga Owner" },
        project: { name: "Priorities" },
      },
    });
    expect(workspace.status).toBe(201);
    teamId = workspace.body.body.workspace.team_id;
    projectId = workspace.body.body.project.id;

    const user = await requestJson(server, "POST", `${BASE}/users`, {
      headers: master,
      body: {
        workspace: { idempotency_key: key },
        idempotency_key: `user-${randomUUID()}`,
        email: `member.${suffix}@example.com`,
        name: "Mia Member",
        role: "member",
        project_ids: [projectId],
      },
    });
    expect([200, 201]).toContain(user.status);
    memberId = user.body.body.user.id;
    const token = await requestJson(server, "POST", `${BASE}/tokens`, {
      headers: master,
      body: { team_id: teamId, user_id: memberId, name: "Connector", idempotency_key: `token-${randomUUID()}` },
    });
    expect(token.status).toBe(201);
    memberToken = token.body.body.plaintext_token;

    ownerId = (await db.query("SELECT user_id FROM teams WHERE id = $1", [teamId])).rows[0].user_id;
    await db.query("UPDATE users SET active_team = $1 WHERE id = $2", [teamId, ownerId]);
    statusId = (await db.query("SELECT id FROM task_statuses WHERE project_id = $1 ORDER BY sort_order LIMIT 1", [projectId])).rows[0].id;
    highId = (await db.query("SELECT id FROM task_priorities ORDER BY value DESC LIMIT 1")).rows[0].id;

    await db.query(
      `INSERT INTO webhooks (team_id, organization_id, name, url, secret_encrypted, events)
       SELECT id, organization_id, 'priority test', 'https://example.com/hook', 'unused', ARRAY['task.created', 'task.updated']
         FROM teams WHERE id = $1`,
      [teamId],
    );
  });

  afterAll(async () => {
    if (teamId) await db.query("DELETE FROM webhooks WHERE team_id = $1", [teamId]);
    if (server) await closeServer(server);
    await (db as any).pool.end();
    process.env[PROVISIONING_API_KEY_ENV] = original.key;
    process.env.WORKLENZ_DEPLOYMENT_MODE = original.mode;
    process.env.ENCRYPTION_KEY = original.encryption;
  });

  describe("create paths", () => {
    it.each([
      ["omitted", {}],
      ["null", { priority_id: null }],
    ])("REST create with priority %s stores null and reports it", async (_label, extra) => {
      const res = await call("POST", "/tasks", { name: "Rest task", project_id: projectId, status_id: statusId, ...extra });
      expect(res.body.done).toBe(true);
      const taskId = res.body.body.task.id;
      expect(res.body.body.task.priority_id ?? null).toBeNull();
      expect(await storedPriority(taskId)).toBeNull();
      await expectNullInLast(taskId, "task.created");
    });

    it("returns priority_id: null for a subtask created without a priority under a parent that has one", async () => {
      const parentId = await quickTask("Parent", { priority_id: highId });
      const subtaskId = await quickTask("Child", { parent_task_id: parentId });

      const info = await call("GET", `/tasks/info?task_id=${subtaskId}&project_id=${projectId}`);
      expect(info.body.body.task).toHaveProperty("priority_id", null);
      const list = await call("GET", `/sub-tasks/${parentId}`);
      expect(list.body.body).toEqual([expect.objectContaining({ id: subtaskId, priority_id: null, priority: null })]);
      await expectNullInLast(subtaskId, "task.created");
    });

    it("home quick task", async () => {
      const res = await asOwner("POST", "/tasks/home-task", { name: "Home task", end_date: "Today", project_id: projectId });
      expect(res.body.done).toBe(true);
      const { rows } = await db.query("SELECT id, priority_id FROM tasks WHERE project_id = $1 AND name = 'Home task'", [projectId]);
      expect(rows).toEqual([{ id: expect.any(String), priority_id: null }]);
      await expectNullInLast(rows[0].id, "task.created");
    });

    it.each([
      ["no priority", {}],
      ["the No priority group key", { priority_id: "Unmapped" }],
    ])("Socket.IO quick task with %s", async (_label, extra) => {
      const acknowledge = jest.fn();
      await on_quick_task(fakeIo() as any, fakeSocket(ownerId) as any, JSON.stringify({
        name: "Socket task", project_id: projectId, team_id: teamId, reporter_id: ownerId, ...extra,
      }), acknowledge);
      const created = acknowledge.mock.calls[0][0];
      expect(created).toHaveProperty("priority_id", null);
      expect(await storedPriority(created.id)).toBeNull();
      await expectNullInLast(created.id, "task.created");
    });
  });

  describe("updates", () => {
    it("PUT keeps the priority when the key is omitted and clears it on an explicit null", async () => {
      const taskId = await quickTask("Update me", { priority_id: highId });

      expect((await call("PUT", `/tasks/${taskId}`, updateBody("Renamed"))).body.done).toBe(true);
      expect(await storedPriority(taskId)).toBe(highId);
      expect((await deliveries(taskId, "task.updated")).at(-1)).toHaveProperty("priority_id", highId);

      expect((await call("PUT", `/tasks/${taskId}`, updateBody("Renamed", { priority_id: null }))).body.done).toBe(true);
      expect(await storedPriority(taskId)).toBeNull();
      await expectNullInLast(taskId, "task.updated");
    });

    it("a task without a priority can still be updated", async () => {
      const taskId = await quickTask("No priority yet");
      const res = await call("PUT", `/tasks/${taskId}`, updateBody("Still editable"));
      expect(res.body.done).toBe(true);
      const { rows } = await db.query("SELECT name, priority_id FROM tasks WHERE id = $1", [taskId]);
      expect(rows[0]).toEqual({ name: "Still editable", priority_id: null });
      await expectNullInLast(taskId, "task.updated");
    });

    it("bulk priority null clears every selected task", async () => {
      const first = await quickTask("Bulk one", { priority_id: highId });
      const second = await quickTask("Bulk two", { priority_id: highId });

      const res = await call("PUT", `/tasks/bulk/priority?project=${projectId}`, {
        tasks: [first, second], priority_id: null,
      });
      expect(res.body.done).toBe(true);
      for (const taskId of [first, second]) {
        expect(await storedPriority(taskId)).toBeNull();
        await expectNullInLast(taskId, "task.updated");
      }
    });

    it("Socket.IO priority change clears", async () => {
      const taskId = await quickTask("Socket clear", { priority_id: highId });
      const socket = fakeSocket(ownerId);
      await on_task_priority_change(fakeIo() as any, socket as any, JSON.stringify({
        task_id: taskId, priority_id: null, team_id: teamId,
      }));
      expect(await storedPriority(taskId)).toBeNull();
      expect(socket.emit).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ id: taskId, priority_id: null }),
      );
      await expectNullInLast(taskId, "task.updated");
    });
  });

  describe("templates and recurring tasks keep null", () => {
    it("task template saved from a task without a priority imports it without one", async () => {
      const taskId = await quickTask("Template source");
      const created = await asOwner("POST", "/task-templates", {
        name: `tpl ${randomUUID()}`, tasks: [{ id: taskId, name: "Template source" }],
      });
      expect(created.body.done).toBe(true);
      const templateId = (await db.query(
        "SELECT template_id FROM task_templates_tasks WHERE name = 'Template source' AND template_id IN (SELECT id FROM task_templates WHERE team_id = $1)",
        [teamId],
      )).rows[0].template_id;

      await db.query("DELETE FROM tasks WHERE id = $1", [taskId]);
      const imported = await asOwner("POST", `/task-templates/import/${projectId}?templateId=${templateId}`, [{ name: "Template source" }]);
      expect(imported.body.done).toBe(true);
      const { rows } = await db.query("SELECT priority_id FROM tasks WHERE project_id = $1 AND name = 'Template source'", [projectId]);
      expect(rows).toEqual([{ priority_id: null }]);
    });

    it("custom project template keeps null in the template and in the project created from it", async () => {
      await quickTask("Project template source");
      const templateName = `ptpl ${randomUUID()}`;
      const saved = await asOwner("POST", "/project-templates/custom-template", {
        project_id: projectId,
        templateName,
        projectIncludes: { statuses: true },
        taskIncludes: { status: true },
      });
      expect(saved.body.done).toBe(true);
      const template = (await db.query(
        "SELECT id FROM custom_project_templates WHERE name = $1", [templateName],
      )).rows[0];
      const inTemplate = await db.query(
        "SELECT priority_id FROM cpt_tasks WHERE template_id = $1 AND name = 'Project template source'", [template.id],
      );
      expect(inTemplate.rows).toEqual([{ priority_id: null }]);

      const imported = await asOwner("POST", "/project-templates/import-custom-template", { template_id: template.id });
      expect(imported.body.done).toBe(true);
      const { rows } = await db.query(
        "SELECT priority_id FROM tasks WHERE project_id = $1 AND name = 'Project template source'",
        [imported.body.body.project_id],
      );
      expect(rows).toEqual([{ priority_id: null }]);
    });

    it("recurring schedule stores null in its template", async () => {
      const taskId = await quickTask("Recurring source");
      await TasksRecurringController.createTaskSchedule(taskId, ownerId);
      const { rows } = await db.query("SELECT priority_id FROM task_recurring_templates WHERE task_id = $1", [taskId]);
      expect(rows).toEqual([{ priority_id: null }]);
    });
  });
});
