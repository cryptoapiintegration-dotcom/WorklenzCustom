/**
 * Database-backed checks for TAS-52 (full schema + migrations required):
 *  - `updated_after` cursor on the task list query (filtering, (updated_at, id) ordering, ties)
 *  - the index/trigger migration (index used by EXPLAIN, child-row bumps)
 *  - reverse task dependencies (`blocked_by` / `blocks`) and the existing self/cycle guards
 *
 * Runs only when TEST_UPDATED_AFTER_DATABASE_URL points to a database that has the base schema and
 * all pg-migrations applied. The role must be allowed to `SET session_replication_role` (superuser),
 * which is used to insert tasks with chosen updated_at values.
 */
import { randomUUID } from "crypto";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_UPDATED_AFTER_DATABASE_URL;
let mockPool: Pool;

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: unknown[]) => (mockPool.query as any)(...args),
    connect: () => mockPool.connect(),
  },
}));

import TasksControllerV2 from "../controllers/tasks-controller-v2";
import TaskdependenciesController from "../controllers/task-dependencies-controller";

const integration = databaseUrl ? describe : describe.skip;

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

integration("updated_after cursor and reverse dependencies (database)", () => {
  const suffix = randomUUID().slice(0, 8);
  const ids = {
    user: randomUUID(),
    otherUser: randomUUID(),
    team: randomUUID(),
    ownerRole: randomUUID(),
    memberRole: randomUUID(),
    project: randomUUID(),
    otherProject: randomUUID(),
    foreignTeam: randomUUID(),
    foreignProject: randomUUID(),
  };
  const taskIds = Array.from({ length: 6 }, () => randomUUID()).sort();
  const [t1, t2, t3, t4, t5, t6] = taskIds;
  let statusId: string;
  let priorityId: string;
  let ownerMemberId: string;

  const replica = async (sql: string, params: unknown[] = []) => {
    const client = await mockPool.connect();
    try {
      await client.query("SET session_replication_role = replica");
      return await client.query(sql, params);
    } finally {
      await client.query("RESET session_replication_role").catch(() => undefined);
      client.release();
    }
  };

  beforeAll(async () => {
    mockPool = new Pool({ connectionString: databaseUrl, options: "-c timezone=UTC" });
    const tz = (await mockPool.query("SELECT id FROM timezones LIMIT 1")).rows[0].id;
    const projectStatus = (await mockPool.query("SELECT id FROM sys_project_statuses LIMIT 1")).rows[0].id;
    priorityId = (await mockPool.query("SELECT id FROM task_priorities ORDER BY value LIMIT 1")).rows[0].id;
    const category = (await mockPool.query("SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1")).rows[0].id;

    for (const [id, name] of [[ids.user, "owner"], [ids.otherUser, "member"]]) {
      await mockPool.query("INSERT INTO users (id, name, email, timezone_id) VALUES ($1, $2, $3, $4)", [
        id, `ua ${name} ${suffix}`, `ua-${name}-${suffix}@example.test`, tz,
      ]);
    }
    await mockPool.query("INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3), ($4, $5, $3)", [
      ids.team, `ua team ${suffix}`, ids.user, ids.foreignTeam, `ua foreign ${suffix}`,
    ]);
    await mockPool.query(
      "INSERT INTO roles (id, name, team_id, owner) VALUES ($1, 'Owner', $3, TRUE), ($2, 'Member', $3, FALSE)",
      [ids.ownerRole, ids.memberRole, ids.team]
    );
    ownerMemberId = (await mockPool.query(
      "INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3) RETURNING id",
      [ids.team, ids.ownerRole, ids.user]
    )).rows[0].id;
    await mockPool.query("INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3)", [
      ids.team, ids.memberRole, ids.otherUser,
    ]);

    const projectPriority = (await mockPool.query("SELECT id FROM sys_project_priorities LIMIT 1")).rows[0].id;
    for (const [id, teamId, key] of [
      [ids.project, ids.team, `UA${suffix.slice(0, 4)}`.toUpperCase()],
      [ids.otherProject, ids.team, `UB${suffix.slice(0, 4)}`.toUpperCase()],
      [ids.foreignProject, ids.foreignTeam, `UF${suffix.slice(0, 4)}`.toUpperCase()],
    ]) {
      await mockPool.query(
        "INSERT INTO projects (id, name, key, team_id, owner_id, status_id, priority_id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [id, `ua project ${key}`, key, teamId, ids.user, projectStatus, projectPriority]
      );
    }
    statusId = randomUUID();
    await mockPool.query(
      "INSERT INTO task_statuses (id, name, project_id, team_id, category_id) VALUES ($1, 'ua todo', $2, $3, $4)",
      [statusId, ids.project, ids.team, category]
    );
    const otherStatus = randomUUID();
    await mockPool.query(
      "INSERT INTO task_statuses (id, name, project_id, team_id, category_id) VALUES ($1, 'ua todo', $2, $3, $4)",
      [otherStatus, ids.otherProject, ids.team, category]
    );
    const foreignStatus = randomUUID();
    await mockPool.query(
      "INSERT INTO task_statuses (id, name, project_id, team_id, category_id) VALUES ($1, 'ua todo', $2, $3, $4)",
      [foreignStatus, ids.foreignProject, ids.foreignTeam, category]
    );

    // t1..t5 live in `project` with chosen updated_at values (t2 and t3 tie), t6 in the private project.
    const rows: Array<[string, string, string, string, string]> = [
      [t1, ids.project, statusId, "2026-01-01T10:00:00.000000Z", "t1"],
      [t2, ids.project, statusId, "2026-01-01T11:00:00.000000Z", "t2"],
      [t3, ids.project, statusId, "2026-01-01T11:00:00.000000Z", "t3"],
      [t4, ids.project, statusId, "2026-01-01T11:00:00.000001Z", "t4"],
      [t5, ids.project, statusId, "2026-01-01T12:00:00.000000Z", "t5"],
      [t6, ids.otherProject, otherStatus, "2026-01-01T09:00:00.000000Z", "t6"],
    ];
    for (const [id, projectId, taskStatus, updatedAt, name] of rows) {
      await replica(
        `INSERT INTO tasks (id, name, project_id, status_id, priority_id, reporter_id, task_no, updated_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 0, $7::timestamptz, $7::timestamptz)`,
        [id, `ua ${name}`, projectId, taskStatus, priorityId, ids.user, updatedAt]
      );
    }
    // task_no and sort_order are assigned by BEFORE INSERT triggers that replica mode skipped.
    await replica(
      `UPDATE tasks SET task_no = sub.n, sort_order = sub.n
       FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY name) AS n FROM tasks WHERE id = ANY($1::uuid[])) sub
       WHERE tasks.id = sub.id`,
      [taskIds]
    );
  });

  afterAll(async () => {
    if (!mockPool) return;
    await mockPool.query("DELETE FROM task_dependencies WHERE task_id = ANY($1::uuid[]) OR related_task_id = ANY($1::uuid[])", [taskIds]);
    await mockPool.query("DELETE FROM tasks WHERE project_id = ANY($1::uuid[])", [[ids.project, ids.otherProject, ids.foreignProject]]);
    await mockPool.query("DELETE FROM projects WHERE id = ANY($1::uuid[])", [[ids.project, ids.otherProject, ids.foreignProject]]);
    await mockPool.query("DELETE FROM team_members WHERE team_id = $1", [ids.team]);
    await mockPool.query("DELETE FROM roles WHERE team_id = $1", [ids.team]);
    await mockPool.query("DELETE FROM teams WHERE id = ANY($1::uuid[])", [[ids.team, ids.foreignTeam]]);
    await mockPool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[ids.user, ids.otherUser]]);
    await mockPool.end();
  });

  const runListQuery = async (options: Record<string, unknown>) => {
    const { query, params } = (TasksControllerV2 as any).getQuery(ids.user, { group: "status", ...options }, ids.project);
    const result: any = await mockPool.query(query, params);
    return result.rows.map((row: { id: string }) => row.id);
  };

  describe("updated_after on the task list query", () => {
    it("without the cursor the query is unchanged and returns every task of the project", async () => {
      const returned = await runListQuery({});
      expect([...returned].sort()).toEqual([t1, t2, t3, t4, t5].sort());
    });

    it("returns only tasks with updated_at >= cursor, ordered by (updated_at ASC, id ASC), including a tie", async () => {
      const returned = await runListQuery({ updated_after: "2026-01-01T11:00:00Z" });
      // t2 and t3 tie on updated_at and are ordered by id; t4 is 1 microsecond later; t5 last; t1 is excluded.
      expect(returned).toEqual([t2, t3, t4, t5]);
    });

    it("compares timestamps with microsecond precision", async () => {
      expect(await runListQuery({ updated_after: "2026-01-01T11:00:00.000001Z" })).toEqual([t4, t5]);
      expect(await runListQuery({ updated_after: "2026-01-01T11:00:00.000002Z" })).toEqual([t5]);
    });

    it("accepts an explicit offset and normalizes it to UTC", async () => {
      expect(await runListQuery({ updated_after: "2026-01-01T14:00:00+02:00" })).toEqual([t5]);
    });

    it("overrides a requested sort so the cursor order stays stable", async () => {
      expect(await runListQuery({ updated_after: "2026-01-01T11:00:00Z", field: "name", order: "desc" })).toEqual([t2, t3, t4, t5]);
    });

    it("keeps the grouped response shape and orders tasks inside a group by (updated_at, id)", async () => {
      const res = makeRes();
      await TasksControllerV2.getTasksV3(
        {
          user: { id: ids.user, team_id: ids.team, owner: true, is_admin: true },
          params: { id: ids.project },
          query: { group: "status", updated_after: "2026-01-01T11:00:00Z" },
        } as any,
        res
      );
      expect(res.statusCode).toBe(200);
      const tasks = (res.body.body.allTasks as Array<{ id: string }>).map(task => task.id);
      expect(tasks).toEqual([t2, t3, t4, t5]);
      expect(Array.isArray(res.body.body.groups)).toBe(true);
    });

    it("EXPLAIN of the filtered query uses idx_tasks_project_updated_at", async () => {
      const client = await mockPool.connect();
      try {
        await client.query("SET enable_seqscan = off");
        // The index is the only one that returns this order. Without this the planner may pick a
        // smaller project index and sort, once updates by other suites have grown this one.
        await client.query("SET enable_sort = off");
        const plan = await client.query(
          `EXPLAIN SELECT t.id FROM tasks t
           WHERE t.project_id = $1 AND t.updated_at >= $2::timestamptz
           ORDER BY t.updated_at ASC, t.id ASC`,
          [ids.project, "2026-01-01T11:00:00.000000Z"]
        );
        const text = plan.rows.map((row: { "QUERY PLAN": string }) => row["QUERY PLAN"]).join("\n");
        expect(text).toContain("idx_tasks_project_updated_at");
      } finally {
        await client.query("RESET enable_seqscan");
        await client.query("RESET enable_sort");
        client.release();
      }
    });
  });

  describe("child-row changes bump tasks.updated_at (cursor visibility)", () => {
    const updatedAt = async (taskId: string) =>
      (await mockPool.query("SELECT updated_at FROM tasks WHERE id = $1", [taskId])).rows[0].updated_at as Date;

    it("bumps the task for assignee, label and comment insert/update/delete", async () => {
      const taskId = t1;
      const projectMemberId = (await mockPool.query(
        "INSERT INTO project_members (project_id, team_member_id, role_id, project_access_level_id) VALUES ($1, $2, $3, (SELECT id FROM project_access_levels LIMIT 1)) RETURNING id",
        [ids.project, ownerMemberId, ids.memberRole]
      )).rows[0].id;
      const label = (await mockPool.query(
        "INSERT INTO team_labels (name, color_code, team_id) VALUES ($1, '#fff', $2) RETURNING id",
        [`ua-label-${suffix}`, ids.team]
      )).rows[0].id;

      let previous = await updatedAt(taskId);
      const expectBump = async (action: () => Promise<unknown>) => {
        await action();
        const current = await updatedAt(taskId);
        expect(current.getTime()).toBeGreaterThan(previous.getTime());
        previous = current;
      };

      await expectBump(() => mockPool.query(
        "INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)",
        [taskId, projectMemberId, ownerMemberId, ids.user]
      ));
      await expectBump(() => mockPool.query("DELETE FROM tasks_assignees WHERE task_id = $1", [taskId]));
      await expectBump(() => mockPool.query("INSERT INTO task_labels (task_id, label_id) VALUES ($1, $2)", [taskId, label]));
      await expectBump(() => mockPool.query("DELETE FROM task_labels WHERE task_id = $1", [taskId]));
      const commentId = (await mockPool.query(
        "INSERT INTO task_comments (user_id, team_member_id, task_id) VALUES ($1, $2, $3) RETURNING id",
        [ids.user, ownerMemberId, taskId]
      )).rows[0].id;
      previous = await updatedAt(taskId);
      await expectBump(() => mockPool.query("UPDATE task_comments SET is_deleted = TRUE, updated_at = NOW() WHERE id = $1", [commentId]));
      await expectBump(() => mockPool.query("DELETE FROM task_comments WHERE id = $1", [commentId]));

      await mockPool.query("DELETE FROM team_labels WHERE id = $1", [label]);
      await mockPool.query("DELETE FROM project_members WHERE id = $1", [projectMemberId]);
    });
  });

  describe("GET /task-dependencies/:id", () => {
    const add = (blocked: string, blocker: string) =>
      mockPool.query("SELECT insert_task_dependency($1, $2, 'blocked_by')", [blocked, blocker]);
    const fetchDependencies = async (taskId: string, user: Record<string, unknown> = { id: ids.user, owner: true, is_admin: true }) => {
      const res = makeRes();
      await TaskdependenciesController.getTaskDependencies({ params: { id: taskId }, user } as any, res);
      expect(res.statusCode).toBe(200);
      return res.body.body as { blocked_by: any[]; blocks: any[] };
    };

    it("returns both arrays for a chain A -> B -> C (A blocked by B, B blocked by C)", async () => {
      const [a, b, c] = [t1, t2, t3];
      await add(a, b);
      await add(b, c);

      const forA = await fetchDependencies(a);
      expect(forA.blocked_by.map(item => item.related_task_id)).toEqual([b]);
      expect(forA.blocks).toEqual([]);

      const forB = await fetchDependencies(b);
      expect(forB.blocked_by.map(item => item.related_task_id)).toEqual([c]);
      expect(forB.blocks.map(item => item.related_task_id)).toEqual([a]);
      expect(forB.blocked_by[0]).toEqual({
        id: expect.any(String),
        related_task_id: c,
        task_name: "ua t3",
        task_key: expect.stringMatching(/^UA[A-Z0-9]+-\d+$/),
        dependency_type: "blocked_by",
      });

      const forC = await fetchDependencies(c);
      expect(forC.blocked_by).toEqual([]);
      expect(forC.blocks.map(item => item.related_task_id)).toEqual([b]);
    });

    it("always returns both arrays, empty when there are no dependencies", async () => {
      expect(await fetchDependencies(t5)).toEqual({ blocked_by: [], blocks: [] });
    });

    it("omits name and key of a task in a project the caller cannot access, and drops other teams", async () => {
      // t4 (project) is blocked by t6 (private project in the same team) and by a foreign-team task.
      const foreignTask = randomUUID();
      await replica(
        `INSERT INTO tasks (id, name, project_id, status_id, priority_id, reporter_id, task_no)
         SELECT $1, 'foreign', $2, ts.id, $3, $4, 1 FROM task_statuses ts WHERE ts.project_id = $2 LIMIT 1`,
        [foreignTask, ids.foreignProject, priorityId, ids.user]
      );
      await add(t4, t6);
      await add(t4, foreignTask);

      const asOwner = await fetchDependencies(t4);
      expect(asOwner.blocked_by.map(item => item.related_task_id)).toEqual([t6]);
      expect(asOwner.blocked_by[0].task_name).toBe("ua t6");

      // A plain member who is not in `otherProject` still gets the dependency but not the name.
      const asMember = await fetchDependencies(t4, { id: ids.otherUser, owner: false, is_admin: false });
      expect(asMember.blocked_by).toEqual([
        { id: expect.any(String), related_task_id: t6, task_name: null, task_key: null, dependency_type: "blocked_by" },
      ]);

      await mockPool.query("DELETE FROM task_dependencies WHERE task_id = $1", [t4]);
      await mockPool.query("DELETE FROM tasks WHERE id = $1", [foreignTask]);
    });

    it("applies restrict_tasks_to_assignee: a restricted member only sees names of tasks assigned to them", async () => {
      // Chain from the first test: t1 is blocked by t2, t2 is blocked by t3. The caller is assigned to t2 and t1 only.
      const memberUser = { id: ids.otherUser, owner: false, is_admin: false };
      const otherMemberId = (await mockPool.query(
        "SELECT id FROM team_members WHERE team_id = $1 AND user_id = $2", [ids.team, ids.otherUser]
      )).rows[0].id;
      const projectMemberId = (await mockPool.query(
        `INSERT INTO project_members (project_id, team_member_id, role_id, project_access_level_id)
         VALUES ($1, $2, $3, (SELECT id FROM project_access_levels WHERE key = 'MEMBER')) RETURNING id`,
        [ids.project, otherMemberId, ids.memberRole]
      )).rows[0].id;
      for (const taskId of [t2, t1]) {
        await mockPool.query(
          "INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)",
          [taskId, projectMemberId, otherMemberId, ids.user]
        );
      }

      try {
        // Setting OFF: the member is a plain project member and sees both neighbours.
        const open = await fetchDependencies(t2, memberUser);
        expect(open.blocked_by.map(item => item.task_name)).toEqual(["ua t3"]);
        expect(open.blocks.map(item => item.task_name)).toEqual(["ua t1"]);

        await mockPool.query("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1", [ids.project]);

        const restricted = await fetchDependencies(t2, memberUser);
        // t3 is not assigned to the caller: row kept, name and key hidden.
        expect(restricted.blocked_by).toEqual([
          { id: expect.any(String), related_task_id: t3, task_name: null, task_key: null, dependency_type: "blocked_by" },
        ]);
        // t1 is assigned to the caller: name stays visible.
        expect(restricted.blocks).toEqual([
          { id: expect.any(String), related_task_id: t1, task_name: "ua t1", task_key: expect.stringMatching(/^UA[A-Z0-9]+-\d+$/), dependency_type: "blocked_by" },
        ]);
        expect(JSON.stringify(restricted)).not.toContain("ua t3");

        // The workspace owner is exempt from the assignee scope.
        const asOwner = await fetchDependencies(t2);
        expect(asOwner.blocked_by.map(item => item.task_name)).toEqual(["ua t3"]);
      } finally {
        await mockPool.query("UPDATE projects SET restrict_tasks_to_assignee = FALSE WHERE id = $1", [ids.project]);
        await mockPool.query("DELETE FROM tasks_assignees WHERE project_member_id = $1", [projectMemberId]);
        await mockPool.query("DELETE FROM project_members WHERE id = $1", [projectMemberId]);
      }
    });

    it("keeps rejecting self-dependencies and direct cycles", async () => {
      await expect(add(t5, t5)).rejects.toThrow(/SELF_DEPENDENCY/);
      await add(t5, t6);
      await expect(add(t6, t5)).rejects.toThrow(/CIRCULAR_DEPENDENCY/);
      await expect(add(t5, t6)).rejects.toThrow(/DEPENDENCY_EXISTS/);
      await mockPool.query("DELETE FROM task_dependencies WHERE task_id = $1", [t5]);
    });
  });
});
