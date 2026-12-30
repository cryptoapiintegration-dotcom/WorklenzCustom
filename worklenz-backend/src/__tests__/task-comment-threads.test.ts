/**
 * Task comment threads: single-level replies, comment assignee, resolve/reopen.
 * Covers the REST validation/permission matrix, Socket.IO + webhook emission,
 * service-token access, GET shape compatibility and the short-link endpoint.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
    pool: { connect: jest.fn() },
  },
}));

jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: {
    createNotification: jest.fn(),
    sendNotification: jest.fn(),
  },
}));

jest.mock("../services/external-notifications.service", () => ({
  ExternalNotificationsService: {
    sendExternalNotifications: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock("../services/activity-logs/activity-logs.service", () => ({
  logCommentActivity: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../shared/url-extractor", () => ({
  syncCommentLinks: jest.fn(),
  deleteCommentLinks: jest.fn(),
}));

jest.mock("../shared/storage", () => ({
  deleteObject: jest.fn().mockResolvedValue(undefined),
  getKey: jest.fn(),
  getRootDir: jest.fn(() => "uploads"),
  getPublicUrl: jest.fn((key: string) => `https://example.com/${key}`),
  createDownloadUrl: jest.fn(),
  uploadBase64: jest.fn().mockResolvedValue("https://example.com/file.png"),
  createPresignedUrlWithClient: jest.fn(),
  createPresignedUploadUrl: jest.fn(),
  getAvatarKey: jest.fn(),
  uploadBuffer: jest.fn(),
  getObjectSize: jest.fn(),
}));

const mockIoEmit = jest.fn();
const mockIoTo = jest.fn(() => ({ emit: mockIoEmit }));
jest.mock("../shared/io", () => ({
  IO: {
    getInstance: jest.fn(() => ({ to: mockIoTo })),
    emitToProjectRoom: jest.fn(),
    emitByUserId: jest.fn(),
    getSocketById: jest.fn(() => null),
  },
}));

jest.mock("../services/webhooks/domain-event-emitter", () => ({
  DomainEventEmitter: {
    buildActorFromRequest: jest.fn((req: any) =>
      req?.user ? { user_id: req.user.id ?? null, team_member_id: null, name: req.user.name ?? null } : null
    ),
    resolveTeamIdByProject: jest.fn().mockResolvedValue("66666666-6666-4666-8666-666666666666"),
    emit: jest.fn().mockResolvedValue(["deliv-1"]),
  },
}));

jest.mock("../shared/project-role-permissions", () => ({
  checkProjectRolePermission: jest.fn(),
  checkTaskRolePermission: jest.fn(),
}));

jest.mock("../shared/assignee-task-scope", () => {
  const actual = jest.requireActual("../shared/assignee-task-scope");
  return {
    ...actual,
    canUserEditTask: jest.fn(),
    canUserAccessTaskDetail: jest.fn().mockResolvedValue(true),
  };
});

jest.mock("../passport/deserialize", () => ({
  deserialize: jest.fn(),
  deserializeInTeam: jest.fn(),
}));

jest.mock("../mcp/rate-limit", () => ({
  checkRateLimit: jest.fn(),
}));

jest.mock("../mcp/audit", () => ({
  recordToolCall: jest.fn().mockResolvedValue(true),
}));

import express from "express";
import http from "node:http";
import { AddressInfo } from "node:net";

import db from "../config/db";
import TaskCommentsController from "../controllers/task-comments-controller";
import taskCommentsApiRouter from "../routes/apis/task-comments-api-router";
import taskCommentThreadFieldsValidator from "../middlewares/validators/task-comment-thread-fields-validator";
import { commentExistsOr404, rejectGuestViaComment } from "../middlewares/verify-task-access";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { deserialize } from "../passport/deserialize";
import { findMcpRoute } from "../mcp/route-allowlist";
import { SERVICE_TOKEN_PREFIX } from "../mcp/tokens";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENT_LIST, WEBHOOK_EVENTS, isValidWebhookEvent } from "../services/webhooks/webhook-events";
import { checkTaskRolePermission } from "../shared/project-role-permissions";
import { canUserEditTask } from "../shared/assignee-task-scope";
import { SocketEvents } from "../socket.io/events";
import { remapCopiedCommentParents } from "../controllers/task-duplicate-controller";

const mockedDb = db as unknown as { query: jest.Mock; connect: jest.Mock };
const mockedEmit = DomainEventEmitter.emit as jest.Mock;
const mockedCheckTaskRolePermission = checkTaskRolePermission as jest.Mock;
const mockedCanUserEditTask = canUserEditTask as jest.Mock;
const mockedDeserialize = deserialize as jest.Mock;

const USER_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_USER_ID = "55555555-5555-4555-8555-555555555555";
const TEAM_ID = "66666666-6666-4666-8666-666666666666";
const PROJECT_ID = "77777777-7777-4777-8777-777777777777";
const TASK_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_TASK_ID = "11111111-1111-4111-8111-111111111112";
const ROOT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REPLY_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NEW_COMMENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const RESOLVED_AT = new Date("2026-12-20T10:00:00.000Z");

interface IRow { [key: string]: unknown }

const rootRow = (overrides: IRow = {}): IRow => ({
  id: ROOT_ID,
  task_id: TASK_ID,
  project_id: PROJECT_ID,
  team_id: TEAM_ID,
  parent_comment_id: null,
  assignee_id: null,
  resolved_at: null,
  resolved_by: null,
  is_deleted: false,
  ...overrides,
});

const viewRow = (overrides: IRow = {}): IRow => ({
  id: ROOT_ID,
  task_id: TASK_ID,
  content: "hello",
  mentions: [],
  attachments: [],
  parent_comment_id: null,
  assignee_id: null,
  assignee: null,
  resolved_at: null,
  resolved_by: null,
  ...overrides,
});

function makeRes() {
  const res: any = { statusCode: 200, body: null };
  res.setHeader = jest.fn();
  res.status = jest.fn((code: number) => { res.statusCode = code; return res; });
  res.send = jest.fn((payload: unknown) => { res.body = payload; return res; });
  return res;
}

/** Transaction client whose queries are answered by `answer(sql, params)`; unanswered -> empty result. */
function makeClient(answer: (sql: string, params: unknown[]) => IRow | undefined) {
  const client: any = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => answer(sql, params) ?? { rows: [], rowCount: 0 }),
    release: jest.fn(),
  };
  return client;
}

const sqlOf = (client: any): string[] => client.query.mock.calls.map((call: unknown[]) => String(call[0]));
const hasSql = (client: any, fragment: string) => sqlOf(client).some((sql) => sql.includes(fragment));

// --------------------------------------------------------------------------
// HTTP-level tests through the real router (middlewares included)
// --------------------------------------------------------------------------

interface IRouterState {
  commentExists: boolean;
  inTeam: boolean;
  nonGuest: boolean;
  row: IRow;
  assigneeIsTeamMember: boolean;
  view: IRow;
}

let state: IRouterState;
let clientRef: any;

function installRouterMocks() {
  mockedDb.query.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT 1 FROM task_comments WHERE id = $1")) {
      return { rowCount: state.commentExists ? 1 : 0, rows: [] };
    }
    if (sql.includes("SELECT tc.task_id") && sql.includes("p.team_id = $2")) {
      return state.inTeam ? { rowCount: 1, rows: [{ task_id: TASK_ID }] } : { rowCount: 0, rows: [] };
    }
    if (sql.includes("tm.is_guest = FALSE")) {
      return { rowCount: state.nonGuest ? 1 : 0, rows: [] };
    }
    if (sql.includes("task_comments.id = $2")) {
      return { rowCount: 1, rows: [state.view] };
    }
    return { rowCount: 0, rows: [] };
  });
  mockedDb.connect.mockImplementation(async () => {
    clientRef = makeClient((sql, params) => {
      if (sql.includes("FOR UPDATE OF tc")) return { rowCount: 1, rows: [state.row] };
      if (sql.includes("FROM team_members tm")) {
        return state.assigneeIsTeamMember
          ? { rowCount: 1, rows: [{ id: params[1], team_member_id: "tm-1", name: "Bob", email: "bob@example.com", avatar_url: null }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes("SET resolved_at = NOW()")) {
        return { rowCount: 1, rows: [{ resolved_at: RESOLVED_AT, resolved_by: params[1] }] };
      }
      if (sql.includes("SET resolved_at = NULL")) {
        return { rowCount: 1, rows: [{ resolved_at: null, resolved_by: null }] };
      }
      return undefined;
    });
    return clientRef;
  });
}

async function request(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { id: USER_ID, team_id: TEAM_ID, name: "Alice" };
    next();
  });
  app.use("/api/v1/task-comments", taskCommentsApiRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        { host: "127.0.0.1", port, path, method, headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {} },
        (res) => {
          let data = "";
          res.on("data", (chunk) => { data += chunk; });
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : null }));
        }
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("task comment threads", () => {
  beforeEach(() => {
    state = {
      commentExists: true,
      inTeam: true,
      nonGuest: true,
      row: rootRow(),
      assigneeIsTeamMember: true,
      view: viewRow(),
    };
    clientRef = undefined;
    mockedEmit.mockReset().mockResolvedValue(["deliv-1"]);
    mockIoEmit.mockReset();
    mockIoTo.mockReset().mockImplementation(() => ({ emit: mockIoEmit }));
    mockedDb.query.mockReset();
    mockedDb.connect.mockReset();
    mockedCheckTaskRolePermission.mockReset().mockResolvedValue({ allowed: true });
    mockedCanUserEditTask.mockReset().mockResolvedValue(true);
    installRouterMocks();
  });

  describe("webhook events and service-token allowlist", () => {
    it("registers the three new webhook events", () => {
      expect(WEBHOOK_EVENTS.TASK_COMMENT_ASSIGNED).toBe("task.comment_assigned");
      expect(WEBHOOK_EVENTS.TASK_COMMENT_RESOLVED).toBe("task.comment_resolved");
      expect(WEBHOOK_EVENTS.TASK_COMMENT_REOPENED).toBe("task.comment_reopened");
      const listed = WEBHOOK_EVENT_LIST.map((descriptor) => descriptor.event);
      for (const event of ["task.comment_assigned", "task.comment_resolved", "task.comment_reopened"]) {
        expect(listed).toContain(event);
        expect(isValidWebhookEvent(event)).toBe(true);
      }
      expect(new Set(listed).size).toBe(listed.length);
    });

    it("allows the three PATCH routes with write scope and nothing around them", () => {
      for (const action of ["assign", "resolve", "reopen"]) {
        expect(findMcpRoute("PATCH", `/api/v1/task-comments/${ROOT_ID}/${action}`)?.scope).toBe("write");
      }
      expect(findMcpRoute("PATCH", `/api/v1/task-comments/${ROOT_ID}/other`)).toBeNull();
      expect(findMcpRoute("PATCH", `/api/v1/task-comments/${ROOT_ID}`)).toBeNull();
      expect(findMcpRoute("PATCH", "/api/v1/task-comments/not-a-uuid/resolve")).toBeNull();
      expect(findMcpRoute("GET", `/api/v1/task-comments/resolve/${ROOT_ID}`)?.scope).not.toBe("write");
    });

    const authenticate = async (scopes: string[], action: string) => {
      mockedDb.query.mockReset();
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{ id: "st-1", user_id: USER_ID, team_id: TEAM_ID, organization_id: "org-1", scopes, client_name: "Emplair" }],
        })
        .mockResolvedValueOnce({ rows: [] });
      mockedDeserialize.mockImplementation((_user: unknown, cb: (err: unknown, user: unknown) => void) => {
        cb(null, { id: USER_ID, team_id: TEAM_ID, is_guest: false, subscription_type: "SELF_HOSTED" });
      });
      const req: any = {
        method: "PATCH",
        originalUrl: `/api/v1/task-comments/${ROOT_ID}/${action}`,
        headers: { authorization: `Bearer ${SERVICE_TOKEN_PREFIX}threadstoken1234567890` },
      };
      const res = makeRes();
      const next = jest.fn();
      await mcpBearerAuth(req, res, next);
      return { res, next };
    };

    it.each(["assign", "resolve", "reopen"])("lets a write-scope service token call PATCH /:id/%s", async (action) => {
      const { res, next } = await authenticate(["read", "write"], action);
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.statusCode).toBe(200);
    });

    it.each(["assign", "resolve", "reopen"])("refuses a read-only service token on PATCH /:id/%s with 403", async (action) => {
      const { res, next } = await authenticate(["read"], action);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
    });
  });

  describe("router wiring", () => {
    const routes = () =>
      (taskCommentsApiRouter as any).stack
        .filter((layer: any) => layer.route)
        .map((layer: any) => ({ path: layer.route.path, methods: Object.keys(layer.route.methods) }));

    it("keeps GET /resolve/:id registered ahead of GET /:id and adds the PATCH routes", () => {
      const list = routes();
      const resolveIdx = list.findIndex((r: any) => r.path === "/resolve/:id" && r.methods.includes("get"));
      const byTaskIdx = list.findIndex((r: any) => r.path === "/:id" && r.methods.includes("get"));
      expect(resolveIdx).toBeGreaterThanOrEqual(0);
      expect(resolveIdx).toBeLessThan(byTaskIdx);
      for (const action of ["assign", "resolve", "reopen"]) {
        expect(list.some((r: any) => r.path === `/:id/${action}` && r.methods.includes("patch"))).toBe(true);
      }
    });

    it("keeps the short-link endpoint response unchanged", async () => {
      mockedDb.query.mockReset().mockImplementation(async (sql: string) => {
        if (sql.includes("SELECT 1 FROM task_comments")) return { rowCount: 1, rows: [] };
        if (sql.includes("SELECT tc.task_id") && sql.includes("p.team_id = $2")) return { rowCount: 1, rows: [{ task_id: TASK_ID }] };
        if (sql.includes("tc.id AS comment_id")) return { rows: [{ comment_id: ROOT_ID, task_id: TASK_ID, project_id: PROJECT_ID }] };
        return { rowCount: 0, rows: [] };
      });
      const response = await request("GET", `/api/v1/task-comments/resolve/${ROOT_ID}`);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        done: true,
        body: { comment_id: ROOT_ID, task_id: TASK_ID, project_id: PROJECT_ID },
        title: null,
        message: null,
      });
    });

    it("answers 404 from the short-link endpoint for an unknown comment", async () => {
      mockedDb.query.mockReset().mockImplementation(async (sql: string) => {
        if (sql.includes("SELECT tc.task_id") && sql.includes("p.team_id = $2")) return { rowCount: 1, rows: [{ task_id: TASK_ID }] };
        if (sql.includes("tc.id AS comment_id")) return { rows: [] };
        return { rowCount: 0, rows: [] };
      });
      const response = await request("GET", `/api/v1/task-comments/resolve/${ROOT_ID}`);
      expect(response.status).toBe(404);
    });
  });

  describe("permission matrix on PATCH routes", () => {
    const actions: Array<[string, unknown]> = [
      ["resolve", undefined],
      ["reopen", undefined],
      ["assign", { assignee_id: OTHER_USER_ID }],
    ];

    it.each(actions)("%s: malformed comment id -> 400", async (action, body) => {
      const response = await request("PATCH", `/api/v1/task-comments/not-a-uuid/${action}`, body);
      expect(response.status).toBe(400);
      expect(response.body.done).toBe(false);
    });

    it.each(actions)("%s: unknown comment id -> 404", async (action, body) => {
      state.commentExists = false;
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/${action}`, body);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ done: false, body: null });
    });

    it.each(actions)("%s: comment of another team -> 403", async (action, body) => {
      state.inTeam = false;
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/${action}`, body);
      expect(response.status).toBe(403);
      expect(mockedDb.connect).not.toHaveBeenCalled();
    });

    it.each(actions)("%s: missing COMMENT permission -> 403", async (action, body) => {
      mockedCheckTaskRolePermission.mockImplementation(async (_user: string, _task: string, permission: string) => ({
        allowed: permission !== "Comment",
      }));
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/${action}`, body);
      expect(response.status).toBe(403);
      expect(mockedDb.connect).not.toHaveBeenCalled();
    });

    it.each(actions)("%s: assignee-scope read-only -> 403", async (action, body) => {
      mockedCanUserEditTask.mockResolvedValue(false);
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/${action}`, body);
      expect(response.status).toBe(403);
      expect(mockedDb.connect).not.toHaveBeenCalled();
    });

    it.each(actions)("%s: guest -> 403", async (action, body) => {
      state.nonGuest = false;
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/${action}`, body);
      expect(response.status).toBe(403);
      expect(mockedDb.connect).not.toHaveBeenCalled();
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it("any permitted non-guest member may resolve, not only the author", async () => {
      state.row = rootRow();
      state.view = viewRow({ resolved_at: RESOLVED_AT.toISOString() });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/resolve`);
      expect(response.status).toBe(200);
      // the UPDATE is not restricted to the comment author
      expect(sqlOf(clientRef).find((sql) => sql.includes("SET resolved_at = NOW()"))).not.toMatch(/user_id/);
    });
  });

  describe("resolve / reopen", () => {
    it("resolves an open root: 200, view body, one socket event, one webhook", async () => {
      state.view = viewRow({ resolved_at: RESOLVED_AT.toISOString(), resolved_by: { id: USER_ID, name: "Alice" } });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/resolve`);

      expect(response.status).toBe(200);
      expect(response.body.done).toBe(true);
      expect(response.body.body).toMatchObject({ id: ROOT_ID, resolved_by: { id: USER_ID, name: "Alice" } });
      expect(hasSql(clientRef, "COMMIT")).toBe(true);

      expect(mockIoTo).toHaveBeenCalledTimes(1);
      expect(mockIoTo).toHaveBeenCalledWith(PROJECT_ID);
      expect(mockIoEmit).toHaveBeenCalledTimes(1);
      expect(mockIoEmit).toHaveBeenCalledWith(SocketEvents.TASK_COMMENTS_UPDATED.toString(), TASK_ID);

      expect(mockedEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit).toHaveBeenCalledWith(expect.objectContaining({
        teamId: TEAM_ID,
        projectId: PROJECT_ID,
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_RESOLVED,
        data: {
          id: ROOT_ID,
          task_id: TASK_ID,
          parent_comment_id: null,
          assignee_id: null,
          resolved_at: RESOLVED_AT.toISOString(),
          resolved_by: USER_ID,
        },
        changes: {
          resolved_at: { old: null, new: RESOLVED_AT.toISOString() },
          resolved_by: { old: null, new: USER_ID },
        },
      }));
    });

    it("resolve on an already resolved root is an idempotent no-op", async () => {
      state.row = rootRow({ resolved_at: RESOLVED_AT, resolved_by: OTHER_USER_ID });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/resolve`);
      expect(response.status).toBe(200);
      expect(response.body.done).toBe(true);
      expect(hasSql(clientRef, "SET resolved_at")).toBe(false);
      expect(mockIoEmit).not.toHaveBeenCalled();
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it("reopens a resolved root with one socket event and one webhook", async () => {
      state.row = rootRow({ resolved_at: RESOLVED_AT, resolved_by: OTHER_USER_ID });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/reopen`);
      expect(response.status).toBe(200);
      expect(mockIoEmit).toHaveBeenCalledTimes(1);
      expect(mockIoEmit).toHaveBeenCalledWith(SocketEvents.TASK_COMMENTS_UPDATED.toString(), TASK_ID);
      expect(mockedEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_REOPENED,
        data: expect.objectContaining({ id: ROOT_ID, resolved_at: null, resolved_by: null }),
        changes: {
          resolved_at: { old: RESOLVED_AT.toISOString(), new: null },
          resolved_by: { old: OTHER_USER_ID, new: null },
        },
      }));
    });

    it("reopen on an open root is an idempotent no-op", async () => {
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/reopen`);
      expect(response.status).toBe(200);
      expect(hasSql(clientRef, "SET resolved_at")).toBe(false);
      expect(mockIoEmit).not.toHaveBeenCalled();
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it.each(["resolve", "reopen"])("%s on a reply -> 400 and nothing is written or emitted", async (action) => {
      state.row = rootRow({ id: REPLY_ID, parent_comment_id: ROOT_ID });
      const response = await request("PATCH", `/api/v1/task-comments/${REPLY_ID}/${action}`);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ done: false, body: null });
      expect(hasSql(clientRef, "ROLLBACK")).toBe(true);
      expect(hasSql(clientRef, "SET resolved_at")).toBe(false);
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it("allows resolve and reopen on a soft-deleted root", async () => {
      state.row = rootRow({ is_deleted: true });
      expect((await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/resolve`)).status).toBe(200);
      expect(mockedEmit).toHaveBeenCalledTimes(1);

      mockedEmit.mockClear();
      state.row = rootRow({ is_deleted: true, resolved_at: RESOLVED_AT, resolved_by: USER_ID });
      expect((await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/reopen`)).status).toBe(200);
      expect(mockedEmit).toHaveBeenCalledTimes(1);
    });
  });

  describe("assign", () => {
    it("assigns a team member: 200, one socket event, task.comment_assigned with changes", async () => {
      state.view = viewRow({ assignee_id: OTHER_USER_ID, assignee: { id: OTHER_USER_ID, name: "Bob" } });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: OTHER_USER_ID });
      expect(response.status).toBe(200);
      expect(response.body.done).toBe(true);
      expect(response.body.body.assignee_id).toBe(OTHER_USER_ID);
      expect(mockIoEmit).toHaveBeenCalledTimes(1);
      expect(mockIoEmit).toHaveBeenCalledWith(SocketEvents.TASK_COMMENTS_UPDATED.toString(), TASK_ID);
      expect(mockedEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_ASSIGNED,
        data: { id: ROOT_ID, task_id: TASK_ID, parent_comment_id: null, assignee_id: OTHER_USER_ID, resolved_at: null, resolved_by: null },
        changes: { assignee_id: { old: null, new: OTHER_USER_ID } },
      }));
    });

    it("looks the assignee up as an active member of the project's team by user id", async () => {
      await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: OTHER_USER_ID });
      const lookup = clientRef.query.mock.calls.find((call: unknown[]) => String(call[0]).includes("FROM team_members tm"));
      expect(lookup[1]).toEqual([TEAM_ID, OTHER_USER_ID]);
      expect(String(lookup[0])).toContain("tm.active = TRUE");
      expect(String(lookup[0])).toContain("tm.user_id = $2");
    });

    it("null clears the assignee and emits with old -> null", async () => {
      state.row = rootRow({ assignee_id: OTHER_USER_ID });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: null });
      expect(response.status).toBe(200);
      expect(hasSql(clientRef, "FROM team_members tm")).toBe(false);
      expect(mockIoEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_ASSIGNED,
        data: expect.objectContaining({ assignee_id: null }),
        changes: { assignee_id: { old: OTHER_USER_ID, new: null } },
      }));
    });

    it("assigning the current assignee, or clearing an unassigned comment, is a no-op", async () => {
      state.row = rootRow({ assignee_id: OTHER_USER_ID });
      expect((await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: OTHER_USER_ID })).status).toBe(200);
      state.row = rootRow();
      expect((await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: null })).status).toBe(200);
      expect(mockIoEmit).not.toHaveBeenCalled();
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it.each([
      ["missing assignee_id", {}],
      ["malformed uuid", { assignee_id: "nope" }],
      ["non-string assignee_id", { assignee_id: 42 }],
    ])("rejects %s with 400 before touching the database transaction", async (_name, body) => {
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, body);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ done: false, body: null });
      expect(mockedDb.connect).not.toHaveBeenCalled();
    });

    it("rejects an assignee who is not an active member of the project's team with 400", async () => {
      state.assigneeIsTeamMember = false;
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: OTHER_USER_ID });
      expect(response.status).toBe(400);
      expect(hasSql(clientRef, "ROLLBACK")).toBe(true);
      expect(hasSql(clientRef, "SET assignee_id")).toBe(false);
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it("rejects assigning a reply with 400", async () => {
      state.row = rootRow({ id: REPLY_ID, parent_comment_id: ROOT_ID });
      const response = await request("PATCH", `/api/v1/task-comments/${REPLY_ID}/assign`, { assignee_id: OTHER_USER_ID });
      expect(response.status).toBe(400);
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it.each([OTHER_USER_ID, null])("rejects assign (%s) on a deleted comment with 400", async (assignee) => {
      state.row = rootRow({ is_deleted: true });
      const response = await request("PATCH", `/api/v1/task-comments/${ROOT_ID}/assign`, { assignee_id: assignee });
      expect(response.status).toBe(400);
      expect(mockedEmit).not.toHaveBeenCalled();
    });
  });

  describe("POST thread-field validator", () => {
    const run = (body: Record<string, unknown>) => {
      const res = makeRes();
      const next = jest.fn();
      taskCommentThreadFieldsValidator({ body } as any, res, next);
      return { res, next };
    };

    it("passes bodies without thread fields and with valid or null values", () => {
      expect(run({ content: "x" }).next).toHaveBeenCalled();
      expect(run({ parent_comment_id: null, assignee_id: null }).next).toHaveBeenCalled();
      expect(run({ parent_comment_id: ROOT_ID, assignee_id: OTHER_USER_ID }).next).toHaveBeenCalled();
    });

    it.each([
      [{ parent_comment_id: "nope" }],
      [{ assignee_id: "nope" }],
      [{ parent_comment_id: "" }],
      [{ assignee_id: 7 }],
      [{ parent_comment_id: {} }],
    ])("rejects %j with a real HTTP 400", (body) => {
      const { res, next } = run(body as Record<string, unknown>);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatchObject({ done: false, body: null });
    });
  });

  describe("access middlewares", () => {
    it("commentExistsOr404 answers 404 for an unknown comment and continues otherwise", async () => {
      const res = makeRes();
      const next = jest.fn();
      mockedDb.query.mockReset().mockResolvedValueOnce({ rowCount: 0, rows: [] });
      await commentExistsOr404("params", "id")({ params: { id: ROOT_ID } } as any, res, next);
      expect(res.statusCode).toBe(404);
      expect(next).not.toHaveBeenCalled();

      mockedDb.query.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      await commentExistsOr404("params", "id")({ params: { id: ROOT_ID } } as any, makeRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("rejectGuestViaComment answers 403 for a guest and continues for a non-guest", async () => {
      const res = makeRes();
      const next = jest.fn();
      mockedDb.query.mockReset().mockResolvedValueOnce({ rowCount: 0, rows: [] });
      await rejectGuestViaComment("params", "id")({ params: { id: ROOT_ID }, user: { id: USER_ID } } as any, res, next);
      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();

      mockedDb.query.mockResolvedValueOnce({ rowCount: 1, rows: [] });
      await rejectGuestViaComment("params", "id")({ params: { id: ROOT_ID }, user: { id: USER_ID } } as any, makeRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe("create (POST /task-comments)", () => {
    const baseBody = (extra: IRow = {}) => ({ task_id: TASK_ID, content: "<p>hi</p>", mentions: [], attachments: [], ...extra });

    interface ICreateOptions {
      parent?: IRow | null;
      nonGuest?: boolean;
      assigneeIsTeamMember?: boolean;
    }

    const runCreate = async (bodyExtra: IRow, options: ICreateOptions = {}) => {
      const { parent = null, nonGuest = true, assigneeIsTeamMember = true } = options;
      const client = makeClient((sql, params) => {
        if (sql.includes("FROM task_comments") && sql.includes("FOR SHARE")) {
          return parent ? { rowCount: 1, rows: [parent] } : { rowCount: 0, rows: [] };
        }
        if (sql.includes("tm.is_guest = FALSE")) return { rowCount: nonGuest ? 1 : 0, rows: [] };
        if (sql.includes("SELECT p.team_id FROM tasks t")) return { rowCount: 1, rows: [{ team_id: TEAM_ID }] };
        if (sql.includes("FROM team_members tm")) {
          return assigneeIsTeamMember
            ? { rowCount: 1, rows: [{ id: params[1], team_member_id: "tm-9", name: "Bob", email: "bob@example.com", avatar_url: null }] }
            : { rowCount: 0, rows: [] };
        }
        if (sql.includes("create_task_comment")) {
          return { rows: [{ comment: { id: NEW_COMMENT_ID, project_id: PROJECT_ID, task_name: "T", team_name: "Team", project_name: "P" } }] };
        }
        return undefined;
      });
      mockedDb.connect.mockReset().mockResolvedValue(client);
      mockedDb.query.mockReset().mockImplementation(async (sql: string) => {
        if (sql.includes("get_task_assignees")) return { rows: [{ assignees: [] }] };
        if (sql.includes("avatar_url FROM users")) return { rows: [{ avatar_url: "" }] };
        if (sql.includes("created_at FROM task_comments")) return { rows: [{ created_at: "2026-12-20T10:00:00.000Z" }] };
        return { rows: [] };
      });
      const req: any = {
        user: { id: USER_ID, team_id: TEAM_ID, team_member_id: "tm-1", name: "Alice" },
        body: baseBody(bodyExtra),
      };
      const res = makeRes();
      await TaskCommentsController.create(req, res);
      return { client, res };
    };

    const parentRow = (overrides: IRow = {}): IRow => ({
      id: ROOT_ID, task_id: TASK_ID, parent_comment_id: null, is_deleted: false, ...overrides,
    });

    it("plain comments run no thread validation and keep the legacy transaction shape", async () => {
      const { client, res } = await runCreate({});
      expect(res.statusCode).toBe(200);
      expect(sqlOf(client).map((sql) => sql.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual([
        "BEGIN",
        "SELECT create_task_comment($1)",
        "UPDATE tasks",
        "COMMIT",
      ]);
      expect(res.body.body).toMatchObject({
        parent_comment_id: null, assignee_id: null, assignee: null, resolved_at: null, resolved_by: null,
      });
      expect(mockedEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit.mock.calls[0][0].eventType).toBe(WEBHOOK_EVENTS.TASK_COMMENT_CREATED);
    });

    it.each<[string, IRow, ICreateOptions, number]>([
      ["parent not found", { parent_comment_id: ROOT_ID }, { parent: null }, 400],
      ["reply to a reply", { parent_comment_id: REPLY_ID }, { parent: parentRow({ id: REPLY_ID, parent_comment_id: ROOT_ID }) }, 400],
      ["parent on another task", { parent_comment_id: ROOT_ID }, { parent: parentRow({ task_id: OTHER_TASK_ID }) }, 400],
      ["parent soft-deleted", { parent_comment_id: ROOT_ID }, { parent: parentRow({ is_deleted: true }) }, 400],
      ["assignee not an active team member", { assignee_id: OTHER_USER_ID }, { assigneeIsTeamMember: false }, 400],
      ["assignee on a reply", { parent_comment_id: ROOT_ID, assignee_id: OTHER_USER_ID }, { parent: parentRow() }, 400],
      ["guest assigning", { assignee_id: OTHER_USER_ID }, { nonGuest: false }, 403],
    ])("rejects %s with HTTP %i-class status and creates nothing", async (_name, extra, options, status) => {
      const { client, res } = await runCreate(extra, options);
      expect(res.statusCode).toBe(status);
      expect(res.body).toMatchObject({ done: false, body: null });
      expect(typeof res.body.message).toBe("string");
      expect(hasSql(client, "create_task_comment")).toBe(false);
      expect(hasSql(client, "ROLLBACK")).toBe(true);
      expect(hasSql(client, "COMMIT")).toBe(false);
      expect(client.release).toHaveBeenCalled();
      expect(mockedEmit).not.toHaveBeenCalled();
      expect(mockIoEmit).not.toHaveBeenCalled();
    });

    it("creates a reply: links the parent, one socket event, comment_created carries parent_comment_id", async () => {
      const { client, res } = await runCreate({ parent_comment_id: ROOT_ID }, { parent: parentRow() });
      expect(res.statusCode).toBe(200);
      const update = client.query.mock.calls.find((call: unknown[]) => String(call[0]).includes("SET parent_comment_id"));
      expect(update[1]).toEqual([NEW_COMMENT_ID, ROOT_ID, null]);
      expect(res.body.body).toMatchObject({ id: NEW_COMMENT_ID, parent_comment_id: ROOT_ID, assignee_id: null, resolved_at: null });

      expect(mockIoEmit).toHaveBeenCalledTimes(1);
      expect(mockIoEmit).toHaveBeenCalledWith(SocketEvents.TASK_COMMENTS_UPDATED.toString(), TASK_ID);
      expect(mockedEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_CREATED,
        data: expect.objectContaining({
          task_id: TASK_ID,
          parent_comment_id: ROOT_ID,
          comment: expect.objectContaining({ id: NEW_COMMENT_ID, parent_comment_id: ROOT_ID }),
        }),
      }));
    });

    it("a reply to a resolved root is allowed and never touches the resolved state", async () => {
      const { client, res } = await runCreate({ parent_comment_id: ROOT_ID }, { parent: parentRow({ resolved_at: RESOLVED_AT }) });
      expect(res.statusCode).toBe(200);
      expect(sqlOf(client).some((sql) => sql.includes("resolved_at"))).toBe(false);
    });

    it("creating a comment with an assignee emits comment_created and then comment_assigned", async () => {
      const { client, res } = await runCreate({ assignee_id: OTHER_USER_ID });
      expect(res.statusCode).toBe(200);
      const update = client.query.mock.calls.find((call: unknown[]) => String(call[0]).includes("SET parent_comment_id"));
      expect(update[1]).toEqual([NEW_COMMENT_ID, null, OTHER_USER_ID]);
      expect(res.body.body.assignee).toMatchObject({ id: OTHER_USER_ID, team_member_id: "tm-9", name: "Bob", email: "bob@example.com" });

      expect(mockIoEmit).toHaveBeenCalledTimes(1);
      expect(mockedEmit.mock.calls.map((call) => call[0].eventType)).toEqual([
        WEBHOOK_EVENTS.TASK_COMMENT_CREATED,
        WEBHOOK_EVENTS.TASK_COMMENT_ASSIGNED,
      ]);
      expect(mockedEmit.mock.calls[1][0]).toMatchObject({
        data: { id: NEW_COMMENT_ID, task_id: TASK_ID, parent_comment_id: null, assignee_id: OTHER_USER_ID, resolved_at: null, resolved_by: null },
        changes: { assignee_id: { old: null, new: OTHER_USER_ID } },
      });
    });
  });

  describe("GET /task-comments/:taskId", () => {
    it("selects the new fields additively, keeps the old ones and the created_at order", async () => {
      const legacyRow = {
        id: ROOT_ID, content: "old", user_id: USER_ID, team_member_id: "tm-1", task_id: TASK_ID,
        is_edited: false, is_deleted: false, member_name: "Alice", avatar_url: null,
        created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z",
        mentions: [], reactions: null, attachments: [],
        parent_comment_id: null, assignee_id: null, assignee: null, resolved_at: null, resolved_by: null,
      };
      mockedDb.query.mockReset().mockResolvedValue({ rows: [legacyRow] });
      const res = makeRes();
      await TaskCommentsController.getByTaskId({ params: { id: TASK_ID } } as any, res);

      const sql: string = mockedDb.query.mock.calls[0][0];
      for (const column of [
        "task_comments.id", "tc.text_content AS content", "task_comments.user_id", "task_comments.team_member_id",
        "task_comments.task_id", "task_comments.is_edited", "task_comments.is_deleted", "AS member_name", "u.avatar_url",
        "task_comments.created_at", "task_comments.updated_at", "AS mentions", "AS reactions", "AS attachments",
        "task_comments.parent_comment_id", "task_comments.assignee_id", "AS assignee", "task_comments.resolved_at", "AS resolved_by",
      ]) {
        expect(sql).toContain(column);
      }
      expect(sql).toMatch(/ORDER BY task_comments\.created_at;/);
      expect(sql).not.toContain("task_comments.id = $2");
      expect(mockedDb.query.mock.calls[0][1]).toEqual([TASK_ID]);

      expect(res.statusCode).toBe(200);
      const [comment] = res.body.body;
      // comments created before the migration read as nulls and keep their legacy fields
      expect(comment).toMatchObject({
        id: ROOT_ID, content: "old", rawContent: "old", edit: false,
        parent_comment_id: null, assignee_id: null, assignee: null, resolved_at: null, resolved_by: null,
      });
    });

    it("returns the stored content without rewriting newlines and names the mentions", async () => {
      const stored = "<p>Hi {0},</p>\n<pre><code>a\nb</code></pre>\n{1}";
      mockedDb.query.mockReset().mockResolvedValue({
        rows: [{ id: ROOT_ID, content: stored, mentions: [{ user_name: "Ann Lee" }], attachments: [], is_deleted: false }],
      });
      const res = makeRes();
      await TaskCommentsController.getByTaskId({ params: { id: TASK_ID } } as any, res);

      const [comment] = res.body.body;
      // a placeholder without a mention stays as written
      expect(comment.content).toBe('<p>Hi <span class="mentions"> @Ann Lee </span>,</p>\n<pre><code>a\nb</code></pre>\n{1}');
      expect(comment.rawContent).toBe("<p>Hi @Ann Lee,</p>\n<pre><code>a\nb</code></pre>\n{1}");
    });

    it("returns replies and their roots as one flat list in query order", async () => {
      const base = { content: "", mentions: [], attachments: [], is_deleted: false, resolved_at: null, resolved_by: null, assignee: null, assignee_id: null };
      mockedDb.query.mockReset().mockResolvedValue({
        rows: [
          { ...base, id: ROOT_ID, parent_comment_id: null },
          { ...base, id: REPLY_ID, parent_comment_id: ROOT_ID },
        ],
      });
      const res = makeRes();
      await TaskCommentsController.getByTaskId({ params: { id: TASK_ID } } as any, res);
      expect(res.body.body.map((c: IRow) => [c.id, c.parent_comment_id])).toEqual([[ROOT_ID, null], [REPLY_ID, ROOT_ID]]);
    });

    it("soft-deleted roots keep their thread fields while the content is wiped", async () => {
      mockedDb.query.mockReset().mockResolvedValue({
        rows: [{
          id: ROOT_ID, content: "secret", mentions: [], attachments: [], is_deleted: true,
          parent_comment_id: null, assignee_id: OTHER_USER_ID, assignee: { id: OTHER_USER_ID }, resolved_at: RESOLVED_AT, resolved_by: { id: USER_ID, name: "Alice" },
        }],
      });
      const res = makeRes();
      await TaskCommentsController.getByTaskId({ params: { id: TASK_ID } } as any, res);
      expect(res.body.body[0]).toMatchObject({ content: "", assignee_id: OTHER_USER_ID, resolved_by: { id: USER_ID, name: "Alice" } });
    });
  });

  describe("task duplicate", () => {
    it("re-attaches copied replies to the copied root and copies no assignee or resolved state", async () => {
      const query = jest.fn().mockResolvedValue({ rows: [] });
      const copied = new Map([
        [ROOT_ID, "copy-root"],
        [REPLY_ID, "copy-reply"],
        ["standalone", "copy-standalone"],
      ]);
      await remapCopiedCommentParents(
        { query },
        [
          { source_comment_id: ROOT_ID, parent_comment_id: null },
          { source_comment_id: REPLY_ID, parent_comment_id: ROOT_ID },
          { source_comment_id: "standalone", parent_comment_id: null },
        ],
        copied
      );
      expect(query).toHaveBeenCalledTimes(1);
      expect(query).toHaveBeenCalledWith(expect.stringContaining("SET parent_comment_id = $2"), ["copy-reply", "copy-root"]);
      expect(String(query.mock.calls[0][0])).not.toMatch(/assignee_id|resolved_at|resolved_by/);
    });

    it("leaves a reply as a root when its parent was not copied", async () => {
      const query = jest.fn().mockResolvedValue({ rows: [] });
      await remapCopiedCommentParents(
        { query },
        [{ source_comment_id: REPLY_ID, parent_comment_id: ROOT_ID }],
        new Map([[REPLY_ID, "copy-reply"]])
      );
      expect(query).not.toHaveBeenCalled();
    });
  });
});
