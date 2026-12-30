import fs from "fs";
import path from "path";

const mockClient = {
  query: jest.fn(),
  release: jest.fn(),
};

jest.mock("../services/notifications/task-event-notifications.service");
jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(async () => mockClient),
    pool: { connect: jest.fn() },
  },
}));

jest.mock("../services/webhooks/webhook.service", () => ({
  WebhookService: {
    enqueueEvent: jest.fn().mockResolvedValue(["del-1"]),
  },
}));

jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: {
    createNotification: jest.fn(),
  },
}));

jest.mock("../services/external-notifications.service", () => ({
  ExternalNotificationsService: {
    sendExternalNotifications: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock("../services/activity-logs/activity-logs.service", () => ({
  getTaskDetails: jest.fn().mockResolvedValue({ name: "Task", status_id: "st-old" }),
  logProgressChange: jest.fn(),
  logStatusChange: jest.fn(),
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
  verifyNonGuestTaskAccessSocket: jest.fn().mockResolvedValue(true),
  logUnauthorizedSocketAccess: jest.fn(),
}));

jest.mock("../shared/assignee-task-scope", () => ({
  resolveAssigneeTaskScope: jest.fn().mockResolvedValue({ applyFilter: false, teamMemberId: null }),
  buildAssigneeScopeFilter: jest.fn(() => ({ clause: "", params: [] })),
  buildAssigneeScopeReadonlyExpression: jest.fn(() => "FALSE"),
  buildAssigneeScopedProgressExpression: jest.fn(() => "0"),
}));

jest.mock("../shared/io", () => ({
  IO: {
    getInstance: jest.fn(() => null),
    emitToProjectRoom: jest.fn(),
  },
}));

import db from "../config/db";
import TaskStatusesController from "../controllers/task-statuses-controller";
import TeamDefaultStatusesController from "../controllers/team-default-statuses-controller";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WebhookService } from "../services/webhooks/webhook.service";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";
import { autoAdvanceToNextPhase } from "../shared/phase-auto-advance";
import { on_task_status_change } from "../socket.io/commands/on-task-status-change";
import { getTask } from "../mcp/tools/get-task";
import { listProjectTasks } from "../mcp/tools/list-project-tasks";
import { createTask } from "../mcp/tools/create-task";
import { updateTaskStatus } from "../mcp/tools/update-task-status";

const mockedDb = db as unknown as {
  query: jest.Mock;
};
const mockedEnqueue = WebhookService.enqueueEvent as jest.Mock;
const mockedAutoAdvance = autoAdvanceToNextPhase as jest.Mock;

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status: jest.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    send: jest.fn((payload: unknown) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
}

function makeSocket(userId = "user-1") {
  return {
    id: "sock-1",
    emit: jest.fn(),
    to: jest.fn(() => ({ emit: jest.fn() })),
    request: {
      session: {
        passport: {
          user: { id: userId },
        },
      },
    },
  } as any;
}

describe("Cancelled & Closed statuses (PR 1)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedDb.query.mockReset();
    mockedDb.query.mockResolvedValue({ rows: [], rowCount: 0 });
    mockClient.query.mockReset();
    mockClient.query.mockResolvedValue({ rows: [], rowCount: 0 });
    mockedEnqueue.mockResolvedValue(["del-1"]);
  });

  describe("Migration & SQL schema definitions", () => {
    it("migration 1797400000000 defines Cancelled category, is_closed columns, 9-status defaults, and updated functions", () => {
      const migrationPath = path.resolve(
        __dirname,
        "../../database/pg-migrations/1797400000000_add_cancelled_closed_statuses.js"
      );
      const sql = fs.readFileSync(migrationPath, "utf8");
      expect(sql).toContain("is_cancelled");
      expect(sql).toContain("is_closed");
      expect(sql).toContain("'Closed'");
      expect(sql).toContain("'Cancelled'");
      expect(sql).toContain("complete_account_setup");
      expect(sql).toContain("create_project");
      expect(sql).toContain("is_overdue");
      expect(sql).toContain("is_overdue_for_date");
      expect(sql).toContain("move_tasks_and_delete_status");
      expect(sql).toContain("get_project_overview_data");
      expect(sql).toContain("handle_on_task_status_change");
      expect(sql).toContain("can_update_task");
    });

    it("base SQL files include is_cancelled, is_closed, and updated view/functions", () => {
      const tablesSql = fs.readFileSync(path.resolve(__dirname, "../../database/sql/1_tables.sql"), "utf8");
      const dmlSql = fs.readFileSync(path.resolve(__dirname, "../../database/sql/2_dml.sql"), "utf8");
      const viewsSql = fs.readFileSync(path.resolve(__dirname, "../../database/sql/3_views.sql"), "utf8");

      expect(tablesSql).toContain("is_cancelled    BOOLEAN DEFAULT FALSE");
      expect(tablesSql).toContain("is_closed   BOOLEAN DEFAULT FALSE");
      expect(dmlSql).toContain("'Cancelled'");
      expect(viewsSql).toContain("is_cancelled");
      expect(viewsSql).toContain("is_closed");
    });
  });

  describe("TaskStatusesController & TeamDefaultStatusesController (0+ Cancelled, is_closed)", () => {
    it("TaskStatusesController.updateCategory allows moving the last Cancelled status out", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ count: "1", is_cancelled: true }] }) // hasMoreCategories
        .mockResolvedValueOnce({ rows: [{ color_code: "#10b981", is_closed: false }] }); // UPDATE

      const res = makeRes();
      await TaskStatusesController.updateCategory(
        {
          params: { id: "st-1" },
          query: { current_project_id: "proj-1" },
          body: { category_id: "cat-done", is_closed: false },
        } as any,
        res
      );

      expect(res.statusCode).toBe(200);
      expect(res.body.done).toBe(true);
    });

    it("TeamDefaultStatusesController.deleteById allows deleting the last Cancelled status", async () => {
      const TEAM_ID = "11111111-1111-1111-1111-111111111111";
      const STATUS_ID = "22222222-2222-2222-2222-222222222222";
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 9 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ category_id: "cat-cancelled", is_cancelled: true }] }) // currentRes
        .mockResolvedValueOnce({ rows: [] }) // DELETE
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = makeRes();
      await TeamDefaultStatusesController.deleteById(
        { user: { team_id: TEAM_ID }, params: { id: STATUS_ID } } as any,
        res
      );

      expect(res.statusCode).toBe(200);
      expect(res.body.done).toBe(true);
      expect(res.body.body).toEqual({ id: STATUS_ID });
    });
  });

  describe("TasksControllerV2: include_closed filter & dependencies", () => {
    it("getQuery hides is_closed and is_cancelled by default and reveals them when include_closed=true", () => {
      const userId = "22222222-2222-4222-8222-222222222222";
      const projectId = "11111111-1111-4111-8111-111111111111";

      const defaultRes = (TasksControllerV2 as any).getQuery(userId, { group: "status" }, projectId);
      expect(defaultRes.query).toContain("ts_ic.is_closed IS TRUE OR stsc_ic.is_cancelled IS TRUE");

      const includedRes = (TasksControllerV2 as any).getQuery(
        userId,
        { group: "status", include_closed: "true" },
        projectId
      );
      expect(includedRes.query).toContain("WITH RECURSIVE");
      expect(includedRes.query).not.toContain("ts_ic.is_closed IS TRUE OR stsc_ic.is_cancelled IS TRUE");

      const statusFilteredRes = (TasksControllerV2 as any).getQuery(
        userId,
        { group: "status", statuses: "33333333-3333-4333-8333-333333333333" },
        projectId
      );
      expect(statusFilteredRes.query).not.toContain("ts_ic.is_closed IS TRUE OR stsc_ic.is_cancelled IS TRUE");
    });

    it("checkForCompletedDependencies treats Cancelled as non-blocking", async () => {
      mockedDb.query.mockResolvedValueOnce({ rows: [{ can_continue: true }] });
      const result = await TasksControllerV2.checkForCompletedDependencies("task-1", "st-done");
      expect(result).toBe(true);
      const sql = String(mockedDb.query.mock.calls[0][0]);
      expect(sql).toContain("is_done IS TRUE OR is_cancelled IS TRUE");
    });
  });

  describe("phase-auto-advance: Done triggers, Closed & Cancelled do not", () => {
    it("triggers autoAdvanceToNextPhase for Done (is_done && !is_closed)", async () => {
      jest.spyOn(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValueOnce(true as any);
      jest.spyOn(TasksControllerV2, "getTaskCompleteRatio").mockResolvedValueOnce({ ratio: 100, total_completed: 1, total_tasks: 1 });
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            res: {
              color_code: "#10b981",
              color_code_dark: "#10b981",
              members: [],
              status_category: { is_todo: false, is_doing: false, is_done: true, is_cancelled: false, is_closed: false },
            },
          }],
        }) // handle_on_task_status_change
        .mockResolvedValueOnce({ rows: [{ progress_value: 100, manual_progress: true }] }) // progress
        .mockResolvedValueOnce({ rows: [{ name: "Done" }] }) // status name
        .mockResolvedValueOnce({ rows: [{ project_id: "proj-1" }] }) // project_id
        .mockResolvedValueOnce({ rows: [{ name: "Alice" }] }) // user name
        .mockResolvedValueOnce({ rows: [{ team_id: "team-1" }] }) // resolveTeamIdByProject
        .mockResolvedValueOnce({ rows: [{ user_id: "user-1", name: "Alice", team_member_id: "tm-1" }] }) // actor
        .mockResolvedValueOnce({ rows: [] }); // resolveStatusMetadata

      await on_task_status_change({} as any, makeSocket(), JSON.stringify({ task_id: "task-1", status_id: "st-done" }));
      expect(mockedAutoAdvance).toHaveBeenCalledTimes(1);
    });

    it("does NOT trigger autoAdvanceToNextPhase for Closed (is_done && is_closed)", async () => {
      jest.spyOn(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValueOnce(true as any);
      jest.spyOn(TasksControllerV2, "getTaskCompleteRatio").mockResolvedValueOnce({ ratio: 100, total_completed: 1, total_tasks: 1 });
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            res: {
              color_code: "#059669",
              color_code_dark: "#059669",
              members: [],
              status_category: { is_todo: false, is_doing: false, is_done: true, is_cancelled: false, is_closed: true },
            },
          }],
        })
        .mockResolvedValueOnce({ rows: [{ progress_value: 100, manual_progress: true }] })
        .mockResolvedValueOnce({ rows: [{ name: "Closed" }] })
        .mockResolvedValueOnce({ rows: [{ project_id: "proj-1" }] })
        .mockResolvedValueOnce({ rows: [{ name: "Alice" }] })
        .mockResolvedValueOnce({ rows: [{ team_id: "team-1" }] })
        .mockResolvedValueOnce({ rows: [{ user_id: "user-1", name: "Alice", team_member_id: "tm-1" }] })
        .mockResolvedValueOnce({ rows: [] });

      await on_task_status_change({} as any, makeSocket(), JSON.stringify({ task_id: "task-1", status_id: "st-closed" }));
      expect(mockedAutoAdvance).not.toHaveBeenCalled();
    });

    it("does NOT trigger autoAdvanceToNextPhase for Cancelled", async () => {
      jest.spyOn(TasksControllerV2, "checkForCompletedDependencies").mockResolvedValueOnce(true as any);
      jest.spyOn(TasksControllerV2, "getTaskCompleteRatio").mockResolvedValueOnce({ ratio: 0, total_completed: 0, total_tasks: 1 });
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            res: {
              color_code: "#6b7280",
              color_code_dark: "#6b7280",
              members: [],
              status_category: { is_todo: false, is_doing: false, is_done: false, is_cancelled: true, is_closed: false },
            },
          }],
        })
        .mockResolvedValueOnce({ rows: [] }) // reset manual_progress
        .mockResolvedValueOnce({ rows: [{ name: "Cancelled" }] })
        .mockResolvedValueOnce({ rows: [{ project_id: "proj-1" }] })
        .mockResolvedValueOnce({ rows: [{ name: "Alice" }] })
        .mockResolvedValueOnce({ rows: [{ team_id: "team-1" }] })
        .mockResolvedValueOnce({ rows: [{ user_id: "user-1", name: "Alice", team_member_id: "tm-1" }] })
        .mockResolvedValueOnce({ rows: [] });

      await on_task_status_change({} as any, makeSocket(), JSON.stringify({ task_id: "task-1", status_id: "st-cancelled" }));
      expect(mockedAutoAdvance).not.toHaveBeenCalled();
    });
  });

  describe("DomainEventEmitter (task.status_changed)", () => {
    it("additively enriches task.status_changed with is_cancelled and is_closed while preserving old fields", async () => {
      mockedDb.query.mockResolvedValueOnce({
        rows: [{
          status_name: "Cancelled",
          is_todo: false,
          is_doing: false,
          is_done: false,
          is_cancelled: true,
          is_closed: false,
        }],
      });

      await DomainEventEmitter.emit({
        teamId: "team-1",
        projectId: "proj-1",
        eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
        data: { task_id: "task-1", project_id: "proj-1", status_id: "st-cancelled" },
        changes: { status_id: { old: "st-todo", new: "st-cancelled" } },
      });

      expect(mockedEnqueue).toHaveBeenCalledWith(expect.objectContaining({
        eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
        data: expect.objectContaining({
          task_id: "task-1",
          project_id: "proj-1",
          status_id: "st-cancelled",
          status_name: "Cancelled",
          is_todo: false,
          is_doing: false,
          is_done: false,
          is_cancelled: true,
          is_closed: false,
          status_category: {
            is_todo: false,
            is_doing: false,
            is_done: false,
            is_cancelled: true,
            is_closed: false,
          },
        }),
      }));
    });

    it("resolveStatusMetadata logs error and returns null on DB failure", async () => {
      const errSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
      mockedDb.query.mockRejectedValueOnce(new Error("db error"));

      const meta = await DomainEventEmitter.resolveStatusMetadata("st-err");
      expect(meta).toBeNull();
      expect(errSpy).toHaveBeenCalled();
      errSpy.mockRestore();
    });
  });

  describe("MCP tools backward compatibility + is_cancelled/is_closed", () => {
    const TASK_ID = "11111111-1111-4111-8111-111111111111";
    const PROJ_ID = "22222222-2222-4222-8222-222222222222";
    const ST_CLOSED = "33333333-3333-4333-8333-333333333333";
    const ST_CANCELLED = "44444444-4444-4444-8444-444444444444";

    it("get_task preserves old fields and adds is_cancelled/is_closed", async () => {
      const api: any = {
        get: jest.fn(async (url: string) => {
          if (url === "/api/v1/tasks/info") {
            return {
              task: { id: TASK_ID, name: "T1", task_no: 1, project_id: PROJ_ID, status_id: ST_CLOSED, labels: [], sub_tasks_count: 0, done: true },
              priorities: [],
            };
          }
          if (url === "/api/v1/statuses") {
            return [{ id: ST_CLOSED, name: "Closed", category_name: "Done", is_todo: false, is_doing: false, is_done: true, is_cancelled: false, is_closed: true }];
          }
          return [];
        }),
      };

      const res = await getTask.run({ api } as any, { task_id: TASK_ID, project_id: PROJ_ID });
      const data = res.data as Record<string, any>;
      expect(data.completed).toBe(true);
      expect(data.is_closed).toBe(true);
      expect(data.is_cancelled).toBe(false);
      expect(data.status.is_done).toBe(true);
      expect(data.status.is_closed).toBe(true);
      expect(data.status.is_cancelled).toBe(false);
    });

    it("list_project_tasks passes include_closed and returns done, is_cancelled, is_closed", async () => {
      const api: any = {
        get: jest.fn(async (url: string) => {
          if (url === "/api/v1/statuses") {
            return [{ id: ST_CANCELLED, name: "Cancelled", is_cancelled: true, is_closed: false }];
          }
          return [{
            id: ST_CANCELLED,
            name: "Cancelled",
            tasks: [{ id: TASK_ID, name: "Dropped", status: ST_CANCELLED, done: false, status_category: { is_cancelled: true, is_closed: false } }],
          }];
        }),
      };

      const res = await listProjectTasks.run({ api } as any, { project_id: PROJ_ID, include_closed: true });
      const data = res.data as Record<string, any>;
      expect(api.get).toHaveBeenCalledWith(`/api/v1/tasks/list/v2/${PROJ_ID}`, expect.objectContaining({ include_closed: "true" }));
      expect((data.tasks as any[])[0]).toMatchObject({
        id: TASK_ID,
        done: false,
        is_cancelled: true,
        is_closed: false,
      });
    });

    it("create_task skips Cancelled when picking default status and returns additive flags", async () => {
      const api: any = {
        get: jest.fn(async () => [
          { id: ST_CANCELLED, name: "Cancelled", category_name: "Cancelled", is_todo: false, is_doing: false, is_done: false, is_cancelled: true, is_closed: false },
          { id: ST_CLOSED, name: "In Progress", category_name: "Doing", is_todo: false, is_doing: true, is_done: false, is_cancelled: false, is_closed: false },
        ]),
        post: jest.fn(async () => ({ task: { id: TASK_ID, name: "New Task" } })),
      };

      const res = await createTask.run({ api } as any, { project_id: PROJ_ID, name: "New Task" });
      const data = res.data as Record<string, any>;
      expect(data.status).toBe("In Progress");
      expect(data.is_cancelled).toBe(false);
      expect(data.is_closed).toBe(false);
    });

    it("update_task_status returns new_status, is_done, is_cancelled, is_closed", async () => {
      const api: any = {
        get: jest.fn(async (url: string) => {
          if (url === "/api/v1/tasks/info") return { task: { id: TASK_ID, project_id: PROJ_ID } };
          if (url === "/api/v1/statuses") {
            return [{ id: ST_CANCELLED, name: "Cancelled", category_name: "Cancelled", is_todo: false, is_doing: false, is_done: false, is_cancelled: true, is_closed: false }];
          }
          return [];
        }),
        put: jest.fn(async () => ({})),
      };

      const res = await updateTaskStatus.run({ api } as any, { task_id: TASK_ID, project_id: PROJ_ID, status: "cancelled" });
      expect(res.data).toMatchObject({
        task_id: TASK_ID,
        new_status: "Cancelled",
        new_status_id: ST_CANCELLED,
        is_done: false,
        is_cancelled: true,
        is_closed: false,
      });
    });
  });
});
