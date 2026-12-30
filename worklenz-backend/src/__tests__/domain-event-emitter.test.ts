jest.mock("../services/notifications/task-event-notifications.service");
jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
    pool: { connect: jest.fn() },
  },
}));

jest.mock("../services/webhooks/webhook.service", () => ({
  WebhookService: {
    enqueueEvent: jest.fn(),
  },
}));

jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: {
    createTaskUpdate: jest.fn(),
    createNotification: jest.fn(),
    sendNotification: jest.fn(),
    sendTeamMembersInvitations: jest.fn(),
    sendNotificationToUser: jest.fn(),
  },
}));

jest.mock("../services/external-notifications.service", () => ({
  ExternalNotificationsService: {
    sendExternalNotifications: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock("../services/activity-logs/activity-logs.service", () => ({
  insertToActivityLogs: jest.fn().mockResolvedValue(undefined),
  logCommentActivity: jest.fn().mockResolvedValue(undefined),
  getTaskDetails: jest.fn().mockResolvedValue({ name: "Old Name", status_id: "st-old", priority_id: "pr-old" }),
  logNameChange: jest.fn(),
  logPriorityChange: jest.fn(),
  logStatusChange: jest.fn(),
  logStartDateChange: jest.fn(),
  logEndDateChange: jest.fn(),
  logMemberAssignment: jest.fn(),
  logProgressChange: jest.fn(),
}));

jest.mock("../shared/url-extractor", () => ({
  syncTaskDescriptionLinks: jest.fn(),
  syncCommentLinks: jest.fn(),
  deleteCommentLinks: jest.fn(),
}));

jest.mock("../shared/storage", () => ({
  deleteObject: jest.fn().mockResolvedValue(undefined),
  getKey: jest.fn((t: string, p: string, id: string, type: string) => `${t}/${p}/${id}.${type}`),
  getRootDir: jest.fn(() => "uploads"),
  uploadBase64: jest.fn().mockResolvedValue("https://example.com/file.png"),
  createPresignedUrlWithClient: jest.fn(),
  createPresignedUploadUrl: jest.fn(),
  getAvatarKey: jest.fn(),
  uploadBuffer: jest.fn(),
  getObjectSize: jest.fn(),
}));

jest.mock("../shared/io", () => ({
  IO: {
    getInstance: jest.fn(() => null),
    emitToProjectRoom: jest.fn(),
    emitByUserId: jest.fn(),
    getSocketById: jest.fn(() => null),
  },
}));

jest.mock("../shared/task-creation-restriction", () => ({
  isTaskCreationRestricted: jest.fn().mockResolvedValue(false),
  isTaskCreationRestrictedForTask: jest.fn().mockResolvedValue(false),
}));

jest.mock("../shared/assignee-task-scope", () => ({
  isAssigneeScopeEditRestrictedForTask: jest.fn().mockResolvedValue(false),
  emitToTaskVisibleProjectMembers: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../shared/phase-completion-guard", () => ({
  checkPhaseCompletionGuard: jest.fn().mockResolvedValue({ blocked: false }),
}));

jest.mock("../shared/phase-auto-advance", () => ({
  autoAdvanceToNextPhase: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../services/reporting-analytics/task-status-history.service", () => ({
  recordTaskStatusHistory: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../socket.io/authorization", () => ({
  verifyNonGuestProjectAccessSocket: jest.fn().mockResolvedValue(true),
  verifyNonGuestTaskAccessSocket: jest.fn().mockResolvedValue(true),
  logUnauthorizedSocketAccess: jest.fn(),
}));

jest.mock("../shared/create-quick-task-record", () => ({
  createQuickTaskRecord: jest.fn(),
}));

import db from "../config/db";
import TasksController from "../controllers/tasks-controller";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import TaskCommentsController from "../controllers/task-comments-controller";
import AttachmentController from "../controllers/attachment-controller";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";
import { WebhookService } from "../services/webhooks/webhook.service";
import { createQuickTaskRecord } from "../shared/create-quick-task-record";
import { on_quick_task } from "../socket.io/commands/on-quick-task";
import { on_task_status_change } from "../socket.io/commands/on-task-status-change";
import { on_task_name_change } from "../socket.io/commands/on-task-name-change";
import { on_quick_assign_or_remove } from "../socket.io/commands/on-quick-assign-or-remove";

const mockedDb = db as unknown as {
  query: jest.Mock;
  pool: { connect: jest.Mock };
};
const mockedEnqueue = WebhookService.enqueueEvent as jest.Mock;
const mockedCreateQuickTaskRecord = createQuickTaskRecord as jest.Mock;

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status: jest.fn().mockImplementation((code: number) => {
      res.statusCode = code;
      return res;
    }),
    send: jest.fn().mockImplementation((payload: unknown) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
}

function makeSocket(userId = "user-socket-1") {
  return {
    id: "sock-1",
    emit: jest.fn(),
    request: {
      session: {
        passport: {
          user: { id: userId },
        },
      },
    },
  } as any;
}

describe("DomainEventEmitter & mutation coverage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedEnqueue.mockResolvedValue(["del-1"]);
  });

  describe("DomainEventEmitter unit behavior", () => {
    it("enqueues standardized event payload with actor and changes", async () => {
      const ids = await DomainEventEmitter.emit({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        actor: { user_id: "u-1", team_member_id: "tm-1", name: "AI Bot" },
        data: { task_id: "task-1" },
        changes: { name: { old: "A", new: "B" } },
      });

      expect(ids).toEqual(["del-1"]);
      expect(mockedEnqueue).toHaveBeenCalledTimes(1);
      expect(mockedEnqueue).toHaveBeenCalledWith({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: "task.updated",
        actor: { user_id: "u-1", team_member_id: "tm-1", name: "AI Bot" },
        data: { task_id: "task-1", parent_task_id: null },
        changes: { name: { old: "A", new: "B" } },
      });
    });

    it("does not drop rapid sequential events for the same task", async () => {
      await DomainEventEmitter.emit({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        data: { id: "t-seq" },
        changes: { name: { old: "A", new: "B" } },
      });
      const second = await DomainEventEmitter.emit({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        data: { id: "t-seq" },
        changes: { name: { old: "B", new: "A" } },
      });

      expect(second).toEqual(["del-1"]);
      expect(mockedEnqueue).toHaveBeenCalledTimes(2);
    });

    it("never throws when WebhookService.enqueueEvent fails", async () => {
      const errSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
      mockedEnqueue.mockRejectedValueOnce(new Error("DB down"));

      const ids = await DomainEventEmitter.emit({
        teamId: "team-1",
        eventType: WEBHOOK_EVENTS.TASK_DELETED,
        data: { task_id: "t-1" },
      });

      expect(ids).toEqual([]);
      errSpy.mockRestore();
    });
  });

  describe("REST and MCP mutation points", () => {
    it("TasksController.create emits task.created with actor (including MCP bearer requests) without duplicates", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ restricted: false }] }) // is_task_creation_restricted
        .mockResolvedValueOnce({
          rows: [{
            task: {
              task: { id: "task-100", name: "From MCP", project_id: "proj-100" },
              assignees: [{ user_id: "u-2", team_id: "team-100" }],
            },
          }],
        });

      const req: any = {
        user: { id: "u-bot", team_member_id: "tm-bot", name: "Emplair Connector", team_id: "team-100" },
        mcpAuth: { connectionId: "st-1", userId: "u-bot", teamId: "team-100", organizationId: "org-1", scopes: ["read", "write"], clientName: "Emplair", isServiceToken: true },
        body: { name: "From MCP", project_id: "proj-100" },
      };
      const res = makeRes();

      await TasksController.create(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledTimes(1);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-100",
        projectId: "proj-100",
        eventType: WEBHOOK_EVENTS.TASK_CREATED,
        actor: { user_id: "u-bot", team_member_id: "tm-bot", name: "Emplair Connector" },
      }));
    });

    it("TasksController.update emits task.status_changed and task.updated with field changes", async () => {
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            id: "task-200",
            name: "Old Title",
            description: "Old desc",
            status_id: "st-1",
            priority_id: "pr-1",
            phase_id: null,
            start_date: null,
            end_date: null,
            project_id: "proj-200",
            team_id: "team-200",
          }],
        })
        .mockResolvedValueOnce({ rows: [{ res: { members: [] } }] }) // handle_on_task_status_change
        .mockResolvedValueOnce({
          rows: [{
            task: {
              id: "task-200",
              name: "New Title",
              project_id: "proj-200",
              old_assignees: [],
              new_assignees: [],
            },
          }],
        });

      const req: any = {
        params: { id: "task-200" },
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-200" },
        body: { name: "New Title", status_id: "st-2", project_id: "proj-200" },
      };
      const res = makeRes();

      await TasksController.update(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledTimes(2);
      expect(mockedEnqueue).toHaveBeenNthCalledWith(1, expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
        changes: { status_id: { old: "st-1", new: "st-2" } },
      }));
      expect(mockedEnqueue).toHaveBeenNthCalledWith(2, expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        changes: { name: { old: "Old Title", new: "New Title" } },
      }));
    });

    it("TasksController.update normalizes Date vs ISO string so unchanged dates do not appear in changes", async () => {
      const sameDate = new Date("2026-12-20T00:00:00.000Z");
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            id: "task-201",
            name: "Same Title",
            description: null,
            status_id: "st-1",
            priority_id: "pr-1",
            phase_id: null,
            start_date: sameDate,
            end_date: sameDate,
            project_id: "proj-200",
            team_id: "team-200",
          }],
        })
        .mockResolvedValueOnce({ rows: [{ res: { members: [] } }] })
        .mockResolvedValueOnce({
          rows: [{
            task: {
              id: "task-201",
              name: "Same Title",
              project_id: "proj-200",
              old_assignees: [],
              new_assignees: [],
            },
          }],
        });

      const req: any = {
        params: { id: "task-201" },
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-200" },
        body: {
          name: "Same Title",
          status_id: "st-1",
          start: "2026-12-20T00:00:00.000Z",
          end: "2026-12-20T00:00:00Z",
          project_id: "proj-200",
        },
      };
      const res = makeRes();

      await TasksController.update(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledTimes(1);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        changes: null,
      }));
    });

    it("TasksController.deleteById emits task.deleted", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ id: "task-del", project_id: "proj-1", team_id: "team-1", name: "Bye" }] })
        .mockResolvedValueOnce({ rows: [] });

      const req: any = {
        params: { id: "task-del" },
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-1" },
      };
      const res = makeRes();

      await TasksController.deleteById(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_DELETED,
        data: { task_id: "task-del", project_id: "proj-1", name: "Bye", parent_task_id: null },
      }));
    });

    it("TaskCommentsController.deleteById emits task.comment_deleted", async () => {
      mockedDb.query.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "c-1", project_id: "proj-1", text_content: "hi" }],
      });

      const req: any = {
        params: { id: "c-1", taskId: "task-1" },
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-1" },
      };
      const res = makeRes();

      await TaskCommentsController.deleteById(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_DELETED,
        data: { id: "c-1", task_id: "task-1" },
      }));
    });

    it("AttachmentController.deleteById emits task.attachment_deleted", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ id: "att-1", team_id: "team-1", project_id: "proj-1", type: "png", task_id: "task-1" }] })
        .mockResolvedValueOnce({ rows: [] });

      const req: any = {
        params: { id: "att-1" },
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-1" },
      };
      const res = makeRes();

      await AttachmentController.deleteById(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_ATTACHMENT_DELETED,
      }));
    });
  });

  describe("Socket.IO mutation points", () => {
    beforeEach(() => {
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("get_task_complete_info")) {
          return { rows: [{ res: { total_completed: 0, total_tasks: 0 } }] };
        }
        if (sql.includes("get_task_complete_ratio")) {
          return { rows: [{ ratio: { ratio: 0, total_completed: 0, total_tasks: 0 } }] };
        }
        if (sql.includes("FROM users u")) {
          return { rows: [{ user_id: "user-socket-1", team_member_id: "tm-sock", name: "Socket User" }] };
        }
        if (sql.includes("SELECT name FROM users")) {
          return { rows: [{ name: "Socket User" }] };
        }
        if (sql.includes("SELECT team_id FROM projects")) {
          return { rows: [{ team_id: "team-1" }] };
        }
        if (sql.includes("SELECT project_id, parent_task_id FROM tasks")) {
          return { rows: [{ project_id: "proj-1" }] };
        }
        if (sql.includes("tasks.project_id, tasks.parent_task_id, projects.team_id")) {
          return { rows: [{ project_id: "proj-1", team_id: "team-1" }] };
        }
        if (sql.includes("handle_on_task_status_change")) {
          return { rows: [{ res: { color_code: "#fff", members: [], project_id: "proj-1", status_category: { is_done: false } } }] };
        }
        if (sql.includes("handle_task_name_change")) {
          return { rows: [{ response: { name: "Renamed", project_id: "proj-1", members: [] } }] };
        }
        if (sql.includes("create_task_assignee")) {
          return { rows: [{ data: { user_id: "u-2", team_id: "team-1" } }] };
        }
        if (sql.includes("get_task_assignees")) {
          return { rows: [{ assignees: [{ team_member_id: "tm-2", name: "Bob" }] }] };
        }
        if (sql.includes("get_team_members")) {
          return { rows: [{ members: [] }] };
        }
        if (sql.includes("is_incomplete_dependencies") || sql.includes("task_dependencies")) {
          return { rows: [] };
        }
        return { rows: [] };
      });
    });

    it("on_quick_task emits task.created with resolved actor", async () => {
      mockedCreateQuickTaskRecord.mockResolvedValueOnce({
        rows: [{
          task: { id: "qt-1", name: "Quick Task", project_id: "proj-1", team_id: "team-1", status: "st-1", sub_tasks_count: 0 },
        }],
      });

      const socket = makeSocket("user-socket-1");
      await on_quick_task({} as any, socket, JSON.stringify({ name: "Quick Task", project_id: "proj-1" }));

      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_CREATED,
        actor: { user_id: "user-socket-1", team_member_id: "tm-sock", name: "Socket User" },
      }));
    });

    it("on_task_status_change emits task.status_changed", async () => {
      jest.spyOn(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValueOnce(true as any);
      jest.spyOn(TasksControllerV2, "getTaskCompleteRatio").mockResolvedValueOnce({ ratio: 0, total_completed: 0, total_tasks: 0 } as any);
      const socket = makeSocket("user-socket-1");
      await on_task_status_change({} as any, socket, JSON.stringify({ task_id: "task-s1", status_id: "st-done" }));

      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
        changes: { status_id: { old: "st-old", new: "st-done" } },
      }));
    });

    it("on_task_name_change emits task.updated with name change", async () => {
      const socket = makeSocket("user-socket-1");
      await on_task_name_change({} as any, socket, JSON.stringify({ task_id: "task-n1", name: "Renamed" }));

      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        changes: { name: { old: "Old Name", new: "Renamed" } },
      }));
    });

    it("on_quick_assign_or_remove emits task.assigned", async () => {
      const socket = makeSocket("user-socket-1");
      await on_quick_assign_or_remove({} as any, socket, JSON.stringify({ task_id: "task-a1", team_member_id: "tm-2", mode: 0 }));

      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_ASSIGNED,
        data: expect.objectContaining({
          task_id: "task-a1",
          team_member_id: "tm-2",
          action: "assign",
        }),
      }));
    });

    it("still emits DomainEventEmitter when ExternalNotificationsService fails", async () => {
      const errSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
      const extMod = require("../services/external-notifications.service");
      extMod.ExternalNotificationsService.sendExternalNotifications.mockRejectedValueOnce(new Error("Slack down"));
      jest.spyOn(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValueOnce(true as any);
      jest.spyOn(TasksControllerV2, "getTaskCompleteRatio").mockResolvedValueOnce({ ratio: 0, total_completed: 0, total_tasks: 0 } as any);

      const socket = makeSocket("user-socket-1");
      await on_task_status_change({} as any, socket, JSON.stringify({ task_id: "task-s1", status_id: "st-done" }));

      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
      }));
      errSpy.mockRestore();
    });
  });

  describe("P1-9, P1-10 & P2 controller regressions", () => {
    it("TasksController.update does not emit duplicate task.updated on status-only change", async () => {
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            id: "task-300",
            name: "Title",
            description: null,
            status_id: "st-1",
            priority_id: "pr-1",
            phase_id: null,
            start_date: null,
            end_date: null,
            project_id: "proj-300",
            team_id: "team-300",
          }],
        })
        .mockResolvedValueOnce({ rows: [{ res: { members: [] } }] })
        .mockResolvedValueOnce({
          rows: [{
            task: {
              id: "task-300",
              name: "Title",
              project_id: "proj-300",
              old_assignees: [],
              new_assignees: [],
            },
          }],
        });

      const req: any = {
        params: { id: "task-300" },
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-300" },
        body: { name: "Title", status_id: "st-2", project_id: "proj-300" },
      };
      const res = makeRes();

      await TasksController.update(req, res);

      expect(mockedEnqueue).toHaveBeenCalledTimes(1);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
      }));
    });

    it("TaskCommentsController.create includes task_id in data and data.comment", async () => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [{ comment: { id: "c-1", project_id: "proj-1", task_name: "T", team_name: "Team", project_name: "P" } }] }) // create_task_comment
          .mockResolvedValueOnce({ rows: [] }), // COMMIT
        release: jest.fn(),
      };
      (mockedDb as any).connect.mockResolvedValueOnce(mockClient);
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("get_task_assignees")) return { rows: [{ assignees: [] }] };
        if (sql.includes("avatar_url")) return { rows: [{ avatar_url: "" }] };
        if (sql.includes("task_comments")) return { rows: [{ created_at: "2026-12-14T10:00:00.000Z" }] };
        return { rows: [] };
      });

      const req: any = {
        user: { id: "u-1", team_member_id: "tm-1", name: "Alice", team_id: "team-1" },
        body: { task_id: "task-99", content: "Hello", mentions: [], attachments: [] },
      };
      const res = makeRes();
      await TaskCommentsController.create(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_COMMENT_CREATED,
        data: expect.objectContaining({
          task_id: "task-99",
          comment: expect.objectContaining({ id: "c-1", task_id: "task-99" }),
        }),
      }));
    });

    it("ProjectMembersController.acceptProjectInvitationByLink emits project.member_added exactly once", async () => {
      const ProjectMembersController = require("../controllers/project-members-controller").default;
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("validate_invitation_link")) {
          return { rows: [{ is_valid: true, link_id: "link-1", project_id: "proj-1", team_id: "team-1", access_level: "MEMBER" }] };
        }
        if (sql.includes("SELECT EXISTS")) {
          return { rows: [{ exists: true }] };
        }
        if (sql.includes("FROM teams t")) {
          return { rows: [{ id: "u-owner", name: "Owner", team_name: "T", owner_id: "u-owner" }] };
        }
        if (sql.includes("FROM team_members")) {
          return { rows: [{ id: "tm-new" }] };
        }
        if (sql.includes("trial_expire_date") || sql.includes("subscription_type")) {
          return { rows: [{ subscription_type: "SELF_HOSTED", subscription_status: "active" }] };
        }
        if (sql.includes("FROM project_members")) {
          return { rows: [] };
        }
        if (sql.includes("create_project_member")) {
          return { rows: [{ res: { project_id: "proj-1", member: { id: "pm-1" } } }] };
        }
        if (sql.includes("FROM projects")) {
          return { rows: [{ name: "Proj" }] };
        }
        return { rows: [] };
      });

      const req: any = {
        params: { token: "tok-1" },
        user: { id: "u-new" },
        body: { email: "bob@example.com", name: "Bob" },
        ip: "127.0.0.1",
        get: jest.fn(() => "jest"),
      };
      const res = makeRes();
      await ProjectMembersController.acceptProjectInvitationByLink(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockedEnqueue).toHaveBeenCalledTimes(1);
      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.PROJECT_MEMBER_ADDED,
        actor: expect.objectContaining({ user_id: "u-new", name: "Bob" }),
      }));
    });
  });
});
