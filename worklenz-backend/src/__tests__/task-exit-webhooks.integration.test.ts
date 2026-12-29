/**
 * Database-backed checks that subscribers learn about tasks leaving a project or changing their
 * archived state: cross-project moves, bulk archive/unarchive and sprint auto-archive. Assertions
 * are made on `webhook_deliveries` rows per subscription scope.
 *
 * Runs only when TEST_UPDATED_AFTER_DATABASE_URL points to a database that has the base schema and
 * all pg-migrations applied.
 */
import { randomUUID } from "crypto";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_UPDATED_AFTER_DATABASE_URL;
let mockPool: Pool;
let mockCronTick: () => void;

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: unknown[]) => (mockPool.query as any)(...args),
    connect: () => mockPool.connect(),
    pool: { connect: () => mockPool.connect() },
  },
}));
jest.mock("../shared/io", () => ({
  IO: { emitToProjectRoom: jest.fn(), getSocketById: jest.fn(() => null), getInstance: jest.fn(() => null) },
}));
jest.mock("../services/reporting-analytics/velocity-aggregator.service", () => ({
  scheduleVelocityUpsert: jest.fn(),
}));
jest.mock("cron", () => ({
  CronJob: jest.fn((_time: string, onTick: () => void) => {
    mockCronTick = onTick;
    return { start: jest.fn() };
  }),
}));

import TaskPhasesController from "../controllers/task-phases-controller";
import TasksController from "../controllers/tasks-controller";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import { startSprintAutoScheduleJob } from "../cron_jobs/sprint-auto-schedule-job";
import * as storage from "../shared/storage";

const integration = databaseUrl ? describe : describe.skip;

type Scope = "source" | "destination" | "workspace";

interface IDelivery {
  scope: Scope;
  event_type: string;
  event_id: string;
  payload: any;
}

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

integration("webhooks for tasks leaving a project or being archived (database)", () => {
  const suffix = randomUUID().slice(0, 8);
  const ids = {
    user: randomUUID(),
    team: randomUUID(),
    organization: randomUUID(),
    ownerRole: randomUUID(),
    source: randomUUID(),
    destination: randomUUID(),
  };
  const webhooks: Record<Scope, string> = {
    source: randomUUID(),
    destination: randomUUID(),
    workspace: randomUUID(),
  };
  const statuses = { sourceTodo: randomUUID(), sourceDone: randomUUID(), destinationTodo: randomUUID() };
  let teamMemberId: string;
  let sortOrder = 0;
  let priorityId: string;
  let actor: { user_id: string; team_member_id: string; name: string };

  const user = () => ({ id: ids.user, team_id: ids.team, team_member_id: teamMemberId, name: actor.name, owner: true });

  const addTask = async (options: { parent?: string; statusId?: string; archived?: boolean } = {}) => {
    const id = randomUUID();
    await mockPool.query(
      `INSERT INTO tasks (id, name, project_id, status_id, priority_id, reporter_id, parent_task_id, archived, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, `ex ${id.slice(0, 8)}`, ids.source, options.statusId ?? statuses.sourceTodo, priorityId, ids.user,
        options.parent ?? null, options.archived ?? false, ++sortOrder]
    );
    return id;
  };

  /** A parent with a child and a grandchild. */
  const addTree = async () => {
    const parent = await addTask();
    const child = await addTask({ parent });
    const grandchild = await addTask({ parent: child });
    return { parent, child, grandchild };
  };

  const deliveries = async (): Promise<IDelivery[]> => {
    const result = await mockPool.query(
      "SELECT webhook_id, event_type, event_id, payload FROM webhook_deliveries WHERE webhook_id = ANY($1::uuid[])",
      [Object.values(webhooks)]
    );
    const scopes = Object.keys(webhooks) as Scope[];
    return result.rows.map(row => ({ ...row, scope: scopes.find(scope => webhooks[scope] === row.webhook_id)! }));
  };

  const taskIdsFor = (rows: IDelivery[], scope: Scope) =>
    rows.filter(row => row.scope === scope).map(row => row.payload.data.task_id).sort();

  const updatedAt = async (taskIds: string[]) => {
    const result = await mockPool.query(
      "SELECT id, updated_at::text AS updated_at FROM tasks WHERE id = ANY($1::uuid[])",
      [taskIds]
    );
    return Object.fromEntries(result.rows.map(row => [row.id, row.updated_at])) as Record<string, string>;
  };

  const move = async (taskIds: string[], moveSubtasks = true) => {
    const res = makeRes();
    await TasksControllerV2.moveTasksToProject(
      {
        user: user(),
        body: {
          task_ids: taskIds,
          source_project_id: ids.source,
          destination_project_id: ids.destination,
          mapping: { status: {} },
          options: { move_subtasks: moveSubtasks, keep_assignees_if_member_exists: true, keep_labels_by_name: true },
        },
      } as any,
      res
    );
    return res;
  };

  // No `?project=` on purpose: envelope and data must come from the task rows.
  const bulkArchive = async (type: "archive" | "unarchive", taskIds: string[]) => {
    const res = makeRes();
    await TasksController.bulkArchive(
      { user: user(), query: { type }, body: { tasks: taskIds.map(id => ({ id })) } } as any,
      res
    );
    expect(res.body.done).toBe(true);
    expect(res.body.body).toEqual(taskIds);
  };

  const addSprint = async (endDate: string | null) => {
    const id = randomUUID();
    await mockPool.query(
      `INSERT INTO project_phases (id, name, color_code, project_id, sprint_status, start_date, end_date)
       VALUES ($1, $2, '#70a6f3', $3, 'active', NOW() - INTERVAL '7 days', $4)`,
      [id, `ex sprint ${id.slice(0, 8)}`, ids.source, endDate]
    );
    return id;
  };

  /** Two done tasks (auto-archived) and one open task (carried over) in the sprint. */
  const fillSprint = async (sprintId: string) => {
    const done = [await addTask({ statusId: statuses.sourceDone }), await addTask({ statusId: statuses.sourceDone })];
    const open = await addTask();
    for (const taskId of [...done, open]) {
      await mockPool.query("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [taskId, sprintId]);
    }
    return done.sort();
  };

  const expectAutoArchiveEvents = (rows: IDelivery[], done: string[], expectedActor: unknown) => {
    expect(taskIdsFor(rows, "source")).toEqual(done);
    expect(taskIdsFor(rows, "workspace")).toEqual(done);
    expect(taskIdsFor(rows, "destination")).toEqual([]);
    for (const row of rows) {
      expect(row.event_type).toBe("task.updated");
      expect(row.payload.project_id).toBe(ids.source);
      expect(row.payload.actor).toEqual(expectedActor);
      expect(row.payload.data).toEqual({
        task_id: row.payload.data.task_id,
        project_id: ids.source,
        archived: true,
        parent_task_id: null,
        priority_id: priorityId,
      });
      expect(row.payload.changes).toEqual({ archived: { old: false, new: true } });
    }
  };

  beforeAll(async () => {
    mockPool = new Pool({ connectionString: databaseUrl, options: "-c timezone=UTC" });
    const one = async (sql: string) => (await mockPool.query(sql)).rows[0].id;
    const timezone = await one("SELECT id FROM timezones LIMIT 1");
    const projectStatus = await one("SELECT id FROM sys_project_statuses LIMIT 1");
    const projectPriority = await one("SELECT id FROM sys_project_priorities LIMIT 1");
    priorityId = await one("SELECT id FROM task_priorities ORDER BY value LIMIT 1");
    const todo = await one("SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1");
    const done = await one("SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1");

    const name = `ex owner ${suffix}`;
    await mockPool.query("INSERT INTO users (id, name, email, timezone_id) VALUES ($1, $2, $3, $4)", [
      ids.user, name, `ex-${suffix}@example.test`, timezone,
    ]);
    await mockPool.query("INSERT INTO organizations (id, organization_name, user_id) VALUES ($1, $2, $3)", [
      ids.organization, `ex org ${suffix}`, ids.user,
    ]);
    await mockPool.query("INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3)", [ids.team, `ex team ${suffix}`, ids.user]);
    await mockPool.query("INSERT INTO roles (id, name, team_id, owner) VALUES ($1, 'Owner', $2, TRUE)", [ids.ownerRole, ids.team]);
    teamMemberId = (await mockPool.query(
      "INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3) RETURNING id",
      [ids.team, ids.ownerRole, ids.user]
    )).rows[0].id;
    actor = { user_id: ids.user, team_member_id: teamMemberId, name };

    for (const [id, key] of [[ids.source, `ES${suffix.slice(0, 4)}`], [ids.destination, `ED${suffix.slice(0, 4)}`]]) {
      await mockPool.query(
        `INSERT INTO projects (id, name, key, team_id, owner_id, status_id, priority_id, project_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'software')`,
        [id, `ex project ${key}`, key.toUpperCase(), ids.team, ids.user, projectStatus, projectPriority]
      );
    }
    for (const [id, statusName, projectId, category] of [
      [statuses.sourceTodo, "ex todo", ids.source, todo],
      [statuses.sourceDone, "ex done", ids.source, done],
      [statuses.destinationTodo, "ex todo", ids.destination, todo],
    ]) {
      await mockPool.query(
        "INSERT INTO task_statuses (id, name, project_id, team_id, category_id) VALUES ($1, $2, $3, $4, $5)",
        [id, statusName, projectId, ids.team, category]
      );
    }

    for (const [scope, projectId] of [["source", ids.source], ["destination", ids.destination], ["workspace", null]] as const) {
      await mockPool.query(
        `INSERT INTO webhooks (id, team_id, organization_id, project_id, name, url, secret_encrypted, events)
         VALUES ($1, $2, $3, $4, $5, 'https://example.test/hook', 'unused', ARRAY['task.updated'])`,
        [webhooks[scope], ids.team, ids.organization, projectId, `ex ${scope}`]
      );
    }
  });

  beforeEach(async () => {
    // Progress recalculation runs detached after a move and would outlive the test.
    jest.spyOn(TasksControllerV2, "refreshProjectTaskProgressValues").mockResolvedValue();
    await mockPool.query("DELETE FROM webhook_deliveries WHERE webhook_id = ANY($1::uuid[])", [Object.values(webhooks)]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (!mockPool) return;
    const projects = [ids.source, ids.destination];
    const taskFilter = "task_id IN (SELECT id FROM tasks WHERE project_id = ANY($1::uuid[]))";
    await mockPool.query("DELETE FROM webhooks WHERE team_id = $1", [ids.team]);
    await mockPool.query(`DELETE FROM task_activity_logs WHERE ${taskFilter}`, [projects]);
    await mockPool.query(`DELETE FROM task_attachments WHERE ${taskFilter}`, [projects]);
    await mockPool.query(`DELETE FROM task_phase WHERE ${taskFilter}`, [projects]);
    await mockPool.query("DELETE FROM tasks WHERE project_id = ANY($1::uuid[])", [projects]);
    await mockPool.query("DELETE FROM project_phases WHERE project_id = ANY($1::uuid[])", [projects]);
    await mockPool.query("DELETE FROM task_statuses WHERE project_id = ANY($1::uuid[])", [projects]);
    await mockPool.query("DELETE FROM projects WHERE id = ANY($1::uuid[])", [projects]);
    await mockPool.query("DELETE FROM team_members WHERE team_id = $1", [ids.team]);
    await mockPool.query("DELETE FROM roles WHERE team_id = $1", [ids.team]);
    await mockPool.query("DELETE FROM teams WHERE id = $1", [ids.team]);
    await mockPool.query("DELETE FROM organizations WHERE id = $1", [ids.organization]);
    await mockPool.query("DELETE FROM users WHERE id = $1", [ids.user]);
    await mockPool.end();
  });

  describe("move to another project", () => {
    it("delivers exactly once per moved task to the source, destination and workspace subscriptions", async () => {
      const { parent, child, grandchild } = await addTree();
      const solo = await addTask();
      const moved = [parent, child, grandchild, solo].sort();

      // Only the parent and the solo task are selected; the descendants follow.
      const res = await move([parent, solo]);
      expect(res.body.done).toBe(true);

      const rows = await deliveries();
      for (const scope of ["source", "destination", "workspace"] as const) {
        expect(taskIdsFor(rows, scope)).toEqual(moved);
      }
      const parents: Record<string, string | null> = { [parent]: null, [child]: parent, [grandchild]: child, [solo]: null };
      for (const row of rows) {
        expect(row.event_type).toBe("task.updated");
        expect(row.payload.project_id).toBe(row.scope === "source" ? ids.source : ids.destination);
        expect(row.payload.actor).toEqual(actor);
        expect(row.payload.data).toEqual({
          task_id: row.payload.data.task_id,
          source_project_id: ids.source,
          destination_project_id: ids.destination,
          parent_task_id: parents[row.payload.data.task_id],
          priority_id: priorityId,
        });
        expect(row.payload.changes).toEqual({ project_id: { old: ids.source, new: ids.destination } });
      }
      // The source event is a separate event; the workspace subscription only sees the destination one.
      const eventIds = (scope: Scope) => rows.filter(row => row.scope === scope).map(row => row.event_id).sort();
      expect(eventIds("workspace")).toEqual(eventIds("destination"));
      expect(eventIds("source").filter(id => eventIds("destination").includes(id))).toEqual([]);
    });

    it("emits nothing for a rejected move", async () => {
      const { parent } = await addTree();

      const res = await move([parent], false);

      expect(res.statusCode).toBe(400);
      expect(await deliveries()).toEqual([]);
    });

    it("emits nothing for a rolled-back move", async () => {
      const taskId = await addTask();
      await mockPool.query(
        "INSERT INTO task_attachments (name, type, task_id, team_id, project_id, uploaded_by) VALUES ('a', 'txt', $1, $2, $3, $4)",
        [taskId, ids.team, ids.source, ids.user]
      );
      const copy = jest.spyOn(storage, "copyObject").mockResolvedValue(null as never);
      jest.spyOn(console, "error").mockImplementation(() => undefined);

      const res = await move([taskId]);

      expect(copy).toHaveBeenCalled();
      expect(res.body.done).toBe(false);
      const task = await mockPool.query("SELECT project_id FROM tasks WHERE id = $1", [taskId]);
      expect(task.rows[0].project_id).toBe(ids.source);
      expect(await deliveries()).toEqual([]);
    });
  });

  describe("bulk archive and unarchive", () => {
    it.each([
      ["archive", true],
      ["unarchive", false],
    ] as const)("%s emits once per changed task, bumps the cursor and ignores a repeat", async (type, archived) => {
      const { parent, child, grandchild } = await addTree();
      const tree = [parent, child, grandchild];
      // One descendant is already in the target state.
      const unchanged = await addTask({ parent, archived });
      await mockPool.query("UPDATE tasks SET archived = $2 WHERE id = ANY($1::uuid[])", [tree, !archived]);
      const before = await updatedAt([...tree, unchanged]);
      const cursor: string = (await mockPool.query(
        `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`
      )).rows[0].now;

      await bulkArchive(type, [parent]);

      const rows = await deliveries();
      const changed = [...tree].sort();
      expect(taskIdsFor(rows, "source")).toEqual(changed);
      expect(taskIdsFor(rows, "workspace")).toEqual(changed);
      expect(taskIdsFor(rows, "destination")).toEqual([]);
      const parents: Record<string, string | null> = { [parent]: null, [child]: parent, [grandchild]: child };
      for (const row of rows) {
        expect(row.event_type).toBe("task.updated");
        expect(row.payload.project_id).toBe(ids.source);
        expect(row.payload.actor).toEqual(actor);
        expect(row.payload.data).toEqual({
          task_id: row.payload.data.task_id,
          project_id: ids.source,
          archived,
          parent_task_id: parents[row.payload.data.task_id],
          priority_id: priorityId,
        });
        expect(row.payload.changes).toEqual({ archived: { old: !archived, new: archived } });
      }

      const after = await updatedAt([...tree, unchanged]);
      for (const id of tree) expect(after[id]).not.toBe(before[id]);
      expect(after[unchanged]).toBe(before[unchanged]);

      const list = makeRes();
      await TasksControllerV2.getTasksV3(
        {
          user: user(),
          params: { id: ids.source },
          query: { group: "status", updated_after: cursor, include_archived: "true", isSubtasksInclude: "true" },
        } as any,
        list
      );
      expect(list.body.body.allTasks.map((task: { id: string }) => task.id).sort()).toEqual(changed);

      await bulkArchive(type, [parent]);
      expect(await deliveries()).toHaveLength(rows.length);
      expect(await updatedAt([...tree, unchanged])).toEqual(after);
    });
  });

  describe("sprint completion auto-archive", () => {
    it("emits one event per archived task with the requester as actor on manual completion", async () => {
      const sprintId = await addSprint(null);
      const done = await fillSprint(sprintId);

      const res = makeRes();
      await TaskPhasesController.completeSprint(
        { user: user(), params: { id: sprintId }, query: { id: ids.source }, body: {} } as any,
        res
      );

      expect(res.body.done).toBe(true);
      expect(res.body.body.archived_count).toBe(done.length);
      expectAutoArchiveEvents(await deliveries(), done, actor);
    });

    it("emits one event per archived task with a null actor from the cron job", async () => {
      await mockPool.query("UPDATE projects SET auto_start_complete_sprints = TRUE WHERE id = $1", [ids.source]);
      const sprintId = await addSprint(new Date(Date.now() - 60_000).toISOString());
      const done = await fillSprint(sprintId);
      jest.spyOn(console, "log").mockImplementation(() => undefined);

      startSprintAutoScheduleJob();
      mockCronTick();
      // The tick is fire-and-forget: wait for both deliveries of every archived task.
      const deadline = Date.now() + 10_000;
      while ((await deliveries()).length < done.length * 2 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }

      expectAutoArchiveEvents(await deliveries(), done, null);
    });
  });
});
