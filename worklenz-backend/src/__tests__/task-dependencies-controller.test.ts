jest.mock("../services/notifications/task-event-notifications.service");
jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn() },
}));
jest.mock("../shared/project-role-permissions", () => ({
  getVisibleProjectIds: jest.fn(),
}));
jest.mock("../middlewares/verify-project-access", () => ({
  userHasProjectAccessInTeam: jest.fn(),
}));
jest.mock("../shared/assignee-task-scope", () => ({
  canUserViewTask: jest.fn(),
}));
jest.mock("../shared/task-creation-restriction", () => ({
  isTaskCreationRestrictedForTask: jest.fn().mockResolvedValue(false),
}));

import db from "../config/db";
import TaskdependenciesController from "../controllers/task-dependencies-controller";
import { getVisibleProjectIds } from "../shared/project-role-permissions";
import { userHasProjectAccessInTeam } from "../middlewares/verify-project-access";
import { canUserViewTask } from "../shared/assignee-task-scope";

const mockedCanView = canUserViewTask as jest.Mock;
const mockedDb = db as unknown as { query: jest.Mock };
const mockedVisible = getVisibleProjectIds as jest.Mock;
const mockedAccess = userHasProjectAccessInTeam as jest.Mock;

const TEAM = "team-1";
const USER = "user-1";

const makeRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.send = (body: unknown) => {
    res.body = body;
    return res;
  };
  return res;
};

const row = (direction: "blocked_by" | "blocks", id: string, relatedTaskId: string, projectId: string, name: string, key: string) => ({
  direction,
  id,
  related_task_id: relatedTaskId,
  dependency_type: "blocked_by",
  task_name: name,
  task_key: key,
  project_id: projectId,
  team_id: TEAM,
});

describe("TaskdependenciesController.getTaskDependencies", () => {
  beforeEach(() => {
    mockedDb.query.mockReset();
    mockedVisible.mockReset();
    mockedAccess.mockReset();
    mockedCanView.mockReset();
    mockedCanView.mockResolvedValue(true);
  });

  const call = async () => {
    const res = makeRes();
    await TaskdependenciesController.getTaskDependencies(
      { params: { id: "task-b" }, user: { id: USER, owner: false, is_admin: false } } as any,
      res
    );
    return res;
  };

  it("returns both arrays, always present, even when there are no dependencies", async () => {
    mockedDb.query.mockResolvedValueOnce({ rows: [] });
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(res.body.done).toBe(true);
    expect(res.body.body).toEqual({ blocked_by: [], blocks: [] });
  });

  it("splits rows by direction and exposes the OTHER task as related_task_id", async () => {
    mockedDb.query.mockResolvedValueOnce({
      rows: [
        row("blocked_by", "dep-bc", "task-c", "project-1", "Task C", "P-3"),
        row("blocks", "dep-ab", "task-a", "project-1", "Task A", "P-1"),
      ],
    });
    mockedVisible.mockResolvedValueOnce(["project-1"]);
    mockedAccess.mockResolvedValue(true);

    const res = await call();
    expect(res.body.body).toEqual({
      blocked_by: [
        { id: "dep-bc", related_task_id: "task-c", task_name: "Task C", task_key: "P-3", dependency_type: "blocked_by" },
      ],
      blocks: [
        { id: "dep-ab", related_task_id: "task-a", task_name: "Task A", task_key: "P-1", dependency_type: "blocked_by" },
      ],
    });
    // The item never exposes a `task_id` field: in the table that column is the blocked task.
    expect(Object.keys(res.body.body.blocks[0])).not.toContain("task_id");
  });

  it("looks up both directions with one bound parameter and limits results to the task's team", async () => {
    mockedDb.query.mockResolvedValueOnce({ rows: [] });
    await call();
    const [sql, params] = mockedDb.query.mock.calls[0];
    expect(params).toEqual(["task-b"]);
    expect(sql).toContain("td.task_id = $1");
    expect(sql).toContain("td.related_task_id = $1");
    expect(sql).toContain("op.team_id = (SELECT p.team_id");
  });

  it("omits names and keys for tasks in projects without a view grant or without access", async () => {
    mockedDb.query.mockResolvedValueOnce({
      rows: [
        row("blocks", "dep-1", "task-a", "project-visible", "Task A", "V-1"),
        row("blocks", "dep-2", "task-x", "project-no-grant", "Secret", "N-1"),
        row("blocks", "dep-3", "task-y", "project-no-access", "Hidden", "H-1"),
      ],
    });
    mockedVisible.mockResolvedValueOnce(["project-visible", "project-no-access"]);
    mockedAccess.mockImplementation(async (projectId: string) => projectId === "project-visible");

    const res = await call();
    expect(res.body.body.blocks).toEqual([
      { id: "dep-1", related_task_id: "task-a", task_name: "Task A", task_key: "V-1", dependency_type: "blocked_by" },
      { id: "dep-2", related_task_id: "task-x", task_name: null, task_key: null, dependency_type: "blocked_by" },
      { id: "dep-3", related_task_id: "task-y", task_name: null, task_key: null, dependency_type: "blocked_by" },
    ]);
    expect(JSON.stringify(res.body)).not.toContain("Secret");
    expect(JSON.stringify(res.body)).not.toContain("Hidden");
    // No access check is spent on projects the role grant already hides.
    expect(mockedAccess).not.toHaveBeenCalledWith("project-no-grant", expect.anything(), expect.anything(), expect.anything(), expect.anything());
  });

  it("hides names of tasks that restrict_tasks_to_assignee hides from the caller, even in an accessible project", async () => {
    mockedDb.query.mockResolvedValueOnce({
      rows: [
        row("blocked_by", "dep-1", "task-mine", "project-1", "Mine", "P-1"),
        row("blocked_by", "dep-2", "task-other", "project-1", "Not mine", "P-2"),
        row("blocks", "dep-3", "task-other-2", "project-1", "Also not mine", "P-3"),
      ],
    });
    mockedVisible.mockResolvedValueOnce(["project-1"]);
    mockedAccess.mockResolvedValue(true);
    mockedCanView.mockImplementation(async (_user: string, taskId: string) => taskId === "task-mine");

    const res = await call();
    expect(res.body.body.blocked_by).toEqual([
      { id: "dep-1", related_task_id: "task-mine", task_name: "Mine", task_key: "P-1", dependency_type: "blocked_by" },
      { id: "dep-2", related_task_id: "task-other", task_name: null, task_key: null, dependency_type: "blocked_by" },
    ]);
    expect(res.body.body.blocks[0]).toMatchObject({ related_task_id: "task-other-2", task_name: null, task_key: null });
    expect(JSON.stringify(res.body)).not.toContain("Not mine");
    expect(JSON.stringify(res.body)).not.toContain("Also not mine");
    // Evaluated for the other task and the caller, with the DB-backed check (no session).
    expect(mockedCanView).toHaveBeenCalledWith(USER, "task-other");
    expect(mockedCanView).toHaveBeenCalledTimes(3);
  });

  it("does not run the task-level check for projects the caller cannot access", async () => {
    mockedDb.query.mockResolvedValueOnce({
      rows: [row("blocks", "dep-1", "task-x", "project-hidden", "Secret", "H-1")],
    });
    mockedVisible.mockResolvedValueOnce([]);
    const res = await call();
    expect(res.body.body.blocks[0].task_name).toBeNull();
    expect(mockedCanView).not.toHaveBeenCalled();
  });
});

describe("TaskdependenciesController write paths bump both tasks", () => {
  beforeEach(() => {
    mockedDb.query.mockReset();
  });

  it("saveTaskDependency bumps updated_at on the blocked task and the blocker", async () => {
    mockedDb.query.mockResolvedValue({ rows: [] });
    const res = makeRes();
    await TaskdependenciesController.saveTaskDependency(
      { user: { id: USER }, body: { task_id: "task-a", related_task_id: "task-b", dependency_type: "blocked_by" } } as any,
      res
    );
    expect(res.statusCode).toBe(200);
    const bump = mockedDb.query.mock.calls.find(([sql]) => String(sql).includes("UPDATE tasks"));
    expect(bump?.[1]).toEqual([["task-a", "task-b"]]);
  });

  it("deleteById bumps updated_at on both ends of the removed dependency", async () => {
    mockedDb.query
      .mockResolvedValueOnce({ rows: [{ task_id: "task-a" }] }) // owning task lookup
      .mockResolvedValueOnce({ rows: [{ task_id: "task-a", related_task_id: "task-b" }] }) // DELETE ... RETURNING
      .mockResolvedValueOnce({ rows: [] }); // bump
    const res = makeRes();
    await TaskdependenciesController.deleteById({ user: { id: USER }, params: { id: "dep-1" } } as any, res);
    expect(res.statusCode).toBe(200);
    const bump = mockedDb.query.mock.calls.find(([sql]) => String(sql).includes("UPDATE tasks"));
    expect(bump?.[1]).toEqual([["task-a", "task-b"]]);
  });
});
