/**
 * Database-backed checks for the "Assigned by me" -> "Recently completed" list (full schema + migrations required):
 * who is listed, who is recorded as "completed by", and that PUT /tasks/:id keeps the assigner.
 *
 * Runs only when TEST_UPDATED_AFTER_DATABASE_URL points to a database that has the base schema and
 * all pg-migrations applied.
 */
import { randomUUID } from "crypto";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_UPDATED_AFTER_DATABASE_URL;
let mockPool: Pool;

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: unknown[]) => (mockPool.query as any)(...args),
    pool: { connect: () => mockPool.connect() },
  },
}));

// Webhooks and notifications are side effects of the update route that these checks do not cover.
jest.mock("../services/webhooks/domain-event-emitter", () => ({
  DomainEventEmitter: { emit: jest.fn(), buildActorFromRequest: jest.fn(), resolveTeamIdByProject: jest.fn() },
}));
jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: { createTaskUpdate: jest.fn() },
}));

import HomePageController from "../controllers/home-page-controller";
import TasksController from "../controllers/tasks-controller";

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
  res.set = () => res;
  return res;
};

integration("recently completed tasks assigned by me (database)", () => {
  const suffix = randomUUID().slice(0, 8);
  const users = { lead: randomUUID(), mate: randomUUID(), member: randomUUID(), outsider: randomUUID() };
  type UserKey = keyof typeof users;
  const team = randomUUID();
  const foreignTeam = randomUUID();
  const members = {} as Record<UserKey, string>;
  const projectIds: string[] = [];
  const statuses: Record<string, { todo: string; done: string; closed: string; cancelled: string }> = {};
  let priorityId: string;
  let project: string;
  let sortOrder = 0;

  const sessionOf = (user: UserKey) => ({
    id: users[user],
    team_id: user === "outsider" ? foreignTeam : team,
    team_member_id: members[user],
    owner: user === "lead" || user === "outsider",
    is_admin: false,
  });

  const createProject = async (label: string) => {
    const id = randomUUID();
    const key = `C${label}${suffix.slice(0, 4)}`.toUpperCase();
    const projectStatus = (await mockPool.query("SELECT id FROM sys_project_statuses LIMIT 1")).rows[0].id;
    const projectPriority = (await mockPool.query("SELECT id FROM sys_project_priorities LIMIT 1")).rows[0].id;
    await mockPool.query(
      "INSERT INTO projects (id, name, key, team_id, owner_id, status_id, priority_id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [id, `cm project ${key}`, key, team, users.lead, projectStatus, projectPriority]
    );
    const category = async (condition: string) =>
      (await mockPool.query(`SELECT id FROM sys_task_status_categories WHERE ${condition} LIMIT 1`)).rows[0].id;
    const addStatus = async (name: string, condition: string) =>
      (await mockPool.query(
        "INSERT INTO task_statuses (name, project_id, team_id, category_id) VALUES ($1, $2, $3, $4) RETURNING id",
        [`cm ${name}`, id, team, await category(condition)]
      )).rows[0].id as string;
    statuses[id] = {
      todo: await addStatus("todo", "is_todo IS TRUE"),
      done: await addStatus("done", "is_done IS TRUE"),
      closed: await addStatus("closed", "is_done IS TRUE"),
      cancelled: await addStatus("cancelled", "is_cancelled IS TRUE"),
    };
    projectIds.push(id);
    return id;
  };

  const assign = (taskId: string, projectId: string, assignee: UserKey, assigner: UserKey) =>
    mockPool.query("SELECT create_task_assignee($1, $2, $3, $4)", [members[assignee], projectId, taskId, users[assigner]]);

  // A task that `assigner` handed to `assignee`.
  const createTask = async (
    options: { name?: string; assignee?: UserKey; assigner?: UserKey; projectId?: string } = {}
  ) => {
    const { name = "cm task", assignee = "mate", assigner = "lead", projectId = project } = options;
    const id = (await mockPool.query(
      "INSERT INTO tasks (name, project_id, status_id, priority_id, reporter_id, sort_order) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
      [name, projectId, statuses[projectId].todo, priorityId, users[assigner], ++sortOrder]
    )).rows[0].id as string;
    await assign(id, projectId, assignee, assigner);
    return id;
  };

  // A status change that writes no activity log.
  const setStatus = async (taskId: string, status: "todo" | "done" | "closed" | "cancelled", projectId = project) => {
    await mockPool.query("UPDATE tasks SET status_id = $2 WHERE id = $1", [taskId, statuses[projectId][status]]);
  };

  const completedTask = async (options: Parameters<typeof createTask>[0] = {}) => {
    const id = await createTask(options);
    await setStatus(id, "done", options.projectId);
    return id;
  };

  const logStatus = (taskId: string, user: UserKey, from: "todo" | "done", to: "done" | "closed", age = "0 seconds") =>
    mockPool.query(
      `INSERT INTO task_activity_logs (task_id, team_id, project_id, attribute_type, user_id, log_type, old_value, new_value, created_at)
       VALUES ($1, $2, $3, 'status', $4, 'update', $5, $6, NOW() - $7::INTERVAL)`,
      [taskId, team, project, users[user], statuses[project][from], statuses[project][to], age]
    );

  // What PUT /tasks/:id does once the validator has filled the body.
  const putTask = async (
    editor: UserKey,
    taskId: string,
    changes: { name?: string; status?: "todo" | "done"; assignees?: UserKey[]; guarded?: boolean }
  ) => {
    const current = (await mockPool.query(
      "SELECT name, status_id, project_id, updated_at::TEXT AS updated_at FROM tasks WHERE id = $1",
      [taskId]
    )).rows[0];
    const assigned = (await mockPool.query("SELECT team_member_id FROM tasks_assignees WHERE task_id = $1", [taskId])).rows;
    const res = makeRes();
    await TasksController.update(
      {
        params: { id: taskId },
        query: {},
        user: sessionOf(editor),
        body: {
          name: changes.name ?? current.name,
          priority_id: priorityId,
          status_id: changes.status ? statuses[current.project_id][changes.status] : current.status_id,
          project_id: current.project_id,
          team_id: team,
          reporter_id: users[editor],
          total_minutes: 0,
          inline: false,
          labels: [],
          assignees: changes.assignees
            ? changes.assignees.map(user => members[user])
            : assigned.map(row => row.team_member_id),
          ...(changes.guarded ? { expected_updated_at: current.updated_at } : {}),
        },
      } as any,
      res
    );
    expect(res.body).toMatchObject({ done: true });
  };

  const listFor = async (user: UserKey, query: Record<string, unknown> = {}) => {
    const res = makeRes();
    await HomePageController.getCompletedAssignedByMe({ user: sessionOf(user), query } as any, res);
    expect(res.body.done).toBe(true);
    return res.body.body as { total: number; tasks: any[] };
  };
  const idsFor = async (user: UserKey, query: Record<string, unknown> = {}) =>
    (await listFor(user, query)).tasks.map(task => task.id);

  const optionsFor = async (user: UserKey) => {
    const res = makeRes();
    await HomePageController.getCompletedAssignedByMeFilterOptions({ user: sessionOf(user), query: {} } as any, res);
    expect(res.body.done).toBe(true);
    return res.body.body as { projects: any[]; assignees: any[] };
  };

  const assigners = async (taskId: string) => {
    const result = await mockPool.query("SELECT team_member_id, assigned_by FROM tasks_assignees WHERE task_id = $1", [taskId]);
    return Object.fromEntries(result.rows.map(row => [row.team_member_id, row.assigned_by]));
  };

  beforeAll(async () => {
    mockPool = new Pool({ connectionString: databaseUrl, options: "-c timezone=UTC" });
    const tz = (await mockPool.query("SELECT id FROM timezones LIMIT 1")).rows[0].id;
    priorityId = (await mockPool.query("SELECT id FROM task_priorities ORDER BY value LIMIT 1")).rows[0].id;

    for (const [name, id] of Object.entries(users)) {
      await mockPool.query("INSERT INTO users (id, name, email, timezone_id) VALUES ($1, $2, $3, $4)", [
        id, `cm ${name} ${suffix}`, `cm-${name}-${suffix}@example.test`, tz,
      ]);
    }
    await mockPool.query("INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3), ($4, $5, $6)", [
      team, `cm team ${suffix}`, users.lead, foreignTeam, `cm foreign ${suffix}`, users.outsider,
    ]);
    // New project members get the team's default role.
    const addRole = async (name: string, teamId: string, owner: boolean) =>
      (await mockPool.query(
        "INSERT INTO roles (name, team_id, owner, default_role) VALUES ($1, $2, $3, NOT $3::BOOLEAN) RETURNING id",
        [name, teamId, owner]
      )).rows[0].id;
    const ownerRole = await addRole("Owner", team, true);
    const memberRole = await addRole("Member", team, false);
    const foreignOwnerRole = await addRole("Owner", foreignTeam, true);
    for (const [name, teamId, roleId] of [
      ["lead", team, ownerRole],
      ["mate", team, memberRole],
      ["member", team, memberRole],
      ["outsider", foreignTeam, foreignOwnerRole],
    ] as [UserKey, string, string][]) {
      members[name] = (await mockPool.query(
        "INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3) RETURNING id",
        [teamId, roleId, users[name]]
      )).rows[0].id;
    }
  });

  beforeEach(async () => {
    project = await createProject(String(projectIds.length));
  });

  // Each test starts with an empty list: its tasks are removed with it.
  afterEach(async () => {
    await mockPool.query("DELETE FROM tasks WHERE project_id = ANY($1::uuid[])", [projectIds]);
  });

  afterAll(async () => {
    if (!mockPool) return;
    await mockPool.query("DELETE FROM archived_projects WHERE project_id = ANY($1::uuid[])", [projectIds]);
    await mockPool.query("DELETE FROM projects WHERE id = ANY($1::uuid[])", [projectIds]);
    await mockPool.query("DELETE FROM team_members WHERE team_id = ANY($1::uuid[])", [[team, foreignTeam]]);
    await mockPool.query("DELETE FROM roles WHERE team_id = ANY($1::uuid[])", [[team, foreignTeam]]);
    await mockPool.query("DELETE FROM teams WHERE id = ANY($1::uuid[])", [[team, foreignTeam]]);
    await mockPool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [Object.values(users)]);
    await mockPool.end();
  });

  describe("PUT /tasks/:id", () => {
    it.each([
      ["without", false],
      ["with", true],
    ])("records who completed the task %s expected_updated_at and keeps the assigner", async (_label, guarded) => {
      const taskId = await createTask();

      await putTask("mate", taskId, { status: "done", guarded });

      expect(await assigners(taskId)).toEqual({ [members.mate]: users.lead });
      const { tasks, total } = await listFor("lead");
      expect(total).toBe(1);
      expect(tasks[0]).toMatchObject({
        id: taskId,
        project_id: project,
        completed_by: { team_member_id: members.mate, name: `cm mate ${suffix}` },
        assignees: [expect.objectContaining({ team_member_id: members.mate })],
      });
      expect(await idsFor("mate")).toEqual([]);
    });

    it("keeps the assigner of those who stay, records the editor for new ones and drops the removed", async () => {
      const taskId = await createTask();

      await putTask("mate", taskId, { name: "cm renamed", assignees: ["mate", "member"] });
      expect(await assigners(taskId)).toEqual({ [members.mate]: users.lead, [members.member]: users.mate });

      await putTask("lead", taskId, { assignees: ["member"] });
      expect(await assigners(taskId)).toEqual({ [members.member]: users.mate });
    });
  });

  describe("completed_by", () => {
    it("is null when no activity log row exists", async () => {
      await completedTask();
      expect((await listFor("lead")).tasks[0].completed_by).toBeNull();
    });

    it("ignores a row written before the current completion", async () => {
      const taskId = await completedTask();
      await logStatus(taskId, "mate", "todo", "done", "5 minutes");
      expect((await listFor("lead")).tasks[0].completed_by).toBeNull();
    });

    it("comes from the change into done, not from a later move between done statuses", async () => {
      const taskId = await completedTask();
      await logStatus(taskId, "mate", "todo", "done", "10 seconds");
      await setStatus(taskId, "closed");
      await logStatus(taskId, "lead", "done", "closed");
      expect((await listFor("lead")).tasks[0].completed_by.team_member_id).toBe(members.mate);
    });
  });

  describe("what is listed", () => {
    const excluded: Array<[string, () => Promise<unknown>]> = [
      ["a self-assigned task", () => completedTask({ assignee: "lead" })],
      ["a task assigned by someone else", () => completedTask({ assigner: "mate", assignee: "member" })],
      ["a cancelled task", async () => setStatus(await createTask(), "cancelled")],
      ["a reopened task", async () => setStatus(await completedTask(), "todo")],
      ["an archived task", async () => {
        await mockPool.query("UPDATE tasks SET archived = TRUE WHERE id = $1", [await completedTask()]);
      }],
      ["a task completed more than 14 days ago", async () => {
        await mockPool.query("UPDATE tasks SET completed_at = NOW() - INTERVAL '15 days' WHERE id = $1", [await completedTask()]);
      }],
      ["a task of a project the user archived", async () => {
        await completedTask();
        await mockPool.query("INSERT INTO archived_projects (user_id, project_id) VALUES ($1, $2)", [users.lead, project]);
      }],
    ];

    it.each(excluded)("does not list %s", async (_label, arrange) => {
      await arrange();
      expect(await listFor("lead")).toEqual({ tasks: [], total: 0 });
      expect(await optionsFor("lead")).toEqual({ projects: [], assignees: [] });
    });

    it("orders by completion time and pages through the result", async () => {
      const older = await completedTask({ name: "cm older" });
      await mockPool.query("UPDATE tasks SET completed_at = NOW() - INTERVAL '13 days' WHERE id = $1", [older]);
      const newer = await completedTask({ name: "cm newer" });

      expect(await idsFor("lead")).toEqual([newer, older]);
      expect(await listFor("lead", { index: "2", size: "1" })).toMatchObject({ total: 2, tasks: [{ id: older }] });
    });

    it("filters by search, project and assignee without narrowing the filter options", async () => {
      const other = await createProject(String(projectIds.length));
      const alpha = await completedTask({ name: "cm alpha 100%" });
      const beta = await completedTask({ name: "cm beta", assignee: "member", projectId: other });

      expect(await idsFor("lead", { search: "100%" })).toEqual([alpha]);
      expect(await idsFor("lead", { projects: other })).toEqual([beta]);
      expect(await idsFor("lead", { assignees: `${members.member},not-a-uuid` })).toEqual([beta]);

      const options = await optionsFor("lead");
      expect(options.projects.map(row => row.project_id).sort()).toEqual([project, other].sort());
      expect(options.assignees.map(row => row.team_member_id).sort()).toEqual([members.mate, members.member].sort());
    });

    it("limits a regular member to their projects and to the restricted-project rule", async () => {
      const taskId = await completedTask({ assigner: "member" });
      // Assigning the teammate does not make the assigner a member of the project.
      expect(await idsFor("member")).toEqual([]);

      await mockPool.query(
        `SELECT create_project_member(JSON_BUILD_OBJECT('team_member_id', $1::UUID, 'team_id', $2::UUID,
                'project_id', $3::UUID, 'user_id', $4::UUID, 'access_level', 'MEMBER'::TEXT))`,
        [members.member, team, project, users.lead]
      );
      expect(await idsFor("member")).toEqual([taskId]);

      await mockPool.query("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1", [project]);
      expect(await idsFor("member")).toEqual([]);
    });

    it("gives a user of another team nothing, even with this team's ids", async () => {
      await completedTask();
      // The same person as assigner, but in another team's session.
      await completedTask({ assigner: "outsider" });

      expect(await listFor("outsider", { projects: project, assignees: members.mate })).toEqual({ tasks: [], total: 0 });
      expect(await optionsFor("outsider")).toEqual({ projects: [], assignees: [] });
    });
  });
});
