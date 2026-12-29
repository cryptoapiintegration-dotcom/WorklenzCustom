jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock("../redis/analytics-cache", () => ({
  __esModule: true,
  getAnalyticsCache: jest.fn().mockResolvedValue(null),
  setAnalyticsCache: jest.fn().mockResolvedValue({ lastUpdatedAt: "2026-12-14T00:00:00.000Z" }),
  invalidateAnalyticsCachePrefix: jest.fn().mockResolvedValue(undefined),
  withLastUpdated: jest.fn((x: unknown) => x),
}));
jest.mock("../services/reporting-analytics/cfd-snapshot.service", () => ({
  __esModule: true,
  ensureCfdSnapshots: jest.fn().mockResolvedValue(undefined),
  backfillRange: jest.fn().mockResolvedValue(undefined),
  captureTodaySnapshots: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../services/client-portal-v2/project-core", () => ({
  __esModule: true,
  getProjectRef: jest.fn().mockResolvedValue({ id: "proj-1", teamId: "team-1" }),
}));

jest.unmock("../shared/home-task-query-builder");
jest.unmock("../shared/validation-helpers");
jest.unmock("../services/github/github-transition-rules");
jest.unmock("../services/reporting-analytics/cfd-series.service");
jest.unmock("../services/reporting-analytics/cfd-date-range");
jest.unmock("../services/reporting-analytics/time-in-status.service");
jest.unmock("../services/reporting-analytics/velocity-aggregator.service");
jest.unmock("../shared/sprint-lifecycle");
jest.unmock("../shared/sprint-report-scope");
jest.unmock("../services/digest-query-service");
jest.unmock("../services/client-portal-v2/tasks.service");
jest.unmock("../services/client-portal-v2/client-read.service");
jest.unmock("../controllers/personal-overview-controller");
jest.unmock("../models/reporting-export");
jest.unmock("../controllers/reporting/overview/reporting-overview-base");
jest.unmock("../controllers/reporting/reporting-controller-base");
jest.unmock("../models/server-response");

import db from "../config/db";
import { buildTabClause, buildTaskFilterClauses } from "../shared/home-task-query-builder";
import {
  buildDefaultStatusMap,
  resolveTargetStatus,
} from "../services/github/github-transition-rules";
import {
  CFD_CATEGORY_STATUS,
  getCfdSeries,
} from "../services/reporting-analytics/cfd-series.service";
import {
  TIS_CATEGORY_STATUS,
  getTimeInStatusSeries,
} from "../services/reporting-analytics/time-in-status.service";
import { upsertVelocityForSprint } from "../services/reporting-analytics/velocity-aggregator.service";
import { completeSprintRecord } from "../shared/sprint-lifecycle";
import {
  getDailyAdminTeamOverview,
  getWeeklyAdminTeamOverview,
} from "../services/digest-query-service";
import { listPortalTasks } from "../services/client-portal-v2/tasks.service";
import { listClientTasks } from "../services/client-portal-v2/client-read.service";
import PersonalOverviewController from "../controllers/personal-overview-controller";
import { ReportingExportModel } from "../models/reporting-export";

const mockQuery = db.query as jest.Mock;
const mockConnect = db.connect as jest.Mock;

describe("PR 2: Backend Analytics, Reports, Digests & Client Portal (Cancelled / Closed)", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockConnect.mockReset();
  });

  describe("Home task query builder", () => {
    it("excludes cancelled tasks in Overdue tab clause", () => {
      const sql = buildTabClause("Overdue", 3);
      expect(sql).toContain("NOT is_completed(t.status_id, t.project_id)");
      expect(sql).toContain("is_cancelled(t.status_id, t.project_id) IS NOT TRUE");
    });

    it("excludes cancelled tasks in overdue_only filter clause", () => {
      const values: unknown[] = [];
      const sql = buildTaskFilterClauses({ overdue_only: "true" }, values, 3, 3);
      expect(sql).toContain("NOT is_completed(t.status_id, t.project_id)");
      expect(sql).toContain("NOT is_cancelled(t.status_id, t.project_id)");
    });
  });

  describe("GitHub transition rules", () => {
    const map = { branch_created: "doing", pr_opened: "review", pr_merged: "done" };
    const isDone = (id: string) => id === "done";

    it("does not reopen a Cancelled task on branch or PR events", () => {
      expect(
        resolveTargetStatus({
          event: "pr_opened",
          statusMap: map,
          currentStatusId: "cancelled-id",
          currentStatusIsDone: false,
          currentStatusIsCancelled: true,
          isDoneStatus: isDone,
        })
      ).toBeNull();
    });

    it("prefers non-closed Done status over Closed when building default status map", () => {
      const result = buildDefaultStatusMap([
        { id: "todo-1", name: "To Do", is_todo: true, is_doing: false, is_done: false },
        { id: "prog-1", name: "In Progress", is_todo: false, is_doing: true, is_done: false },
        { id: "rev-1", name: "In Review", is_todo: false, is_doing: true, is_done: false },
        { id: "closed-1", name: "Closed", is_todo: false, is_doing: false, is_done: true, is_closed: true },
        { id: "done-1", name: "Done", is_todo: false, is_doing: false, is_done: true, is_closed: false },
        { id: "cancel-1", name: "Cancelled", is_todo: false, is_doing: false, is_done: false, is_cancelled: true },
      ]);
      expect(result.pr_merged).toBe("done-1");
    });
  });

  describe("CFD series rollup with Cancelled and Closed", () => {
    it("rolls Cancelled statuses into __cfd_cancelled__ and Closed into __cfd_done__", async () => {
      mockQuery.mockImplementation((sql: string) => {
        if (sql.includes("FROM projects p")) {
          return Promise.resolve({ rows: [{ id: "proj-1" }] });
        }
        if (sql.includes("FROM task_statuses ts")) {
          return Promise.resolve({
            rows: [
              { id: "st-todo", name: "To Do", color: "#fa8c16", sort_order: 1, is_todo: true, is_doing: false, is_done: false, is_cancelled: false },
              { id: "st-closed", name: "Closed", color: "#059669", sort_order: 2, is_todo: false, is_doing: false, is_done: true, is_cancelled: false },
              { id: "st-cancelled", name: "Cancelled", color: "#6b7280", sort_order: 3, is_todo: false, is_doing: false, is_done: false, is_cancelled: true },
            ],
          });
        }
        if (sql.includes("FROM cfd_daily_snapshots")) {
          return Promise.resolve({
            rows: [
              { snapshot_date: "2026-12-07", status_id: "st-todo", issue_count: 2 },
              { snapshot_date: "2026-12-07", status_id: "st-closed", issue_count: 3 },
              { snapshot_date: "2026-12-07", status_id: "st-cancelled", issue_count: 4 },
            ],
          });
        }
        if (sql.includes("COUNT(DISTINCT h.task_id)")) {
          return Promise.resolve({ rows: [{ completed_count: 3 }] });
        }
        if (sql.includes("avg_cycle_days")) {
          return Promise.resolve({ rows: [{ avg_cycle_days: 1.5, avg_lead_days: 2.5 }] });
        }
        return Promise.resolve({ rows: [] });
      });

      const result = await getCfdSeries({
        projectIds: ["proj-1"],
        teamIds: ["team-1"],
        sessionTeamId: "team-1",
        dateFrom: "2026-12-07",
        dateTo: "2026-12-07",
        groupBy: "all",
        smoothing: "raw",
        wipThresholds: {},
        statusIds: [],
        sprintOverlay: false,
        rollupByCategory: true,
      });

      const todoRow = result.series.find(s => s.status_id === CFD_CATEGORY_STATUS.todo);
      const doneRow = result.series.find(s => s.status_id === CFD_CATEGORY_STATUS.done);
      const cancelledRow = result.series.find(s => s.status_id === CFD_CATEGORY_STATUS.cancelled);

      expect(todoRow?.values).toEqual([2]);
      expect(doneRow?.values).toEqual([3]);
      expect(cancelledRow?.values).toEqual([4]);
      expect(result.indicators.current_wip).toBe(0);
    });
  });

  describe("Time-in-Status rollup with Cancelled and Closed", () => {
    it("rolls Cancelled visits into __tis_cancelled__ instead of __tis_todo__", async () => {
      mockQuery.mockImplementation((sql: string) => {
        if (sql.includes("FROM projects p")) {
          return Promise.resolve({ rows: [{ id: "proj-1" }] });
        }
        if (sql.includes("FROM task_status_history h")) {
          return Promise.resolve({
            rows: [
              {
                history_id: "h-1",
                task_id: "t-1",
                status_id: "st-cancelled",
                entered_at: "2026-12-01T00:00:00.000Z",
                exited_at: "2026-12-03T00:00:00.000Z",
                task_name: "Task 1",
                task_key: "PRJ-1",
                project_id: "proj-1",
                project_name: "Project 1",
                issue_type: "task",
                assignee_name: null,
                status_name: "Cancelled",
                status_color: "#6b7280",
                status_sort_order: 8,
                is_todo: false,
                is_doing: false,
                is_done: false,
                is_cancelled: true,
              },
            ],
          });
        }
        if (sql.includes("FROM task_statuses ts")) {
          return Promise.resolve({
            rows: [
              { id: "st-cancelled", name: "Cancelled", color: "#6b7280", sort_order: 8, is_todo: false, is_doing: false, is_done: false, is_cancelled: true },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const result = await getTimeInStatusSeries({
        projectIds: ["proj-1"],
        teamIds: ["team-1"],
        sessionTeamId: "team-1",
        dateFrom: "2026-12-01",
        dateTo: "2026-12-10",
        dateMode: "entered",
        excludeWeekends: false,
        viewMode: "aggregate",
        statusIds: [],
        assigneeIds: [],
        issueTypes: [],
        labelIds: [],
        epicIds: [],
        sprintIds: [],
        sort: "avg_desc",
        limit: 50,
        offset: 0,
        rollupByCategory: true,
      });

      const cancelledAgg = result.aggregate.find(a => a.status_id === TIS_CATEGORY_STATUS.cancelled);
      const todoAgg = result.aggregate.find(a => a.status_id === TIS_CATEGORY_STATUS.todo);
      expect(cancelledAgg?.count).toBe(1);
      expect(cancelledAgg?.avg_days).toBe(2);
      expect(todoAgg?.count).toBe(0);
    });
  });

  describe("Velocity aggregator and Sprint lifecycle", () => {
    it("excludes Cancelled from committed_points in velocity aggregator queries", async () => {
      const capturedSql: string[] = [];
      mockQuery.mockImplementation((sql: string) => {
        capturedSql.push(sql);
        if (sql.includes("FROM project_phases pp")) {
          return Promise.resolve({
            rows: [{
              id: "ph-1",
              name: "Sprint 1",
              project_id: "proj-1",
              team_id: "team-1",
              project_type: "general",
              sprint_status: "active",
              start_date: null,
              end_date: null,
              completed_at: null,
              created_at: null,
              committed_points: null,
              completed_points: null,
              committed_issue_count: null,
              completed_issue_count: null,
            }],
          });
        }
        return Promise.resolve({ rows: [{ committed_points: 5, completed_points: 5, committed_issue_count: 1, completed_issue_count: 1 }] });
      });

      await upsertVelocityForSprint("proj-1", "ph-1");
      const liveSql = capturedSql.find(s => s.includes("AS committed_points")) || "";
      expect(liveSql).toContain("FILTER (WHERE cat.is_cancelled IS NOT TRUE)");
      expect(liveSql).toContain("FILTER (WHERE cat.is_done IS TRUE)");
    });

    it("excludes Cancelled tasks from getCarryOverTaskIds and carried_over metrics in completeSprint", async () => {
      const capturedSql: string[] = [];
      const client = {
        query: jest.fn((sql: string) => {
          capturedSql.push(sql);
          if (sql.includes("UPDATE project_phases")) {
            return Promise.resolve({ rows: [{ id: "ph-1", project_id: "proj-1", sprint_status: "completed" }] });
          }
          if (sql.includes("WITH RECURSIVE")) {
            return Promise.resolve({ rows: [{ id: "open-task-1" }] });
          }
          if (sql.includes("DELETE FROM task_phase")) {
            return Promise.resolve({ rowCount: 1, rows: [{ task_id: "open-task-1" }] });
          }
          if (sql.includes("FROM projects WHERE id = $1")) {
            return Promise.resolve({ rows: [{ project_type: "software", auto_archive_on_sprint_complete: false }] });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        }),
        release: jest.fn(),
      };
      mockConnect.mockResolvedValue(client);

      const res = await completeSprintRecord("proj-1", "ph-1", null, null);
      expect(res.ok).toBe(true);

      const completeSql = capturedSql.find(s => s.includes("carried_over_points")) || "";
      expect(completeSql).toContain("cat.is_done IS NOT TRUE AND cat.is_cancelled IS NOT TRUE");

      const carrySql = capturedSql.find(s => s.includes("WITH RECURSIVE")) || "";
      expect(carrySql).toContain("cat.is_cancelled IS NOT TRUE");
      expect(carrySql).toContain("st.is_done IS NOT TRUE AND st.is_cancelled IS NOT TRUE");
    });
  });

  describe("Digest query service", () => {
    it("excludes Cancelled tasks in daily and weekly admin team overview queries", async () => {
      const capturedSql: string[] = [];
      mockQuery.mockImplementation((sql: string) => {
        capturedSql.push(sql);
        return Promise.resolve({
          rows: [{
            team_id: "t1",
            team_name: "Team",
            workspace_id: "t1",
            workspace_name: "Team",
            due_today: "1",
            overdue: "0",
            due_this_week: "2",
            due_next_week: "0",
            completed: "3",
            overdue_this_week: "0",
            all_time_overdue: "0",
            member_count: "2",
          }],
        });
      });

      const daily = await getDailyAdminTeamOverview(["t1"], "UTC");
      const weekly = await getWeeklyAdminTeamOverview(["t1"], "UTC", true);

      expect(daily[0].totals.overdue).toBe(0);
      expect(weekly[0].totals.completed).toBe(3);
      for (const sql of capturedSql) {
        expect(sql).toContain("WHERE is_done IS TRUE OR is_cancelled IS TRUE");
      }
    });
  });

  describe("Client Portal v2 & Personal Overview & Reporting Export", () => {
    it("maps Cancelled to 'cancelled' and Closed to 'done' in listPortalTasks", async () => {
      mockQuery.mockImplementation((sql: string) => {
        if (sql.includes("COUNT(*) OVER()")) {
          return Promise.resolve({
            rows: [
              { id: "t-1", key: "PRJ-1", project_id: "proj-1", title: "Cancelled Task", status: "cancelled", total_count: 2 },
              { id: "t-2", key: "PRJ-2", project_id: "proj-1", title: "Closed Task", status: "done", total_count: 2 },
            ],
          });
        }
        return Promise.resolve({ rows: [{ all: 2, client: 2, internal: 0 }] });
      });

      const res = await listPortalTasks("team-1", "proj-1", {});
      expect(res.items.map(i => i.status)).toEqual(["cancelled", "done"]);
      expect(mockQuery.mock.calls[0][0]).toContain("WHEN stc.is_cancelled THEN 'cancelled'");
    });

    it("maps Cancelled to 'cancelled' in listClientTasks", async () => {
      mockQuery.mockImplementation((sql: string) => {
        if (sql.includes("FROM projects p")) {
          return Promise.resolve({ rows: [{ id: "proj-1", client_id: "c1", team_id: "team-1", portal_enabled: true }] });
        }
        if (sql.includes("FROM tasks t")) {
          return Promise.resolve({
            rows: [{ id: "t-1", key: "PRJ-1", title: "Cancelled", status: "cancelled", due_date: null, assignee_name: null, description: "" }],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const tasks = await listClientTasks(
        db as any,
        { contactId: "c1", clientId: "c1", teamId: "team-1", role: "admin", name: "A", email: "a@b.c", clientUserId: "u1" },
        "proj-1"
      );
      expect(tasks[0].status).toBe("cancelled");
    });

    it("excludes Cancelled from PersonalOverviewController.getCompletedTasksTodayPercentage denominator", async () => {
      mockQuery.mockResolvedValue({ rows: [{ completed_tasks: "2", total_tasks: "4" }] });
      const req = { user: { id: "u1", team_id: "t1" } } as any;
      const send = jest.fn();
      const res = { status: jest.fn().mockReturnValue({ send }) } as any;

      await PersonalOverviewController.getCompletedTasksTodayPercentage(req, res);
      expect(mockQuery.mock.calls[0][0]).toContain("WHERE is_cancelled = TRUE");
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          done: true,
          body: expect.objectContaining({ percentage: 50, total_tasks: 4, completed_tasks: 2 }),
        })
      );
    });

    it("excludes Cancelled from ReportingExportModel.getProjectMembers counts", async () => {
      mockQuery.mockImplementation((sql: string) => {
        if (sql.includes("FROM project_members pm")) {
          return Promise.resolve({
            rows: [{ id: "pm-1", team_member_id: "tm-1", name: "Alice", tasks_count: "4", completed: "2", incompleted: "2", overdue: "0", time_logged: "3600" }],
          });
        }
        return Promise.resolve({ rows: [{ count: 4 }] });
      });

      const members = await ReportingExportModel.getProjectMembers("proj-1");
      expect(members[0].progress).toBe(50);
      expect(members[0].contribution).toBe(100);
      expect(mockQuery.mock.calls[0][0]).toContain("is_cancelled(t.status_id, t.project_id) IS NOT TRUE");
    });
  });
});
