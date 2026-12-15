jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
    pool: {
      connect: jest.fn(),
    },
  },
}));

jest.mock("../middlewares/verify-project-access", () => ({
  userHasProjectAccessInTeam: jest.fn(),
}));

jest.mock("../services/activity-logging.service", () => ({
  ActivityLoggingService: {
    logTaskActivity: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock("../services/webhooks/domain-event-emitter", () => ({
  DomainEventEmitter: {
    buildActorFromRequest: jest.fn((req: any) =>
      req?.user
        ? {
            user_id: req.user.id ?? null,
            team_member_id: req.user.team_member_id ?? null,
            name: req.user.name ?? null,
          }
        : null
    ),
    resolveTaskContext: jest.fn(),
    emit: jest.fn().mockResolvedValue(["deliv-1"]),
  },
}));

jest.mock("../shared/assignee-task-scope", () => {
  const actual = jest.requireActual("../shared/assignee-task-scope");
  return {
    ...actual,
    canUserAccessTaskDetail: jest.fn().mockResolvedValue(true),
    canUserEditTask: jest.fn().mockResolvedValue(true),
    isAssigneeScopeReadonlyForTask: jest.fn().mockResolvedValue(false),
    resolveAssigneeTaskScope: jest.fn().mockResolvedValue({
      applyFilter: false,
      teamMemberId: null,
      isAdminOrOwner: true,
      isTeamLead: false,
    }),
  };
});

jest.mock("../shared/project-role-permissions", () => ({
  checkProjectRolePermission: jest.fn().mockResolvedValue({ allowed: true }),
  checkTaskRolePermission: jest.fn().mockResolvedValue({ allowed: true }),
}));

import express from "express";
import http from "node:http";
import db from "../config/db";
import ProjectsController from "../controllers/projects-controller";
import SubTasksController from "../controllers/sub-tasks-controller";
import TaskChecklistsController from "../controllers/task-checklists-controller";
import TasksController from "../controllers/tasks-controller";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import taskChecklistsApiRouter from "../routes/apis/task-checklists-api-router";
import { findMcpRoute } from "../mcp/route-allowlist";
import { userHasProjectAccessInTeam } from "../middlewares/verify-project-access";
import {
  verifyTaskAccessViaChecklist,
  verifyTaskAccessViaChecklistItem,
} from "../middlewares/verify-task-access";
import { ActivityLoggingService } from "../services/activity-logging.service";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { isValidWebhookEvent, WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";
import { canUserEditTask } from "../shared/assignee-task-scope";
import { checkTaskRolePermission } from "../shared/project-role-permissions";

const mockedDb = db as unknown as {
  query: jest.Mock;
  connect: jest.Mock;
  pool: { connect: jest.Mock };
};
const mockedUserHasProjectAccessInTeam = userHasProjectAccessInTeam as jest.Mock;
const mockedResolveTaskContext = DomainEventEmitter.resolveTaskContext as jest.Mock;
const mockedEmit = DomainEventEmitter.emit as jest.Mock;
const mockedLogTaskActivity = ActivityLoggingService.logTaskActivity as jest.Mock;
const mockedCanUserEditTask = canUserEditTask as jest.Mock;
const mockedCheckTaskRolePermission = checkTaskRolePermission as jest.Mock;

const TASK_ID = "11111111-1111-4111-8111-111111111111";
const CHECKLIST_ID = "22222222-2222-4222-8222-222222222222";
const CHECKLIST_ID_2 = "22222222-2222-4222-8222-222222222223";
const ITEM_ID = "33333333-3333-4333-8333-333333333333";
const ITEM_ID_2 = "33333333-3333-4333-8333-333333333334";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const ASSIGNEE_ID = "55555555-5555-4555-8555-555555555555";
const TEAM_ID = "66666666-6666-4666-8666-666666666666";
const PROJECT_ID = "77777777-7777-4777-8777-777777777777";

function createMockRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("TaskChecklistsController & Checklist Subsystems", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedResolveTaskContext.mockResolvedValue({
      id: TASK_ID,
      team_id: TEAM_ID,
      project_id: PROJECT_ID,
      name: "Test task",
      status_id: null,
      parent_task_id: null,
    });
    mockedCheckTaskRolePermission.mockResolvedValue({ allowed: true });
    mockedCanUserEditTask.mockResolvedValue(true);
    mockedUserHasProjectAccessInTeam.mockResolvedValue(true);
  });

  describe("webhook events & MCP route allowlist", () => {
    it("registers all 6 checklist webhook events", () => {
      const expected = [
        "task.checklist_created",
        "task.checklist_updated",
        "task.checklist_deleted",
        "task.checklist_item_created",
        "task.checklist_item_updated",
        "task.checklist_item_deleted",
      ];
      for (const evt of expected) {
        expect(Object.values(WEBHOOK_EVENTS)).toContain(evt);
        expect(isValidWebhookEvent(evt)).toBe(true);
      }
    });

    it("authorizes /api/v1/task-checklists routes in MCP allowlist with read/write scopes", () => {
      expect(findMcpRoute("GET", `/api/v1/task-checklists/${TASK_ID}`)?.scope).toBe("read");
      expect(findMcpRoute("POST", "/api/v1/task-checklists")?.scope).toBe("write");
      expect(findMcpRoute("PUT", "/api/v1/task-checklists/reorder")?.scope).toBe("write");
      expect(findMcpRoute("PUT", `/api/v1/task-checklists/${CHECKLIST_ID}`)?.scope).toBe("write");
      expect(findMcpRoute("PATCH", `/api/v1/task-checklists/${CHECKLIST_ID}`)?.scope).toBe("write");
      expect(findMcpRoute("DELETE", `/api/v1/task-checklists/${CHECKLIST_ID}`)?.scope).toBe("write");
      expect(findMcpRoute("POST", `/api/v1/task-checklists/${CHECKLIST_ID}/items`)?.scope).toBe("write");
      expect(findMcpRoute("PUT", `/api/v1/task-checklists/${CHECKLIST_ID}/items/reorder`)?.scope).toBe("write");
      expect(findMcpRoute("PUT", `/api/v1/task-checklists/items/${ITEM_ID}`)?.scope).toBe("write");
      expect(findMcpRoute("PATCH", `/api/v1/task-checklists/items/${ITEM_ID}`)?.scope).toBe("write");
      expect(findMcpRoute("DELETE", `/api/v1/task-checklists/items/${ITEM_ID}`)?.scope).toBe("write");
      expect(findMcpRoute("GET", "/api/v1/task-checklists/not-a-uuid")).toBeNull();
    });
  });

  describe("verifyTaskAccessViaChecklist & verifyTaskAccessViaChecklistItem", () => {
    it("allows valid non-guest editor via checklist and passes project team context to canUserEditTask", async () => {
      const OTHER_TEAM_ID = "88888888-8888-4888-8888-888888888888";
      mockedDb.query
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ task_id: TASK_ID, project_id: PROJECT_ID, project_team_id: OTHER_TEAM_ID }],
        })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ id: "tm-other", owner: false, admin_role: false, name: "Member", is_guest: false }],
        });
      const req: any = {
        method: "PUT",
        params: { id: CHECKLIST_ID },
        user: { id: USER_ID, team_id: TEAM_ID, owner: true, is_admin: true, role_name: "Owner" },
      };
      const res = createMockRes();
      const next = jest.fn();

      await verifyTaskAccessViaChecklist("params", "id")(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(mockedCanUserEditTask).toHaveBeenCalledWith(
        USER_ID,
        TASK_ID,
        expect.objectContaining({
          team_id: OTHER_TEAM_ID,
          team_member_id: "tm-other",
          owner: false,
          is_admin: false,
          role_name: "Member",
        })
      );
    });

    it("returns 400 on invalid UUID in checklistId or itemId without querying DB", async () => {
      const reqChecklist: any = {
        method: "PUT",
        params: { id: "not-a-uuid" },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const resChecklist = createMockRes();
      const nextChecklist = jest.fn();

      await verifyTaskAccessViaChecklist("params", "id")(reqChecklist, resChecklist, nextChecklist);
      expect(resChecklist.status).toHaveBeenCalledWith(400);
      expect(nextChecklist).not.toHaveBeenCalled();

      const reqItem: any = {
        method: "DELETE",
        params: { itemId: "bad-id" },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const resItem = createMockRes();
      const nextItem = jest.fn();

      await verifyTaskAccessViaChecklistItem("params", "itemId")(reqItem, resItem, nextItem);
      expect(resItem.status).toHaveBeenCalledWith(400);
      expect(nextItem).not.toHaveBeenCalled();
      expect(mockedDb.query).not.toHaveBeenCalled();
    });

    it("denies access when checklist is not accessible or guest", async () => {
      mockedDb.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      const req: any = {
        method: "DELETE",
        params: { id: CHECKLIST_ID },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      const next = jest.fn();

      await verifyTaskAccessViaChecklist("params", "id")(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it("denies mutation when EDIT_TASKS permission is missing", async () => {
      mockedDb.query
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ task_id: TASK_ID, project_id: PROJECT_ID, project_team_id: TEAM_ID }],
        })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ id: "tm-1", owner: false, admin_role: false, name: "Member", is_guest: false }],
        });
      mockedCheckTaskRolePermission
        .mockResolvedValueOnce({ allowed: true }) // VIEW_PROJECT
        .mockResolvedValueOnce({ allowed: false }); // EDIT_TASKS
      const req: any = {
        method: "PUT",
        params: { itemId: ITEM_ID },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      const next = jest.fn();

      await verifyTaskAccessViaChecklistItem("params", "itemId")(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it("denies mutation when assignee-scope is readonly", async () => {
      mockedDb.query
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ task_id: TASK_ID, project_id: PROJECT_ID, project_team_id: TEAM_ID }],
        })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ id: "tm-1", owner: false, admin_role: false, name: "Member", is_guest: false }],
        });
      mockedCanUserEditTask.mockResolvedValueOnce(false);
      const req: any = {
        method: "DELETE",
        params: { itemId: ITEM_ID },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      const next = jest.fn();

      await verifyTaskAccessViaChecklistItem("params", "itemId")(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });
  });

  describe("CRUD & domain events", () => {
    it("getByTaskId builds 1-level nested items and counts", async () => {
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [
            { id: CHECKLIST_ID, task_id: TASK_ID, name: "Launch", sort_order: 0 },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              id: ITEM_ID,
              checklist_id: CHECKLIST_ID,
              task_id: TASK_ID,
              parent_item_id: null,
              title: "Parent",
              resolved: true,
              assignee_id: null,
              sort_order: 0,
            },
            {
              id: ITEM_ID_2,
              checklist_id: CHECKLIST_ID,
              task_id: TASK_ID,
              parent_item_id: ITEM_ID,
              title: "Child",
              resolved: false,
              assignee_id: ASSIGNEE_ID,
              assignee_name: "Alice",
              sort_order: 0,
            },
          ],
        });

      const req: any = { params: { taskId: TASK_ID }, user: { id: USER_ID, team_id: TEAM_ID } };
      const res = createMockRes();
      await TaskChecklistsController.getByTaskId(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const payload = res.send.mock.calls[0][0];
      expect(payload.body).toHaveLength(1);
      expect(payload.body[0].items_count).toBe(2);
      expect(payload.body[0].resolved_count).toBe(1);
      expect(payload.body[0].items[0].sub_items).toHaveLength(1);
      expect(payload.body[0].items[0].sub_items[0].id).toBe(ITEM_ID_2);
    });

    it("createChecklist creates checklist, logs activity, and emits event", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ next_order: 0 }] })
        .mockResolvedValueOnce({
          rows: [{ id: CHECKLIST_ID, task_id: TASK_ID, name: "QA", sort_order: 0 }],
        })
        .mockResolvedValueOnce({ rows: [] });

      const req: any = {
        body: { task_id: TASK_ID, name: "  QA  " },
        user: { id: USER_ID, team_id: TEAM_ID, team_member_id: "tm-1", name: "Bob" },
      };
      const res = createMockRes();
      await TaskChecklistsController.createChecklist(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(mockedLogTaskActivity).toHaveBeenCalledTimes(1);
      expect(mockedEmit).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_CREATED,
          teamId: TEAM_ID,
          projectId: PROJECT_ID,
        })
      );
    });

    it("createItem rejects 2-level nesting", async () => {
      mockedDb.query.mockResolvedValueOnce({ rows: [{ task_id: TASK_ID }] });
      const client = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [{ id: CHECKLIST_ID, task_id: TASK_ID }] })
          .mockResolvedValueOnce({
            rows: [{ id: ITEM_ID, checklist_id: CHECKLIST_ID, parent_item_id: ITEM_ID_2 }],
          })
          .mockResolvedValueOnce({ rows: [] }), // ROLLBACK
        release: jest.fn(),
      };
      mockedDb.pool.connect.mockResolvedValueOnce(client);

      const req: any = {
        params: { checklistId: CHECKLIST_ID },
        body: { title: "Nested too deep", parent_item_id: ITEM_ID },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TaskChecklistsController.createItem(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(client.query).toHaveBeenCalledWith("ROLLBACK");
      expect(client.release).toHaveBeenCalledTimes(1);
      expect(mockedEmit).not.toHaveBeenCalled();
    });

    it("createItem rejects assignee who is not a project member before acquiring a pool connection", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ task_id: TASK_ID }] })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] });

      const req: any = {
        params: { checklistId: CHECKLIST_ID },
        body: { title: "Item 1", assignee_id: ASSIGNEE_ID },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TaskChecklistsController.createItem(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockedDb.pool.connect).not.toHaveBeenCalled();
    });

    it("createItem allows Team Lead assignee without explicit project_members row and resolves context before connect", async () => {
      mockedDb.query
        .mockResolvedValueOnce({ rows: [{ task_id: TASK_ID }] })
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [{ owner: false, admin_role: false, is_team_lead: true }],
        });
      mockedUserHasProjectAccessInTeam.mockResolvedValueOnce(false);

      const client = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [{ id: CHECKLIST_ID, task_id: TASK_ID }] }) // checklist FOR UPDATE
          .mockResolvedValueOnce({ rows: [{ next_order: 0 }] }) // next_order
          .mockResolvedValueOnce({ rows: [{ id: ITEM_ID }] }) // INSERT RETURNING id
          .mockResolvedValueOnce({ rows: [] }) // UPDATE tasks
          .mockResolvedValueOnce({
            rows: [
              {
                id: ITEM_ID,
                checklist_id: CHECKLIST_ID,
                task_id: TASK_ID,
                parent_item_id: null,
                title: "Team Lead item",
                resolved: false,
                assignee_id: ASSIGNEE_ID,
                assignee_name: "Lead",
                sort_order: 0,
              },
            ],
          })
          .mockResolvedValueOnce({ rows: [] }), // COMMIT
        release: jest.fn(),
      };
      mockedDb.pool.connect.mockResolvedValueOnce(client);

      const req: any = {
        params: { checklistId: CHECKLIST_ID },
        body: { title: "Team Lead item", assignee_id: ASSIGNEE_ID },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TaskChecklistsController.createItem(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(mockedDb.query.mock.calls[1][0]).toContain("LOWER(r.name) = 'team lead'");
      expect(mockedUserHasProjectAccessInTeam).not.toHaveBeenCalled();
      expect(mockedResolveTaskContext).toHaveBeenCalledTimes(1);
      expect(client.release).toHaveBeenCalledTimes(1);
    });

    it("updateItem locks parent checklist FOR UPDATE before item row and emits changes", async () => {
      mockedDb.query.mockResolvedValueOnce({
        rows: [{ id: ITEM_ID, checklist_id: CHECKLIST_ID, task_id: TASK_ID }],
      });
      const client = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: CHECKLIST_ID }] }) // checklist FOR UPDATE
          .mockResolvedValueOnce({
            rows: [
              {
                id: ITEM_ID,
                checklist_id: CHECKLIST_ID,
                task_id: TASK_ID,
                parent_item_id: null,
                title: "Check API",
                resolved: false,
                assignee_id: null,
                sort_order: 0,
              },
            ],
          })
          .mockResolvedValueOnce({ rows: [] }) // UPDATE item
          .mockResolvedValueOnce({ rows: [] }) // UPDATE tasks
          .mockResolvedValueOnce({
            rows: [
              {
                id: ITEM_ID,
                checklist_id: CHECKLIST_ID,
                task_id: TASK_ID,
                parent_item_id: null,
                title: "Check API",
                resolved: true,
                assignee_id: null,
                sort_order: 0,
              },
            ],
          })
          .mockResolvedValueOnce({ rows: [] }), // COMMIT
        release: jest.fn(),
      };
      mockedDb.pool.connect.mockResolvedValueOnce(client);

      const req: any = {
        params: { itemId: ITEM_ID },
        body: { resolved: true },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TaskChecklistsController.updateItem(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(client.query.mock.calls[1][0]).toContain("FROM task_checklists WHERE id = $1");
      expect(client.query.mock.calls[1][0]).toContain("FOR UPDATE");
      expect(client.query.mock.calls[2][0]).toContain("FROM task_checklist_items");
      expect(mockedLogTaskActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          oldValue: "Check API: Open",
          newValue: "Check API: Completed",
        })
      );
      expect(mockedEmit).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_UPDATED,
          changes: { resolved: { old: false, new: true } },
        })
      );
      expect(client.release).toHaveBeenCalledTimes(1);
    });

    it("reorderChecklists updates sort_order in a transaction and avoids collisions on partial lists", async () => {
      const CHECKLIST_ID_3 = "33333333-3333-4333-8333-333333333333";
      const client = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({
            rowCount: 3,
            rows: [{ id: CHECKLIST_ID }, { id: CHECKLIST_ID_2 }, { id: CHECKLIST_ID_3 }],
          })
          .mockResolvedValue({ rows: [] }),
        release: jest.fn(),
      };
      mockedDb.pool.connect.mockResolvedValueOnce(client);

      const req: any = {
        body: { task_id: TASK_ID, checklist_ids: [CHECKLIST_ID_2] },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TaskChecklistsController.reorderChecklists(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(client.query).toHaveBeenCalledWith("BEGIN");
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE task_checklists SET sort_order"),
        [0, CHECKLIST_ID_2, TASK_ID]
      );
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE task_checklists SET sort_order"),
        [1, CHECKLIST_ID, TASK_ID]
      );
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE task_checklists SET sort_order"),
        [2, CHECKLIST_ID_3, TASK_ID]
      );
      expect(client.query).toHaveBeenCalledWith("COMMIT");
      expect(client.release).toHaveBeenCalledTimes(1);
    });

    it("reorderItems locks parent task_checklists FOR UPDATE before locking task_checklist_items", async () => {
      mockedDb.query.mockResolvedValueOnce({
        rows: [{ id: CHECKLIST_ID, task_id: TASK_ID }],
      });
      const client = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: CHECKLIST_ID }] }) // checklist FOR UPDATE
          .mockResolvedValueOnce({
            rowCount: 2,
            rows: [{ id: ITEM_ID }, { id: ITEM_ID_2 }],
          }) // items FOR UPDATE
          .mockResolvedValue({ rows: [] }),
        release: jest.fn(),
      };
      mockedDb.pool.connect.mockResolvedValueOnce(client);

      const req: any = {
        params: { checklistId: CHECKLIST_ID },
        body: { item_ids: [ITEM_ID_2, ITEM_ID], parent_item_id: null },
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TaskChecklistsController.reorderItems(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(client.query).toHaveBeenCalledWith("BEGIN");
      expect(client.query.mock.calls[1][0]).toContain("FROM task_checklists WHERE id = $1");
      expect(client.query.mock.calls[1][0]).toContain("FOR UPDATE");
      expect(client.query.mock.calls[2][0]).toContain("FROM task_checklist_items");
      expect(client.query.mock.calls[2][0]).toContain("FOR UPDATE");
      expect(client.query).toHaveBeenCalledWith("COMMIT");
      expect(client.release).toHaveBeenCalledTimes(1);
    });

    it("POST /api/v1/task-checklists and PUT /api/v1/task-checklists/reorder return 400 on invalid task_id", async () => {
      const app = express();
      app.use(express.json());
      app.use((req: any, _res, next) => {
        req.user = { id: USER_ID, team_id: TEAM_ID };
        next();
      });
      app.use("/api/v1/task-checklists", taskChecklistsApiRouter);

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${address.port}`;

      try {
        const postRes = await fetch(`${baseUrl}/api/v1/task-checklists`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task_id: "not-a-uuid", name: "QA" }),
        });
        expect(postRes.status).toBe(400);

        const putRes = await fetch(`${baseUrl}/api/v1/task-checklists/reorder`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task_id: "not-a-uuid", checklist_ids: [CHECKLIST_ID] }),
        });
        expect(putRes.status).toBe(400);
        expect(mockedDb.query).not.toHaveBeenCalled();
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        );
      }
    });

    it("ProjectsController.getMembersByProjectId selects active user_id and SubTasksController.get selects checklist counts", async () => {
      mockedDb.query.mockResolvedValueOnce({ rows: [{ total: 0, data: [] }] });
      const membersReq: any = { params: { id: PROJECT_ID }, query: {}, user: { id: USER_ID, team_id: TEAM_ID } };
      const membersRes = createMockRes();
      await ProjectsController.getMembersByProjectId(membersReq, membersRes);
      expect(mockedDb.query.mock.calls[0][0]).toContain("AS user_id");

      mockedDb.query.mockResolvedValueOnce({ rows: [] });
      const subReq: any = { params: { id: TASK_ID }, user: { id: USER_ID, team_id: TEAM_ID } };
      const subRes = createMockRes();
      await SubTasksController.get(subReq, subRes);
      expect(mockedDb.query.mock.calls[1][0]).toContain("checklist_items_count");
      expect(mockedDb.query.mock.calls[1][0]).toContain("checklist_resolved_count");
    });
  });

  describe("Checklist progress aggregation in task endpoints", () => {
    it("TasksControllerV2.getTasksV3 includes checklist_agg CTE and returns checklist counts", async () => {
      jest.spyOn(TasksControllerV2, "getGroups").mockResolvedValueOnce([]);
      const client = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // BEGIN
          .mockResolvedValueOnce({ rows: [] }) // SET LOCAL jit = off
          .mockResolvedValueOnce({
            rows: [
              {
                id: TASK_ID,
                name: "Task 1",
                status: "st-1",
                priority_value: 1,
                assignees: [],
                labels: [],
                checklist_items_count: 4,
                checklist_resolved_count: 2,
              },
            ],
          })
          .mockResolvedValueOnce({ rows: [] }), // COMMIT
        release: jest.fn(),
      };
      mockedDb.connect.mockResolvedValueOnce(client);

      const req: any = {
        params: { id: PROJECT_ID },
        query: {},
        user: { id: USER_ID, team_id: TEAM_ID },
      };
      const res = createMockRes();
      await TasksControllerV2.getTasksV3(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const executedSql = client.query.mock.calls[2][0] as string;
      expect(executedSql).toContain("checklist_agg AS (");
      expect(executedSql).toContain("checklist_items_count");
      expect(executedSql).toContain("checklist_resolved_count");
      const tasks = res.send.mock.calls[0][0].body.allTasks;
      expect(tasks[0].checklist_items_count).toBe(4);
      expect(tasks[0].checklist_resolved_count).toBe(2);
    });

    it("TasksController.getProjectTasksByStatus attaches checklist_items_count and checklist_resolved_count", async () => {
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{ tasks: [{ id: TASK_ID, name: "Task 1", assignees: [], labels: [] }] }],
        })
        .mockResolvedValueOnce({
          rows: [{ task_id: TASK_ID, checklist_items_count: 5, checklist_resolved_count: 3 }],
        });

      const req: any = { params: { id: PROJECT_ID }, query: { status: "To Do" } };
      const res = createMockRes();
      await TasksController.getProjectTasksByStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const tasks = res.send.mock.calls[0][0].body;
      expect(tasks[0].checklist_items_count).toBe(5);
      expect(tasks[0].checklist_resolved_count).toBe(3);
    });
  });
});
