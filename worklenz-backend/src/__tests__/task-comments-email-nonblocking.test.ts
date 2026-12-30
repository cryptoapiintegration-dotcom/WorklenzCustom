const mockClient = { query: jest.fn(), release: jest.fn() };

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn(async () => mockClient) },
}));
jest.mock("../shared/email-notifications", () => ({
  __esModule: true,
  sendTaskComment: jest.fn(),
}));
jest.mock("../services/notifications/notifications.service", () => ({
  __esModule: true,
  NotificationsService: { createNotification: jest.fn(), sendNotification: jest.fn() },
}));
jest.mock("../services/external-notifications.service", () => ({
  __esModule: true,
  ExternalNotificationsService: { sendExternalNotifications: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock("../shared/url-extractor", () => ({
  __esModule: true,
  syncCommentLinks: jest.fn().mockResolvedValue(undefined),
  deleteCommentLinks: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../services/activity-logs/activity-logs.service", () => ({
  __esModule: true,
  logCommentActivity: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../services/webhooks/domain-event-emitter", () => ({
  __esModule: true,
  DomainEventEmitter: {
    resolveTeamIdByProject: jest.fn().mockResolvedValue("team-1"),
    buildActorFromRequest: jest.fn().mockReturnValue({}),
    emit: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock("../shared/io", () => ({ __esModule: true, IO: { getInstance: jest.fn(() => null) } }));
jest.mock("../shared/storage", () => ({
  __esModule: true,
  getRootDir: jest.fn(),
  uploadBase64: jest.fn(),
  deleteObject: jest.fn(),
  getKey: jest.fn(),
  getTaskAttachmentKey: jest.fn(),
  getPublicUrl: jest.fn(),
  createDownloadUrl: jest.fn(),
}));
jest.mock("../shared/paddle-utils", () => ({
  __esModule: true,
  getFreePlanSettings: jest.fn(),
  getUsedStorage: jest.fn(),
}));
jest.mock("../cron_jobs/helpers", () => ({
  __esModule: true,
  getBaseUrl: jest.fn(() => "http://localhost"),
}));

jest.unmock("../models/server-response");
jest.unmock("../controllers/task-comments-controller");

import db from "../config/db";
import { sendTaskComment } from "../shared/email-notifications";
import TaskCommentsController from "../controllers/task-comments-controller";

const dbQuery = (db as any).query as jest.Mock;
const sendTaskCommentMock = sendTaskComment as unknown as jest.Mock;

const assignee = {
  user_id: "user-assignee",
  socket_id: "socket-1",
  email: "assignee@example.com",
  name: "Assignee",
  email_notifications_enabled: true,
};

function mockResponse() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  return res;
}

const NEVER = new Promise<never>(() => undefined);

function arrange() {
  mockClient.query.mockImplementation(async (sql: string) => {
    if (sql.includes("create_task_comment")) {
      return {
        rows: [{
          comment: {
            id: "comment-1",
            content: "hello",
            task_name: "Task",
            project_id: "project-1",
            project_name: "Project",
            team_name: "Team",
          },
        }],
      };
    }
    return { rows: [] };
  });
  dbQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("get_task_assignees")) return { rows: [{ assignees: [assignee] }] };
    if (sql.includes("FROM task_comments WHERE id")) return { rows: [{ created_at: "2026-01-01T00:00:00Z" }] };
    return { rows: [] };
  });
}

function createRequest() {
  return {
    user: { id: "user-author", team_id: "team-1", name: "Author", team_member_id: "tm-1" },
    body: { content: "hello", mentions: [], attachments: [], task_id: "task-1" },
    params: {},
    query: {},
  } as any;
}

describe("task comment email dispatch", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    arrange();
  });

  afterEach(() => jest.restoreAllMocks());

  it("create() responds without waiting for a never-resolving email send", async () => {
    sendTaskCommentMock.mockReturnValue(NEVER);
    const res = mockResponse();

    // Would hang (and time out the test) if create() still awaited the mail send.
    await TaskCommentsController.create(createRequest(), res);

    expect(sendTaskCommentMock).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send.mock.calls[0][0].done).toBe(true);
  });

  it("create() still succeeds and logs when the email send rejects", async () => {
    const smtpError = new Error("SMTP down");
    sendTaskCommentMock.mockRejectedValue(smtpError);
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    const res = mockResponse();

    await TaskCommentsController.create(createRequest(), res);
    await new Promise(resolve => setImmediate(resolve));

    expect(res.status).toHaveBeenCalledWith(200);
    // log_error reports through console.error; the rejection was handled, not left unhandled.
    expect(errorSpy).toHaveBeenCalledWith(smtpError);
  });

  it("update() responds without waiting for a never-resolving mention email send", async () => {
    sendTaskCommentMock.mockReturnValue(NEVER);
    const mentioned = { id: "tm-2", user_name: "Mentioned", email: "mentioned@example.com", email_notifications_enabled: true };
    mockClient.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE")) return { rows: [{ id: "comment-1", text_content: "old" }], rowCount: 1 };
      if (sql.includes("RETURNING id, task_id")) {
        return { rows: [{ id: "comment-1", task_id: "task-1", user_id: "user-author", team_member_id: "tm-1" }] };
      }
      return { rows: [{ has_attachments: false }], rowCount: 0 };
    });
    dbQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM users")) return { rows: [mentioned] };
      if (sql.includes("FROM tasks") && sql.includes("task_name")) {
        return { rows: [{ id: "task-1", task_name: "Task", project_id: "project-1", project_name: "Project", team_name: "Team" }] };
      }
      if (sql.includes("SELECT project_id FROM tasks")) return { rows: [{ project_id: "project-1" }] };
      return { rows: [] };
    });
    const req = {
      ...createRequest(),
      params: { id: "comment-1" },
      body: { content: "edited [0]", mentions: [{ index: 0, team_member_id: "tm-2", user_name: "Mentioned" }], task_id: "task-1" },
    };
    const res = mockResponse();

    // Would hang (and time out the test) if update() still awaited the mail send.
    await TaskCommentsController.update(req, res);

    expect(sendTaskCommentMock).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send.mock.calls[0][0].done).toBe(true);
  });
});
