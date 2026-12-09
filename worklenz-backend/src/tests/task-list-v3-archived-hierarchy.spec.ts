import { NextFunction, Request, Response } from "express";
import { PoolClient } from "pg";
import db from "../config/db";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import * as assigneeScope from "../shared/assignee-task-scope";
import safeControllerFunction from "../shared/safe-controller-function";

interface ArchivedTaskNode {
  id: string;
  name: string;
  show_sub_tasks: boolean;
  sub_tasks_count: number;
  sub_tasks: ArchivedTaskNode[];
  is_parent_container?: boolean;
  parent_task_container_id?: string;
}

const makeDbRow = (
  id: string,
  name: string,
  parentTaskId: string | null,
  sortOrder: number,
  extra: Record<string, unknown> = {}
) => ({
  id,
  name,
  task_key: `PRJ-${sortOrder}`,
  status: "status-1",
  status_name: "To Do",
  status_color: "#cccccc",
  priority: "priority-1",
  priority_value: 1,
  priority_color: "#ff9900",
  parent_task_id: parentTaskId,
  is_sub_task: parentTaskId !== null,
  archived: true,
  sort_order: sortOrder,
  sub_tasks_count: 0,
  sub_tasks: [],
  assignees: [],
  labels: [],
  attachments: [],
  custom_column_values: {},
  ...extra,
});

const callGetTasksV3Archived = async (rows: Record<string, unknown>[]) => {
  const query = jest.fn().mockImplementation((sql: string) => {
    if (sql.includes("WITH RECURSIVE") || sql.includes("FROM tasks")) {
      return Promise.resolve({ rows });
    }
    return Promise.resolve({ rows: [] });
  });
  const release = jest.fn();
  jest.spyOn(db, "connect").mockResolvedValue({ query, release } as unknown as PoolClient);
  jest.spyOn(assigneeScope, "resolveAssigneeTaskScope").mockResolvedValue({
    applyFilter: false,
    teamMemberId: null,
  });
  jest.spyOn(TasksControllerV2, "getGroups").mockResolvedValue([
    {
      id: "status-1",
      name: "To Do",
      category_id: "cat-1",
      color_code: "#cccccc",
    },
  ] as never);

  const req = {
    params: { id: "d144234b-83e0-4e1b-96f9-7f90fdfc9996" },
    query: { archived: "true", group: "status" },
    user: { id: "00000000-0000-0000-0000-000000000000" },
  } as unknown as Request;

  let status = 0;
  const response = await new Promise<{
    done: boolean;
    body: { allTasks: ArchivedTaskNode[]; totalTasks: number };
  }>((resolve, reject) => {
    const res = {
      status: (value: number) => {
        status = value;
        return res;
      },
      send: resolve,
    } as unknown as Response;
    safeControllerFunction(TasksControllerV2.getTasksV3)(req, res, reject as NextFunction);
  });

  return { status, response };
};

describe("TasksControllerV2.getTasksV3 archived hierarchy", () => {
  afterEach(() => jest.restoreAllMocks());

  it("recursively attaches archived subtasks across a full 9-level chain", async () => {
    const chainRows = Array.from({ length: 9 }, (_, index) => {
      const level = index + 1;
      return makeDbRow(
        `task-level-${level}`,
        `Level ${level}`,
        level === 1 ? null : `task-level-${level - 1}`,
        level
      );
    });

    // Reverse row order to verify attachment does not depend on query row ordering.
    const { status, response } = await callGetTasksV3Archived([...chainRows].reverse());

    expect(status).toBe(200);
    expect(response.done).toBe(true);
    expect(response.body.allTasks).toHaveLength(1);

    let current: ArchivedTaskNode | undefined = response.body.allTasks[0];
    for (let level = 1; level <= 9; level += 1) {
      expect(current).toBeDefined();
      expect(current?.id).toBe(`task-level-${level}`);
      if (level < 9) {
        expect(current?.show_sub_tasks).toBe(true);
        expect(current?.sub_tasks_count).toBe(1);
        expect(current?.sub_tasks).toHaveLength(1);
        current = current?.sub_tasks[0];
      } else {
        expect(current?.sub_tasks).toHaveLength(0);
      }
    }
  });

  it("attaches archived descendants below an active parent container across 4+ levels", async () => {
    jest.spyOn(db, "query").mockResolvedValue({
      rows: [{ progress_value: 40, complete_ratio: 40, is_complete: false }],
    } as never);

    const rows = [
      makeDbRow("archived-l2", "Archived L2", "active-l1", 1, {
        parent_task_name: "Active L1",
        parent_task_key: "PRJ-0",
        parent_task_archived: false,
      }),
      makeDbRow("archived-l3", "Archived L3", "archived-l2", 2),
      makeDbRow("archived-l4", "Archived L4", "archived-l3", 3),
      makeDbRow("archived-l5", "Archived L5", "archived-l4", 4),
    ];

    const { status, response } = await callGetTasksV3Archived(rows);

    expect(status).toBe(200);
    expect(response.done).toBe(true);
    expect(response.body.allTasks).toHaveLength(1);

    const syntheticRoot = response.body.allTasks[0];
    expect(syntheticRoot.is_parent_container).toBe(true);
    expect(syntheticRoot.parent_task_container_id).toBe("active-l1");
    expect(syntheticRoot.sub_tasks[0]?.id).toBe("archived-l2");
    expect(syntheticRoot.sub_tasks[0]?.sub_tasks[0]?.id).toBe("archived-l3");
    expect(syntheticRoot.sub_tasks[0]?.sub_tasks[0]?.sub_tasks[0]?.id).toBe("archived-l4");
    expect(syntheticRoot.sub_tasks[0]?.sub_tasks[0]?.sub_tasks[0]?.sub_tasks[0]?.id).toBe(
      "archived-l5"
    );
  });
});
