const mockDbQuery = jest.fn();

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: any[]) => mockDbQuery(...args),
    connect: jest.fn(),
  },
}));

jest.mock("../shared/io", () => ({
  IO: {
    getInstance: jest.fn(() => null),
  },
}));

jest.mock("../services/activity-logs/activity-logs.service", () => ({
  insertToActivityLogs: jest.fn(),
}));

import { resolveTargetStatus } from "../services/github/github-transition-rules";
import { closeTaskForClosedIssue } from "../services/github/github-automation.service";
import TaskStatusesController from "../controllers/task-statuses-controller";
import ReportingAllTasksController from "../controllers/reporting/reporting-all-tasks-controller";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import { startSprintRecord } from "../shared/sprint-lifecycle";
import { validateCategoryOrder } from "../shared/validate-category-order";
import ProjectTemplatesControllerBase from "../controllers/project-templates/project-templates-base";

const makeRes = () => {
  const res: any = {
    statusCode: 200,
    body: null,
    status: jest.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    send: jest.fn((payload: any) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
};

describe("Cancelled/Closed backend fixes (PR 1)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("P1-3: GitHub automation & transition rules", () => {
    it("resolveTargetStatus unconditionally returns null when currentStatusIsCancelled is true", () => {
      const target = resolveTargetStatus({
        event: "pr_merged",
        statusMap: { pr_merged: "st-done" },
        currentStatusId: "st-cancelled",
        currentStatusIsDone: false,
        currentStatusIsCancelled: true,
        isDoneStatus: (id) => id === "st-done",
      });
      expect(target).toBeNull();
    });

    it("closeTaskForClosedIssue skips cancelled tasks and orders doneStatuses with is_closed ASC", async () => {
      mockDbQuery.mockResolvedValueOnce({
        rows: [
          {
            id: "t-1",
            project_id: "p-1",
            parent_task_id: null,
            status_id: "st-cancelled",
            archived: false,
            status_is_done: false,
            status_is_cancelled: true,
            settings: { import: { close_on_issue_close: true } },
            linked_by: "u-1",
          },
        ],
      });

      await closeTaskForClosedIssue("t-1", "repo-1");
      expect(mockDbQuery).toHaveBeenCalledTimes(1);
      expect(mockDbQuery.mock.calls[0][0]).toContain("COALESCE(c.is_cancelled, FALSE) AS status_is_cancelled");

      // Non-cancelled task: verify doneStatuses query orders by s.is_closed ASC
      jest.clearAllMocks();
      mockDbQuery
        .mockResolvedValueOnce({
          rows: [
            {
              id: "t-2",
              project_id: "p-1",
              parent_task_id: null,
              status_id: "st-todo",
              archived: false,
              status_is_done: false,
              status_is_cancelled: false,
              settings: { import: { close_on_issue_close: true } },
              linked_by: "u-1",
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] });

      await closeTaskForClosedIssue("t-2", "repo-1");
      expect(mockDbQuery).toHaveBeenCalledTimes(2);
      expect(mockDbQuery.mock.calls[1][0]).toContain("ORDER BY s.is_closed ASC, s.sort_order");
    });
  });

  describe("P1-5 BE: TaskStatusesController skips hasMoreCategories when category_id is unchanged", () => {
    it("update skips hasMoreCategories count check when category_id does not change", async () => {
      mockDbQuery
        .mockResolvedValueOnce({ rows: [{ count: "1", is_cancelled: false, current_category_id: "cat-done", current_is_todo: false }] })
        .mockResolvedValueOnce({
          rows: [{ color_code: "#10b981", color_code_dark: "#10b981", is_closed: true }],
        });

      const req: any = {
        params: { id: "st-1" },
        body: { name: "Closed", project_id: "proj-1", category_id: "cat-done", is_closed: true },
      };
      const res = makeRes();

      await TaskStatusesController.update(req, res);

      expect(res.body.done).toBe(true);
      expect(mockDbQuery).toHaveBeenCalledTimes(2);
    });

    it("updateCategory skips hasMoreCategories count check when category_id does not change", async () => {
      mockDbQuery
        .mockResolvedValueOnce({ rows: [{ count: "1", is_cancelled: false, current_category_id: "cat-done", current_is_todo: false }] })
        .mockResolvedValueOnce({
          rows: [{ color_code: "#10b981", color_code_dark: "#10b981", is_closed: false }],
        });

      const req: any = {
        params: { id: "st-1" },
        query: { current_project_id: "proj-1" },
        body: { category_id: "cat-done", is_closed: false },
      };
      const res = makeRes();

      await TaskStatusesController.updateCategory(req, res);

      expect(res.body.done).toBe(true);
      expect(mockDbQuery).toHaveBeenCalledTimes(2);
    });

    it("updateCategory still blocks when changing category of the last non-cancelled status", async () => {
      mockDbQuery
        .mockResolvedValueOnce({ rows: [{ count: "1", is_cancelled: false, current_category_id: "cat-done", current_is_todo: false }] });

      const req: any = {
        params: { id: "st-1" },
        query: { current_project_id: "proj-1" },
        body: { category_id: "cat-todo" },
      };
      const res = makeRes();

      await TaskStatusesController.updateCategory(req, res);

      expect(res.body.done).toBe(false);
      expect(mockDbQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe("P1-7 BE: ReportingAllTasksController supports cancelled status filter", () => {
    it("includes is_cancelled(t.status_id, t.project_id) when statuses includes 'cancelled'", async () => {
      mockDbQuery
        .mockResolvedValueOnce({ rows: [{ total: "0" }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ total_tasks: 0, completed_tasks: 0, overdue_tasks: 0, total_logged_seconds: 0, total_estimated_seconds: 0 }] });

      const req: any = {
        user: { team_id: "team-1", id: "user-1" },
        body: {
          index: 1,
          size: 20,
          sortField: "end_date",
          sortOrder: "asc",
          statuses: ["cancelled"],
        },
      };
      const res = makeRes();

      await ReportingAllTasksController.getReportingAllTasks(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockDbQuery).toHaveBeenCalled();
      expect(mockDbQuery.mock.calls[0][0]).toContain("is_cancelled(t.status_id, t.project_id)");
    });
  });

  describe("P1-4 BE: TasksControllerV2 progress calculation excludes cancelled tasks", () => {
    it("updateTaskProgresses excludes cancelled tasks from total denominator", () => {
      const group: any = {
        tasks: [
          { status_category: { is_done: true } },
          { status_category: { is_cancelled: true } },
          { status_category: { is_todo: true } },
        ],
        todo_progress: 0,
        doing_progress: 0,
        done_progress: 0,
      };

      TasksControllerV2.updateTaskProgresses(group);
      expect(group.done_progress).toBe(50);
      expect(group.todo_progress).toBe(50);
      expect(group.doing_progress).toBe(0);
    });
  });

  describe("BE P2-1: startSprintRecord excludes cancelled tasks from snapshot", () => {
    it("filters out cat.is_cancelled in committed_points / committed_issue_count query", async () => {
      mockDbQuery
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: "phase-1", name: "Sprint 1", sprint_status: "active" }] });

      const result = await startSprintRecord("proj-1", "phase-1");
      expect(result.ok).toBe(true);
      expect(mockDbQuery.mock.calls[1][0]).toContain("COALESCE(cat.is_cancelled, FALSE) IS FALSE");
    });
  });

  describe("BE P2-2: ProjectTemplatesControllerBase preserves is_closed", () => {
    it("normalizeStatusesForCustomInsert preserves boolean is_closed", () => {
      const normalized = (ProjectTemplatesControllerBase as any).normalizeStatusesForCustomInsert([
        { name: "Done", category_id: "c1", is_closed: false },
        { name: "Closed", category_id: "c1", is_closed: true },
      ]);
      expect(normalized[0].is_closed).toBe(false);
      expect(normalized[1].is_closed).toBe(true);
    });
  });

  describe("BE P2-4: validateCategoryOrder rejects cancelled in 3-element order", () => {
    const todoId = "00000000-0000-4000-8000-000000000001";
    const doingId = "00000000-0000-4000-8000-000000000002";
    const doneId = "00000000-0000-4000-8000-000000000003";
    const cancelledId = "00000000-0000-4000-8000-000000000004";

    it("rejects 3-element order containing cancelled", async () => {
      mockDbQuery.mockResolvedValueOnce({
        rows: [
          { id: todoId, is_cancelled: false },
          { id: doingId, is_cancelled: false },
          { id: cancelledId, is_cancelled: true },
        ],
      });

      const result = await validateCategoryOrder([todoId, doingId, cancelledId]);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("without cancelled");
    });

    it("accepts 3-element order with todo, doing, done", async () => {
      mockDbQuery.mockResolvedValueOnce({
        rows: [
          { id: todoId, is_cancelled: false },
          { id: doingId, is_cancelled: false },
          { id: doneId, is_cancelled: false },
        ],
      });

      const result = await validateCategoryOrder([todoId, doingId, doneId]);
      expect(result.valid).toBe(true);
    });
  });
});
