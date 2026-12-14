import fs from "fs";
import path from "path";

jest.unmock("../shared/home-task-query-builder");
jest.unmock("../shared/validation-helpers");
jest.unmock("../services/github/github-transition-rules");

import { buildTabClause, buildTaskFilterClauses } from "../shared/home-task-query-builder";
import {
  buildDefaultStatusMap,
  resolveTargetStatus,
} from "../services/github/github-transition-rules";
import { CFD_CATEGORY_STATUS } from "../services/reporting-analytics/cfd-series.service";
import { TIS_CATEGORY_STATUS } from "../services/reporting-analytics/time-in-status.service";

const BACKEND_ROOT = path.resolve(__dirname, "../..");

describe("PR 2: Backend Analytics, Reports, Digests, Imports & Client Portal (Cancelled / Closed)", () => {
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

  describe("CFD and Time-in-Status category constants", () => {
    it("exposes synthetic cancelled category status IDs", () => {
      expect(CFD_CATEGORY_STATUS.cancelled).toBe("__cfd_cancelled__");
      expect(TIS_CATEGORY_STATUS.cancelled).toBe("__tis_cancelled__");
    });
  });

  describe("Source SQL & service contracts for Cancelled / Closed", () => {
    const readSrc = (rel: string) => fs.readFileSync(path.join(BACKEND_ROOT, rel), "utf8");

    it("home-page-controller excludes cancelled in unassigned and main overdue counts", () => {
      const src = readSrc("src/controllers/home-page-controller.ts");
      const matches = src.match(/AND is_cancelled\(t\.status_id, t\.project_id\) IS NOT TRUE/g) || [];
      expect(matches.length).toBeGreaterThanOrEqual(2);
    });

    it("projects-controller excludes cancelled from all_tasks_count, member task_count, and overdue_task_count", () => {
      const src = readSrc("src/controllers/projects-controller.ts");
      expect(src).toContain("is_cancelled(tasks.status_id, tasks.project_id) IS NOT TRUE");
      expect(src).toContain("is_cancelled(t.status_id, t.project_id) IS NOT TRUE");
      expect(src).toContain("WHERE is_done IS FALSE AND is_cancelled IS FALSE");
    });

    it("project-insights-controller excludes cancelled from overdue tasks", () => {
      const src = readSrc("src/controllers/project-insights-controller.ts");
      expect(src).toContain("sys_task_status_categories.is_done IS FALSE");
      expect(src).toContain("sys_task_status_categories.is_cancelled IS FALSE");
    });

    it("personal-overview-controller excludes cancelled from due today, remaining, and completion percentage denominator", () => {
      const src = readSrc("src/controllers/personal-overview-controller.ts");
      expect(src).toContain("is_cancelled(t.status_id, t.project_id) IS NOT TRUE");
      expect(src).toContain("WHERE is_cancelled = TRUE");
    });

    it("reporting controllers and project-health exclude cancelled from overdue, incomplete, and total denominators", () => {
      const allTasks = readSrc("src/controllers/reporting/reporting-all-tasks-controller.ts");
      expect(allTasks).toContain("is_cancelled(t.status_id, t.project_id) IS NOT TRUE");

      const base = readSrc("src/controllers/reporting/reporting-controller-base.ts");
      expect(base).toContain("'is_cancelled', stc.is_cancelled");
      expect(base).toContain("'is_closed'");
      expect(base).toContain("WHERE is_done = true OR is_cancelled = true");

      const members = readSrc("src/controllers/reporting/reporting-members-controller.ts");
      expect(members).toContain("WHERE is_done IS FALSE AND is_cancelled IS FALSE");
      expect(members).toContain("is_cancelled(t.status_id, t.project_id) IS NOT TRUE");

      const reporting = readSrc("src/controllers/reporting-controller.ts");
      expect(reporting).toContain("is_cancelled(tasks.status_id, tasks.project_id) IS NOT TRUE");
      expect(reporting).toContain("WHERE is_done IS FALSE AND is_cancelled IS FALSE");

      const health = readSrc("src/services/reporting-analytics/project-health.service.ts");
      expect(health).toContain("is_cancelled(ta.status_id, ta.project_id) IS NOT TRUE");
    });

    it("sprint-lifecycle excludes cancelled from getCarryOverTaskIds and carried_over metrics", () => {
      const src = readSrc("src/shared/sprint-lifecycle.ts");
      expect(src).toContain("cat.is_cancelled IS NOT TRUE");
      expect(src).toContain("st.is_done IS NOT TRUE AND st.is_cancelled IS NOT TRUE");
    });

    it("software-reports-controller maps cancelled category and excludes cancelled from open/blocked/bug/total counts", () => {
      const src = readSrc("src/controllers/software-reports-controller.ts");
      expect(src).toContain("WHEN cat.is_cancelled THEN 'cancelled'");
      expect(src).toContain("cat.is_done IS NOT TRUE AND cat.is_cancelled IS NOT TRUE");
      expect(src).toContain("FILTER (WHERE cat.is_cancelled IS NOT TRUE)");
    });

    it("velocity-aggregator excludes cancelled from committed points/counts while keeping Closed in is_done", () => {
      const src = readSrc("src/services/reporting-analytics/velocity-aggregator.service.ts");
      expect(src).toContain("COALESCE(cat.is_cancelled, FALSE) AS is_cancelled");
      expect(src).toContain("FILTER (WHERE s.is_cancelled IS NOT TRUE)");
      expect(src).toContain("FILTER (WHERE cat.is_cancelled IS NOT TRUE)");
    });

    it("digest-query-service excludes cancelled from due/overdue/incomplete digest queries", () => {
      const src = readSrc("src/services/digest-query-service.ts");
      expect(src).toContain("WHERE is_done IS TRUE OR is_cancelled IS TRUE");
    });

    it("imports-service preserves cancelled status even when completedDate is present", () => {
      const src = readSrc("src/services/imports-service.ts");
      expect(src).toContain("cancelledStatusIds");
      expect(src).toContain("if (statusId && cancelledStatusIds.has(statusId)) return;");
      expect(src).toContain("!doneStatusIds.has(statusId) && !cancelledStatusIds.has(statusId)");
    });

    it("client-portal-v2 maps Closed as done and Cancelled as cancelled, and excludes cancelled from completion %", () => {
      const tasksSvc = readSrc("src/services/client-portal-v2/tasks.service.ts");
      expect(tasksSvc).toContain('"todo" | "in_progress" | "done" | "cancelled"');
      expect(tasksSvc).toContain("WHEN stc.is_cancelled THEN 'cancelled'");

      const clientRead = readSrc("src/services/client-portal-v2/client-read.service.ts");
      expect(clientRead).toContain('cancelled: "cancelled"');
      expect(clientRead).toContain("WHEN stc.is_cancelled THEN 'cancelled'");

      const projSvc = readSrc("src/services/client-portal-v2/projects.service.ts");
      expect(projSvc).toContain("COUNT(*) FILTER (WHERE NOT stc.is_cancelled)");
    });

    it("4_functions.sql and PR 2 migration update analytics/digest/reporting SQL functions", () => {
      const sql = readSrc("database/sql/4_functions.sql");
      expect(sql).toContain("WHERE is_done IS FALSE AND is_cancelled IS FALSE");

      const migPath = path.join(
        BACKEND_ROOT,
        "database/pg-migrations/1797500000000_update_analytics_cancelled_closed.js"
      );
      expect(fs.existsSync(migPath)).toBe(true);
      const mig = fs.readFileSync(migPath, "utf8");
      expect(mig).toContain("get_daily_digest_overdue");
      expect(mig).toContain("get_my_tasks");
      expect(mig).toContain("get_reporting_projects_stats");
      expect(mig).toContain("get_tasks_total_and_completed_counts");
    });
  });
});
