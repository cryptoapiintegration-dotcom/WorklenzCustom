/**
 * The flow the Emplair tracker connector depends on, over real HTTP and PostgreSQL with service tokens only:
 * subscribe to webhooks, work on a task, receive signed deliveries, reconcile with the `updated_after` cursor.
 *
 * TEST_TRACKER_FLOW_DATABASE_URL must point to a migrated database used by this suite alone: the delivery worker
 * claims any pending delivery in its database, including rows of suites running in parallel.
 */
jest.mock("../config/db", () => {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.TEST_TRACKER_FLOW_DATABASE_URL, max: 12 });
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

import express from "express";
import http from "http";
import { AddressInfo } from "net";
import db from "../config/db";
import { PROVISIONING_API_KEY_ENV } from "../middlewares/provisioning-master-key";
import { WebhookDeliveryWorker } from "../services/webhooks/webhook-delivery-worker";
import { verifyWebhookSignature } from "../services/webhooks/webhook-signature";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";
import { PROVISIONING_TEST_KEY, bearer, createTokenApiApp, provisionWorkspace } from "../tests/utils/provisioning-harness";

const integration = process.env.TEST_TRACKER_FLOW_DATABASE_URL ? describe : describe.skip;

interface IReceivedDelivery {
  rawBody: string;
  signature: string | undefined;
  event: string | undefined;
  payload: any;
}

integration("tracker connector flow with a service token", () => {
  let server: http.Server;
  let receiver: http.Server;
  const received: IReceivedDelivery[] = [];
  const ENV = [PROVISIONING_API_KEY_ENV, "ENCRYPTION_KEY", "WEBHOOK_ALLOW_LOCAL_URLS"];
  const original = ENV.map((name) => [name, process.env[name]] as const);

  beforeAll(async () => {
    process.env[PROVISIONING_API_KEY_ENV] = PROVISIONING_TEST_KEY;
    process.env.ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.WEBHOOK_ALLOW_LOCAL_URLS = "true";
    server = await listen(createTokenApiApp());

    const app = express();
    app.use(express.raw({ type: "*/*" }));
    app.post("/hook", (req, res) => {
      const rawBody = (req.body as Buffer).toString("utf8");
      received.push({
        rawBody,
        signature: req.header("x-worklenz-signature-256"),
        event: req.header("x-worklenz-event"),
        payload: JSON.parse(rawBody),
      });
      res.status(204).end();
    });
    receiver = await listen(app);
  });

  afterAll(async () => {
    await closeServer(server);
    await closeServer(receiver);
    await db.pool.end();
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  /** A successful API call: several handlers report failures as HTTP 200 with `done: false`. */
  const call = async (pat: string, method: string, path: string, body?: unknown): Promise<any> => {
    const res = await requestJson(server, method, path, { headers: bearer(pat), body });
    expect({ path, status: res.status < 300, done: res.body?.done }).toEqual({ path, status: true, done: true });
    return res.body.body;
  };

  it("delivers signed events for the whole task lifecycle and returns the changed task by cursor", async () => {
    const { projectId, admin, member } = await provisionWorkspace(server);
    const members: any[] = await call(admin.pat, "GET", `/api/v1/project-members/${projectId}`);
    const teamMemberIdOf = (userId: string) => members.find((m) => m.user_id === userId).team_member_id as string;
    const actorOf = (userId: string, name: string) => ({ user_id: userId, team_member_id: teamMemberIdOf(userId), name });
    const adminActor = actorOf(admin.userId, "admin user");
    const botActor = actorOf(member.userId, "bot user");

    const createTask = async (name: string): Promise<string> =>
      (await call(admin.pat, "POST", "/api/v1/tasks/quick-task", { name, project_id: projectId })).task_id.id;
    // Created before the subscription and never touched again.
    await createTask("Untouched older task");

    // 1. Register a webhook to the local receiver.
    const webhook = await call(admin.pat, "POST", "/api/v1/webhooks", {
      name: "Tracker connector",
      url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`,
      events: ["task.created", "task.assigned", "task.comment_created", "task.comment_resolved", "task.status_changed"],
      project_id: projectId,
    });

    // 2. Create a task and assign it.
    const taskId = await createTask("Connector flow task");
    // The database clock, so that the cursor and `tasks.updated_at` are comparable.
    const cursor = (await db.query(
      `SELECT TO_CHAR(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`)).rows[0].now;
    await call(admin.pat, "PUT", "/api/v1/tasks/bulk/members", {
      tasks: [taskId],
      members: [{ id: botActor.team_member_id }],
      project_id: projectId,
    });

    // 3. Comment, reply in the thread, resolve it. Without `attachments`: the field is optional for API clients.
    const comment = await call(admin.pat, "POST", "/api/v1/task-comments", { task_id: taskId, content: "Please check" });
    const reply = await call(member.pat, "POST", "/api/v1/task-comments", {
      task_id: taskId,
      content: "Checked",
      parent_comment_id: comment.id,
    });
    await call(admin.pat, "PATCH", `/api/v1/task-comments/${comment.id}/resolve`);

    // 4. Move the task through `is_doing`, `is_done` and `is_closed` statuses of the new project.
    const statuses: any[] = await call(admin.pat, "GET", `/api/v1/statuses?project=${projectId}`);
    const doing = statuses.find((s) => s.is_doing).id as string;
    const done = statuses.find((s) => s.is_done && !s.is_closed).id as string;
    const closed = statuses.find((s) => s.is_closed).id as string;
    for (const statusId of [doing, done, closed]) {
      await call(admin.pat, "PUT", `/api/v1/tasks/status/${statusId}/${taskId}`, { project_id: projectId });
    }

    // 5. Deliver and verify signatures, actors and payloads.
    await new WebhookDeliveryWorker().tick();

    expect(received.map((d) => d.event).sort()).toEqual([
      "task.assigned",
      "task.comment_created",
      "task.comment_created",
      "task.comment_resolved",
      "task.created",
      "task.status_changed",
      "task.status_changed",
      "task.status_changed",
    ]);
    for (const delivery of received) {
      expect(verifyWebhookSignature(delivery.rawBody, delivery.signature, webhook.secret)).toBe(true);
      expect(delivery.payload.event_type).toBe(delivery.event);
    }

    const payloads = (event: string) => received.filter((d) => d.event === event).map((d) => d.payload);
    const [created] = payloads("task.created");
    expect(created).toMatchObject({ actor: adminActor, data: { task_id: taskId } });
    expect(payloads("task.assigned")[0]).toMatchObject({
      actor: adminActor,
      data: { task_id: taskId, added_member_ids: [botActor.team_member_id] },
    });
    const commented = payloads("task.comment_created");
    expect(commented.find((p) => p.data.comment.id === comment.id)).toMatchObject({
      actor: adminActor,
      data: { task_id: taskId, parent_comment_id: null },
    });
    // The actor is the owner of the token that made the call: connectors use it to skip their own events.
    expect(commented.find((p) => p.data.comment.id === reply.id)).toMatchObject({
      actor: botActor,
      data: { task_id: taskId, parent_comment_id: comment.id },
    });
    expect(payloads("task.comment_resolved")[0]).toMatchObject({
      actor: adminActor,
      data: { id: comment.id, task_id: taskId, resolved_by: admin.userId },
    });
    const statusChanges = payloads("task.status_changed");
    for (const [statusId, flags] of [
      [doing, { is_doing: true, is_done: false, is_closed: false }],
      [done, { is_doing: false, is_done: true, is_closed: false }],
      [closed, { is_doing: false, is_done: true, is_closed: true }],
    ] as const) {
      expect(statusChanges.find((p) => p.data.status_id === statusId)).toMatchObject({
        actor: adminActor,
        data: { task_id: taskId, ...flags },
      });
    }

    // 6. Reconcile with the cursor, with the visibility flags WEBHOOKS.md prescribes: the task is closed by now.
    const names = async (cursorQuery: string): Promise<string[]> => {
      const query = `isSubtasksInclude=true&include_archived=true&include_closed=true${cursorQuery}`;
      return (await call(admin.pat, "GET", `/api/v1/tasks/list/v3/${projectId}?${query}`)).groups
        .flatMap((group: any) => group.tasks.map((task: any) => task.name))
        .sort();
    };
    expect(await names("")).toEqual(["Connector flow task", "Untouched older task"]);
    expect(await names(`&updated_after=${encodeURIComponent(cursor)}`)).toEqual(["Connector flow task"]);
  });
});
