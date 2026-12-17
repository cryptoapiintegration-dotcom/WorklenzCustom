import { Server, Socket } from "socket.io";
import db from "../config/db";
import quickTaskValidator from "../middlewares/validators/quick-task-validator";
import { sanitizeDiscussionHtml, sanitizePortalRichText } from "../shared/utils";
import { createQuickTaskRecord } from "../shared/create-quick-task-record";
import { on_quick_task } from "../socket.io/commands/on-quick-task";
import { on_pt_quick_task } from "../socket.io/commands/on_pt_quick_task";
import { on_pt_task_description_change } from "../socket.io/commands/on_pt_task_description_change";
import { SocketEvents } from "../socket.io/events";
import {
  logUnauthorizedSocketAccess,
  verifyNonGuestProjectAccessSocket,
} from "../socket.io/authorization";
import { getLoggedInUserIdFromSocket } from "../socket.io/util";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

jest.mock("../shared/create-quick-task-record", () => ({
  createQuickTaskRecord: jest.fn(),
}));

jest.mock("../socket.io/authorization", () => ({
  verifyNonGuestProjectAccessSocket: jest.fn(),
  logUnauthorizedSocketAccess: jest.fn(),
}));

jest.mock("../socket.io/util", () => ({
  getLoggedInUserIdFromSocket: jest.fn(),
  notifyProjectUpdates: jest.fn(),
  log_error: jest.fn(),
}));

jest.mock("../shared/task-creation-restriction", () => ({
  isTaskCreationRestricted: jest.fn().mockResolvedValue(false),
}));

jest.mock("../controllers/tasks-controller-v2", () => ({
  __esModule: true,
  default: {
    updateTaskViewModel: jest.fn((task: unknown) => task),
    getTaskCompleteRatio: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock("../controllers/project-templates/pt-tasks-controller", () => ({
  __esModule: true,
  default: {
    updateTaskViewModel: jest.fn((task: unknown) => task),
  },
}));

jest.mock("../services/activity-logs/activity-logs.service", () => ({
  logEndDateChange: jest.fn(),
  logStartDateChange: jest.fn(),
  logStatusChange: jest.fn(),
}));

jest.mock("../services/external-notifications.service", () => ({
  ExternalNotificationsService: { sendExternalNotifications: jest.fn() },
}));

const mockQuery = db.query as jest.MockedFunction<typeof db.query>;
const mockCreateQuickTask = createQuickTaskRecord as jest.MockedFunction<typeof createQuickTaskRecord>;
const mockVerifyAccess = verifyNonGuestProjectAccessSocket as jest.MockedFunction<
  typeof verifyNonGuestProjectAccessSocket
>;
const mockLogUnauthorized = logUnauthorizedSocketAccess as jest.MockedFunction<
  typeof logUnauthorizedSocketAccess
>;
const mockGetUserId = getLoggedInUserIdFromSocket as jest.MockedFunction<
  typeof getLoggedInUserIdFromSocket
>;

describe("quick-task-validator security", () => {
  it.each([
    { name: "", project_id: "proj-1", message: "Name is required" },
    { name: 123, project_id: "proj-1", message: "Name is required" },
    { name: "a".repeat(101), project_id: "proj-1", message: "Task name length exceeded!" },
    { name: "Valid", project_id: "", message: "Project is required" },
    { name: "Valid", project_id: "proj-1", format: "bbcode", message: "Invalid format" },
    { name: "Valid", project_id: "proj-1", description: 123, message: "Task description length exceeded!" },
    {
      name: "Valid",
      project_id: "proj-1",
      description: "x".repeat(4001),
      message: "Task description length exceeded!",
    },
  ])("rejects invalid payload: $message", (body) => {
    const req = createMockRequest({ body: { ...body } });
    const res = createMockResponse();
    const next = jest.fn();

    quickTaskValidator(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.body).toEqual(expect.objectContaining({ done: false, message: body.message }));
  });

  it("sanitizes name and HTML/Markdown description XSS vectors", () => {
    const xssHtml =
      '<p onclick="alert(1)">Hello</p><script>alert(1)</script><a href="jav\tascript:alert(1)">bad</a><input type="text">';
    const reqHtml = createMockRequest({
      body: {
        name: "<b>Task</b><script>alert(1)</script>",
        project_id: "proj-1",
        format: "html",
        description: xssHtml,
      },
    });
    const nextHtml = jest.fn();
    quickTaskValidator(reqHtml, createMockResponse(), nextHtml);

    expect(nextHtml).toHaveBeenCalledTimes(1);
    expect(reqHtml.body.name).toBe("Task");
    expect(reqHtml.body.description).not.toContain("<script");
    expect(reqHtml.body.description).not.toContain("onclick");
    expect(reqHtml.body.description).not.toContain("javascript:");
    expect(reqHtml.body.description).not.toContain("<input");
    expect(reqHtml.body.description).toContain("<p>Hello</p>");

    const reqMd = createMockRequest({
      body: {
        name: "MD Task",
        project_id: "proj-1",
        format: "markdown",
        description: '**Bold** <script>alert(1)</script> [bad](javascript:alert(1)) <input type="text">',
      },
    });
    const nextMd = jest.fn();
    quickTaskValidator(reqMd, createMockResponse(), nextMd);

    expect(nextMd).toHaveBeenCalledTimes(1);
    expect(reqMd.body.description).toContain("<strong>Bold</strong>");
    expect(reqMd.body.description).not.toContain("<script");
    expect(reqMd.body.description).not.toContain("javascript:");
    expect(reqMd.body.description).not.toContain("<input");
  });
});

describe("quick-task socket sanitization", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetUserId.mockReturnValue("user-1");
    mockVerifyAccess.mockResolvedValue(true);
    mockQuery.mockResolvedValue({ rows: [] } as never);
  });

  it("on_quick_task rejects invalid description and sanitizes name & description", async () => {
    const emit = jest.fn();
    const ack = jest.fn();

    await on_quick_task(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({ name: "Valid", project_id: "proj-1", description: 123 }),
      ack
    );
    expect(mockCreateQuickTask).not.toHaveBeenCalled();
    expect(ack).toHaveBeenCalledWith(expect.objectContaining({ error: true }));

    mockCreateQuickTask.mockResolvedValueOnce({
      rows: [{ task: { id: "t-1", name: "Clean", project_id: "proj-1", status: "todo" } }],
    } as never);

    await on_quick_task(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({
        name: "<b>Clean</b><script>alert(1)</script>",
        project_id: "proj-1",
        description: '<p onmouseover="x()">Body</p><script>x()</script><input type="text">',
      }),
      ack
    );

    expect(mockCreateQuickTask).toHaveBeenCalledTimes(1);
    const savedPayload = JSON.parse(mockCreateQuickTask.mock.calls[0][0]);
    expect(savedPayload.name).toBe("Clean");
    expect(savedPayload.description).toBe("<p>Body</p>");
  });

  it("on_pt_quick_task rejects invalid description and sanitizes name & description", async () => {
    const emit = jest.fn();

    await on_pt_quick_task(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({ name: "Valid", description: "a".repeat(4001) })
    );
    expect(mockQuery).not.toHaveBeenCalled();

    mockQuery.mockResolvedValueOnce({ rows: [{ task: { id: "pt-1", name: "Clean" } }] } as never);
    await on_pt_quick_task(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({
        name: "<i>Clean</i><script>alert(1)</script>",
        description: '<p>Safe</p><script>alert(1)</script><input type="text">',
      })
    );

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const savedPayload = JSON.parse((mockQuery.mock.calls[0][1] as string[])[0]);
    expect(savedPayload.name).toBe("Clean");
    expect(savedPayload.description).toBe("<p>Safe</p>");
  });
});

describe("on_pt_task_description_change security", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("rejects unauthenticated callers without touching DB or emitting", async () => {
    mockGetUserId.mockReturnValue(null as unknown as string);
    const emit = jest.fn();

    await on_pt_task_description_change(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({ task_id: "pt-task-1", description: "<p>Test</p>" })
    );

    expect(mockQuery).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
    expect(mockLogUnauthorized).toHaveBeenCalledWith(
      expect.anything(),
      "PT_TASK_DESCRIPTION_CHANGE",
      "cpt_task",
      "pt-task-1"
    );
  });

  it("rejects unauthorized or guest callers when DB membership check returns no rows", async () => {
    mockGetUserId.mockReturnValue("guest-user");
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);
    const emit = jest.fn();

    await on_pt_task_description_change(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({ task_id: "foreign-pt-task", description: "<p>Test</p>" })
    );

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toContain("JOIN team_members tm");
    expect(mockQuery.mock.calls[0][0]).toContain("tm.active IS TRUE AND tm.is_guest IS FALSE");
    expect(emit).not.toHaveBeenCalled();
    expect(mockLogUnauthorized).toHaveBeenCalledWith(
      expect.anything(),
      "PT_TASK_DESCRIPTION_CHANGE",
      "cpt_task",
      "foreign-pt-task"
    );
  });

  it("strips empty paragraphs, sanitizes XSS, and emits the exact sanitized value saved to DB", async () => {
    mockGetUserId.mockReturnValue("member-1");
    mockQuery.mockResolvedValue({ rows: [{ description: "<p>Clean</p>" }] } as never);
    const emit = jest.fn();

    await on_pt_task_description_change(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({
        task_id: "pt-task-1",
        description: '<p><br></p><p></p><p onclick="alert(1)">Clean</p><script>alert(1)</script><p></p>',
      })
    );

    expect(mockQuery.mock.calls[0][1]).toEqual(["pt-task-1", "<p>Clean</p>", "member-1"]);
    expect(emit).toHaveBeenCalledWith(SocketEvents.PT_TASK_DESCRIPTION_CHANGE.toString(), {
      id: "pt-task-1",
      description: "<p>Clean</p>",
    });

    emit.mockClear();
    mockQuery.mockClear();
    mockQuery.mockResolvedValueOnce({ rows: [{ description: null }] } as never);

    await on_pt_task_description_change(
      {} as Server,
      { emit } as unknown as Socket,
      JSON.stringify({
        task_id: "pt-task-1",
        description: "<p><script>alert(1)</script></p><p><br></p>",
      })
    );

    expect(mockQuery.mock.calls[0][1]).toEqual(["pt-task-1", null, "member-1"]);
    expect(emit).toHaveBeenCalledWith(SocketEvents.PT_TASK_DESCRIPTION_CHANGE.toString(), {
      id: "pt-task-1",
      description: null,
    });
  });
});

describe("DISCUSSION_SANITIZE_OPTIONS protocol-relative URLs", () => {
  it("strips protocol-relative href while keeping https href", () => {
    const html = '<p><a href="//evil.example/phish">evil</a> <a href="https://safe.example">safe</a></p>';
    const sanitized = sanitizeDiscussionHtml(html);

    expect(sanitized).not.toContain("//evil.example");
    expect(sanitized).toContain('href="https://safe.example"');
    expect(sanitizePortalRichText('<a href="//evil.example">x</a>')).not.toContain("//evil.example");
  });
});
