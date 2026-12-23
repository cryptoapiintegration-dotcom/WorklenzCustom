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
import TaskdependenciesController from "../controllers/task-dependencies-controller";
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_LIST } from "../services/webhooks/webhook-events";
import { WebhookService } from "../services/webhooks/webhook.service";
import { createQuickTaskRecord } from "../shared/create-quick-task-record";
import { on_quick_task } from "../socket.io/commands/on-quick-task";
import { on_task_status_change } from "../socket.io/commands/on-task-status-change";
import { on_task_name_change } from "../socket.io/commands/on-task-name-change";
import { on_quick_assign_or_remove } from "../socket.io/commands/on-quick-assign-or-remove";

/**
 * Completeness matrix for outgoing webhooks (TAS-53): every logical mutation must enqueue
 * exactly one event, with the right type, entity ids and actor, for each transport that
 * exposes the mutation (REST with a session user, REST with a service token, Socket.IO).
 */

const mockedDb = db as unknown as { query: jest.Mock; connect: jest.Mock };
const mockedEnqueue = WebhookService.enqueueEvent as jest.Mock;
const mockedCreateQuickTaskRecord = createQuickTaskRecord as jest.Mock;

const TEAM = "team-1";
const PROJECT = "proj-1";
const ACTOR = { user_id: "u-actor", team_member_id: "tm-actor", name: "Alice" };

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

function makeSocket(userId = "u-actor") {
  return { id: "sock-1", emit: jest.fn(), request: { session: { passport: { user: { id: userId } } } } } as any;
}

/** REST callers: a session user, and a service token whose `req.user` is the token owner. */
const restCallers: Array<{ label: string; extra: Record<string, unknown> }> = [
  { label: "REST session user", extra: {} },
  {
    label: "REST service token",
    extra: { mcpAuth: { connectionId: "st-1", userId: "u-actor", teamId: TEAM, organizationId: "org-1", scopes: ["read", "write"], clientName: "Emplair", isServiceToken: true } },
  },
];

function makeReq(extra: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    user: { id: ACTOR.user_id, team_member_id: ACTOR.team_member_id, name: ACTOR.name, team_id: TEAM },
    params: {},
    body: {},
    ...extra,
    ...overrides,
  } as any;
}

function eventsOfType(type: string) {
  return mockedEnqueue.mock.calls.map(([arg]) => arg).filter((arg) => arg.eventType === type);
}

function expectSingleEvent(type: string) {
  expect(mockedEnqueue).toHaveBeenCalledTimes(1);
  const [event] = mockedEnqueue.mock.calls[0];
  expect(event.eventType).toBe(type);
  return event;
}

const spies: jest.SpyInstance[] = [];
function spy(target: object, method: string) {
  const instance = jest.spyOn(target as any, method as any);
  spies.push(instance);
  return instance;
}

describe("webhook completeness matrix", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedDb.query.mockReset();
    mockedDb.connect.mockReset();
    mockedCreateQuickTaskRecord.mockReset();
    mockedEnqueue.mockReset();
    mockedEnqueue.mockResolvedValue(["del-1"]);
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  describe.each(restCallers)("$label", ({ extra }) => {
    const createdTask = (parent: string | null) => ({
      task: { id: "task-1", name: "New", project_id: PROJECT, parent_task_id: parent },
      assignees: [],
    });

    function mockCreate(parent: string | null) {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ restricted: false }] })
        .mockResolvedValueOnce({ rows: [{ task: createdTask(parent) }] });
    }

    it("task create emits one task.created with actor and null parent_task_id", async () => {
      mockCreate(null);
      const res = makeRes();
      await TasksController.create(makeReq(extra, { body: { name: "New", project_id: PROJECT } }), res);

      expect(res.statusCode).toBe(200);
      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_CREATED);
      expect(event).toMatchObject({ teamId: TEAM, projectId: PROJECT, actor: ACTOR });
      expect(event.data.parent_task_id).toBeNull();
    });

    it("subtask create emits one task.created carrying parent_task_id", async () => {
      mockCreate("parent-1");
      const res = makeRes();
      await TasksController.create(makeReq(extra, { body: { name: "New", project_id: PROJECT, parent_task_id: "parent-1" } }), res);

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_CREATED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data.parent_task_id).toBe("parent-1");
    });

    function mockUpdate(task: Record<string, unknown>) {
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("t.parent_task_id, p.team_id")) {
          return {
            rows: [{
              id: "task-1", name: "Old", description: null, status_id: "st-1", priority_id: "pr-1", phase_id: null,
              start_date: null, end_date: null, project_id: PROJECT, parent_task_id: "parent-1", team_id: TEAM,
            }],
          };
        }
        if (sql.includes("update_task($1)")) {
          return { rows: [{ task: { id: "task-1", project_id: PROJECT, parent_task_id: "parent-1", old_assignees: [], new_assignees: [], ...task } }] };
        }
        return { rows: [] };
      });
    }

    beforeEach(() => {
      spy(TasksController as any, "notifyStatusChange").mockResolvedValue(undefined);
    });

    it("task update (name only) emits exactly one task.updated", async () => {
      mockUpdate({ name: "Renamed" });
      const res = makeRes();
      await TasksController.update(makeReq(extra, { params: { id: "task-1" }, body: { name: "Renamed", project_id: PROJECT } }), res);

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_UPDATED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data.parent_task_id).toBe("parent-1");
      expect(event.changes).toEqual({ name: { old: "Old", new: "Renamed" } });
    });

    it("status change through PUT /tasks/:id emits only task.status_changed", async () => {
      mockUpdate({});
      const res = makeRes();
      await TasksController.update(makeReq(extra, { params: { id: "task-1" }, body: { status_id: "st-2", project_id: PROJECT } }), res);

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_STATUS_CHANGED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", status_id: "st-2", parent_task_id: "parent-1" });
    });

    it("assignee change through PUT /tasks/:id emits only task.assigned", async () => {
      mockUpdate({ old_assignees: [{ team_member_id: "tm-1" }], new_assignees: [{ team_member_id: "tm-1" }, { team_member_id: "tm-2" }] });
      const res = makeRes();
      await TasksController.update(makeReq(extra, { params: { id: "task-1" }, body: { project_id: PROJECT, assignees: ["tm-1", "tm-2"] } }), res);

      expect(eventsOfType(WEBHOOK_EVENTS.TASK_UPDATED)).toHaveLength(0);
      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_ASSIGNED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", parent_task_id: "parent-1" });
    });

    it("one PUT changing status, assignee and name emits one event of each type, never a repeat", async () => {
      mockUpdate({ name: "Renamed", old_assignees: [], new_assignees: [{ team_member_id: "tm-2" }] });
      const res = makeRes();
      await TasksController.update(makeReq(extra, { params: { id: "task-1" }, body: { name: "Renamed", status_id: "st-2", project_id: PROJECT } }), res);

      const types = mockedEnqueue.mock.calls.map(([arg]) => arg.eventType).sort();
      expect(types).toEqual([WEBHOOK_EVENTS.TASK_ASSIGNED, WEBHOOK_EVENTS.TASK_STATUS_CHANGED, WEBHOOK_EVENTS.TASK_UPDATED].sort());
      for (const [event] of mockedEnqueue.mock.calls) expect(event.actor).toEqual(ACTOR);
      // The generic update must not repeat the status or assignees.
      expect(eventsOfType(WEBHOOK_EVENTS.TASK_UPDATED)[0].changes).toEqual({ name: { old: "Old", new: "Renamed" } });
    });

    it("status route PUT /tasks/status/:status_id/:task_id emits one task.status_changed", async () => {
      spy(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValue(true as any);
      spy(TasksController as any, "inTransaction").mockResolvedValue({ change: {}, oldStatusId: "st-1" });
      spy(TasksController as any, "publishStatusChange").mockReturnValue(undefined);
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("task_statuses ts")) return { rows: [{ parent_task_id: "parent-1" }] };
        return { rows: [] };
      });
      const res = makeRes();
      await TasksController.updateStatus(
        makeReq(extra, { params: { status_id: "st-2", task_id: "task-1" }, body: { project_id: PROJECT, from_index: 0, to_index: 0 } }),
        res,
      );

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_STATUS_CHANGED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", status_id: "st-2", parent_task_id: "parent-1" });
    });

    it("comment create emits one task.comment_created", async () => {
      const client = {
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [{ comment: { id: "c-1", project_id: PROJECT, task_name: "T", team_name: "Team", project_name: "P" } }] })
          .mockResolvedValueOnce({ rows: [] }),
        release: jest.fn(),
      };
      mockedDb.connect.mockResolvedValueOnce(client);
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("get_task_assignees")) return { rows: [{ assignees: [] }] };
        if (sql.includes("avatar_url")) return { rows: [{ avatar_url: "" }] };
        if (sql.includes("task_comments")) return { rows: [{ created_at: "2026-12-14T10:00:00.000Z" }] };
        return { rows: [] };
      });
      const res = makeRes();
      await TaskCommentsController.create(makeReq(extra, { body: { task_id: "task-1", content: "Hello", mentions: [], attachments: [] } }), res);

      expect(res.statusCode).toBe(200);
      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_COMMENT_CREATED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", comment: expect.objectContaining({ id: "c-1" }) });
    });

    describe("dependencies", () => {
      const dependency = { id: "dep-1", task_id: "task-1", related_task_id: "task-2", dependency_type: "blocked_by" };

      function mockDependencyDb(rows: { created?: unknown[]; deleted?: unknown[] }) {
        mockedDb.query.mockImplementation(async (sql: string) => {
          if (sql.includes("insert_task_dependency")) return { rows: [] };
          if (sql.includes("FROM task_dependencies") && sql.includes("related_task_id = $2")) return { rows: rows.created ?? [] };
          if (sql.includes("DELETE FROM task_dependencies")) return { rows: rows.deleted ?? [] };
          if (sql.includes("FROM projects p") || sql.includes("INNER JOIN projects p")) {
            return { rows: [{ id: "task-1", project_id: PROJECT, team_id: TEAM, name: "T", status_id: "st-1", parent_task_id: "parent-1" }] };
          }
          return { rows: [] };
        });
      }

      it("dependency create emits one task.dependency_created", async () => {
        mockDependencyDb({ created: [dependency] });
        const res = makeRes();
        await TaskdependenciesController.saveTaskDependency(
          makeReq(extra, { body: { task_id: "task-1", related_task_id: "task-2", dependency_type: "blocked_by" } }),
          res,
        );

        expect(res.statusCode).toBe(200);
        const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED);
        expect(event).toMatchObject({ teamId: TEAM, projectId: PROJECT, actor: ACTOR });
        expect(event.data).toEqual({
          dependency_id: "dep-1",
          task_id: "task-1",
          related_task_id: "task-2",
          dependency_type: "blocked_by",
          parent_task_id: "parent-1",
        });
      });

      it("dependency delete emits one task.dependency_deleted", async () => {
        mockDependencyDb({ deleted: [dependency] });
        const res = makeRes();
        await TaskdependenciesController.deleteById(makeReq(extra, { params: { id: "dep-1" } }), res);

        expect(res.statusCode).toBe(200);
        const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED);
        expect(event.actor).toEqual(ACTOR);
        expect(event.data).toMatchObject({ dependency_id: "dep-1", task_id: "task-1", related_task_id: "task-2", dependency_type: "blocked_by" });
      });

      it("dependency delete that matches no row emits nothing", async () => {
        mockDependencyDb({ deleted: [] });
        const res = makeRes();
        await TaskdependenciesController.deleteById(makeReq(extra, { params: { id: "missing" } }), res);

        expect(res.statusCode).toBe(200);
        expect(mockedEnqueue).not.toHaveBeenCalled();
      });
    });
  });

  describe("Socket.IO", () => {
    beforeEach(() => {
      mockedDb.query.mockImplementation(async (sql: string) => {
        if (sql.includes("get_task_complete_info")) return { rows: [{ res: { total_completed: 0, total_tasks: 0 } }] };
        if (sql.includes("get_task_complete_ratio")) return { rows: [{ ratio: { ratio: 0, total_completed: 0, total_tasks: 0 } }] };
        if (sql.includes("FROM users u")) return { rows: [{ user_id: ACTOR.user_id, team_member_id: ACTOR.team_member_id, name: ACTOR.name }] };
        if (sql.includes("SELECT name FROM users")) return { rows: [{ name: ACTOR.name }] };
        if (sql.includes("SELECT team_id FROM projects")) return { rows: [{ team_id: TEAM }] };
        if (sql.includes("SELECT project_id, parent_task_id FROM tasks")) return { rows: [{ project_id: PROJECT, parent_task_id: "parent-1" }] };
        if (sql.includes("tasks.project_id, tasks.parent_task_id, projects.team_id")) {
          return { rows: [{ project_id: PROJECT, parent_task_id: "parent-1", team_id: TEAM }] };
        }
        if (sql.includes("FROM tasks t") && sql.includes("t.parent_task_id")) {
          return { rows: [{ id: "task-1", project_id: PROJECT, team_id: TEAM, name: "T", status_id: "st-1", parent_task_id: "parent-1" }] };
        }
        if (sql.includes("handle_on_task_status_change")) {
          return { rows: [{ res: { color_code: "#fff", members: [], project_id: PROJECT, status_category: { is_done: false } } }] };
        }
        if (sql.includes("handle_task_name_change")) return { rows: [{ response: { name: "Renamed", project_id: PROJECT, members: [] } }] };
        if (sql.includes("create_task_assignee")) return { rows: [{ data: { user_id: "u-2", team_id: TEAM } }] };
        if (sql.includes("get_task_assignees")) return { rows: [{ assignees: [{ team_member_id: "tm-2", name: "Bob" }] }] };
        if (sql.includes("get_team_members")) return { rows: [{ members: [] }] };
        return { rows: [] };
      });
    });

    it("task create (quick task) emits one task.created with the socket user as actor", async () => {
      mockedCreateQuickTaskRecord.mockResolvedValueOnce({
        rows: [{ task: { id: "qt-1", name: "Quick", project_id: PROJECT, team_id: TEAM, status: "st-1", sub_tasks_count: 0 } }],
      });
      await on_quick_task({} as any, makeSocket(), JSON.stringify({ name: "Quick", project_id: PROJECT }));

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_CREATED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data.parent_task_id).toBeNull();
    });

    it("subtask create (quick task) emits one task.created carrying parent_task_id", async () => {
      mockedCreateQuickTaskRecord.mockResolvedValueOnce({
        rows: [{ task: { id: "qt-2", name: "Sub", project_id: PROJECT, team_id: TEAM, status: "st-1", sub_tasks_count: 0, parent_task_id: "parent-1" } }],
      });
      await on_quick_task({} as any, makeSocket(), JSON.stringify({ name: "Sub", project_id: PROJECT, parent_task_id: "parent-1" }));

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_CREATED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data.parent_task_id).toBe("parent-1");
    });

    it("task update (name) emits one task.updated with the socket user as actor", async () => {
      await on_task_name_change({} as any, makeSocket(), JSON.stringify({ task_id: "task-1", name: "Renamed" }));

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_UPDATED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", parent_task_id: "parent-1" });
    });

    it("status change emits one task.status_changed with the socket user as actor", async () => {
      spy(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValue(true as any);
      spy(TasksControllerV2, "getTaskCompleteRatio").mockResolvedValue({ ratio: 0, total_completed: 0, total_tasks: 0 } as any);
      await on_task_status_change({} as any, makeSocket(), JSON.stringify({ task_id: "task-1", status_id: "st-done" }));

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_STATUS_CHANGED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", status_id: "st-done", parent_task_id: "parent-1" });
    });

    it("assignee change emits one task.assigned with the socket user, not the assignee, as actor", async () => {
      await on_quick_assign_or_remove({} as any, makeSocket(), JSON.stringify({ task_id: "task-1", team_member_id: "tm-2", mode: 0 }));

      const event = expectSingleEvent(WEBHOOK_EVENTS.TASK_ASSIGNED);
      expect(event.actor).toEqual(ACTOR);
      expect(event.data).toMatchObject({ task_id: "task-1", team_member_id: "tm-2", action: "assign", parent_task_id: "parent-1" });
    });
  });

  describe("event registry", () => {
    it("lists the dependency events so subscriptions can select them", () => {
      const listed = WEBHOOK_EVENT_LIST.map((descriptor) => descriptor.event);
      expect(listed).toEqual(expect.arrayContaining([WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED, WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED]));
      expect(new Set(listed).size).toBe(listed.length);
      expect(WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED).toBe("task.dependency_created");
      expect(WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED).toBe("task.dependency_deleted");
    });
  });
});
