import { randomUUID } from "crypto";

import db from "../config/db";
import TasksController from "../controllers/tasks-controller";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import TaskCommentsController from "../controllers/task-comments-controller";
import TaskDependenciesController from "../controllers/task-dependencies-controller";
import TaskDuplicateController from "../controllers/task-duplicate-controller";
import ProjectCommentsController from "../controllers/project-comments-controller";
import SoftwareIssuesController from "../controllers/software-issues-controller";
import { notifyRecurringTaskAssignees } from "../cron_jobs/recurring-tasks";
import { notifyTaskDoneSubscribers } from "../pg_notify_listeners/db-task-status-changed";
import { convertChangeRequestToWork } from "../services/client-portal-v2/change-requests.service";
import { closeTaskForClosedIssue } from "../services/github/github-automation.service";
import { on_task_assignees_change } from "../socket.io/commands/on-task-assignees-change";
import { on_quick_assign_or_remove } from "../socket.io/commands/on-quick-assign-or-remove";
import { on_task_sort_order_change } from "../socket.io/commands/on-task-sort-order-change";
import { on_task_status_change } from "../socket.io/commands/on-task-status-change";

// Access checks have their own tests; these tests are about who gets which row.
jest.mock("../socket.io/authorization", () => ({
  verifyNonGuestTaskAccessSocket: async () => true,
  verifyNonGuestProjectAccessSocket: async () => true,
  logUnauthorizedSocketAccess: () => undefined,
}));
jest.mock("../shared/email", () => ({
  ...jest.requireActual("../shared/email"),
  sendEmail: async () => null,
}));

const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER);
const integration = hasDatabase ? describe : describe.skip;

type Person = "actor" | "assignee" | "assigner" | "author" | "replier" | "other";
type Status = "todo" | "doing" | "done" | "cancelled";

interface IRow {
  who: Person;
  type: string;
  task: string | null;
  comment: string | null;
  key: string | null;
}

integration("task event notifications (PostgreSQL)", () => {
  jest.setTimeout(60_000);

  const people: Person[] = ["actor", "assignee", "assigner", "author", "replier", "other"];
  const users = {} as Record<Person, string>;
  const members = {} as Record<Person, string>;
  const projectMembers = {} as Record<Person, string>;
  const statuses = {} as Record<Status, string>;
  const taskNames = new Map<string, string>();
  let teamId: string;
  let projectId: string;
  let priorityId: string;

  const query = async (text: string, values?: unknown[]) => (await db.query(text, values)).rows;

  const createTask = async (name: string, status: Status = "todo", parentId: string | null = null) => {
    const [row] = await query(
      `INSERT INTO tasks (name, priority_id, project_id, reporter_id, status_id, parent_task_id, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM tasks WHERE project_id = $3))
       RETURNING id;`,
      [name, priorityId, projectId, users.actor, statuses[status], parentId]
    );
    taskNames.set(row.id, name);
    return row.id as string;
  };

  const assign = async (taskId: string, person: Person, by: Person) => {
    await query(
      `INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
       VALUES ($1, $2, $3, $4);`,
      [taskId, projectMembers[person], members[person], users[by]]
    );
  };

  const depend = async (blocked: string, blocker: string) => {
    await query(
      "INSERT INTO task_dependencies (task_id, related_task_id, dependency_type) VALUES ($1, $2, 'blocked_by');",
      [blocked, blocker]
    );
  };

  const statusOf = async (taskId: string): Promise<string> =>
    (await query("SELECT status_id FROM tasks WHERE id = $1;", [taskId]))[0].status_id;

  /** Every row written since the last reset, in a stable order. */
  const rows = async (): Promise<IRow[]> => {
    const result = await query(
      `SELECT user_id, notification_type_key, task_id, comment_id, message_key
       FROM user_notifications WHERE user_id = ANY($1::uuid[]);`,
      [Object.values(users)]
    );
    return result
      .map((row: any) => ({
        who: people.find(person => users[person] === row.user_id) as Person,
        type: row.notification_type_key,
        task: row.task_id ? taskNames.get(row.task_id) ?? row.task_id : null,
        comment: row.comment_id,
        key: row.message_key,
      }))
      .sort((a, b) => `${a.who}|${a.type}|${a.task}`.localeCompare(`${b.who}|${b.type}|${b.task}`));
  };

  /** "who TYPE task", one string per row, so that a duplicate or an extra recipient fails the test. */
  const summary = async (): Promise<string[]> => (await rows()).map(row => `${row.who} ${row.type} ${row.task}`);

  const reset = () => query("DELETE FROM user_notifications WHERE user_id = ANY($1::uuid[]);", [Object.values(users)]);

  /** For the existing paths that write their row without being awaited. */
  const eventually = async (expected: string[]) => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && (await summary()).join() !== expected.join()) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(await summary()).toEqual(expected);
  };

  const sessionUser = (person: Person = "actor") => ({
    id: users[person],
    team_id: teamId,
    team_member_id: members[person],
    name: person,
    email: `${person}@example.com`,
    owner: person === "actor",
    is_admin: person === "actor",
  });

  const request = (input: { params?: object; body?: object; query?: object; person?: Person }) =>
    ({
      user: sessionUser(input.person),
      params: input.params ?? {},
      body: input.body ?? {},
      query: input.query ?? {},
      headers: {},
      get: () => undefined,
    }) as any;

  const response = () => {
    const res: any = { statusCode: 200 };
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

  /** Calls a controller and fails on a refused or failed request. */
  const call = async (handler: (req: any, res: any) => Promise<any>, req: any) => {
    const res = response();
    await handler(req, res);
    expect([200, 201]).toContain(res.statusCode);
    expect(res.body?.done).toBe(true);
    return res.body.body;
  };

  const socket = () =>
    ({
      id: "test-socket",
      emit: () => true,
      to: () => ({ emit: () => true }),
      request: { session: { passport: { user: sessionUser() } } },
    }) as any;
  const io = () => ({ to: () => ({ emit: () => true }), emit: () => true }) as any;

  // --- write paths that change a task's status -------------------------------------------------

  const socketStatus = async (taskId: string, status: Status) => {
    await on_task_status_change(io(), socket(), JSON.stringify({ task_id: taskId, status_id: statuses[status] }));
  };

  const sortPayload = async (taskId: string, status: Status, bulk: boolean) => {
    const from = await statusOf(taskId);
    return {
      project_id: projectId,
      group_by: "status",
      from_group: from,
      to_group: statuses[status],
      from_index: 1,
      to_index: 1,
      to_last_index: false,
      team_id: teamId,
      task: { id: taskId, project_id: projectId, status: from, priority: priorityId },
      ...(bulk ? { task_updates: [{ task_id: taskId, sort_order: 1, status_id: statuses[status] }] } : {}),
    };
  };

  const listDrag = async (taskId: string, status: Status) => {
    await on_task_sort_order_change(io(), socket(), await sortPayload(taskId, status, true));
  };

  const update = async (taskId: string, status: Status, guarded: boolean) => {
    const [task] = await query("SELECT name, updated_at::TEXT AS updated_at FROM tasks WHERE id = $1;", [taskId]);
    const current = await query("SELECT team_member_id FROM tasks_assignees WHERE task_id = $1;", [taskId]);
    await call(
      TasksController.update,
      request({
        params: { id: taskId },
        body: {
          id: taskId,
          name: task.name,
          project_id: projectId,
          status_id: statuses[status],
          priority_id: priorityId,
          total_minutes: 0,
          assignees: current.map((row: any) => row.team_member_id),
          reporter_id: users.actor,
          inline: true,
          ...(guarded ? { expected_updated_at: task.updated_at } : {}),
        },
      })
    );
  };

  const statusPaths: [string, (taskId: string, status: Status) => Promise<void>][] = [
    ["socket status change", socketStatus],
    ["list drag (bulk sort order)", listDrag],
    [
      "list drag (single task sort order)",
      async (taskId, status) => {
        await on_task_sort_order_change(io(), socket(), await sortPayload(taskId, status, false));
      },
    ],
    [
      "board drag: sort order, then status",
      async (taskId, status) => {
        await listDrag(taskId, status);
        await socketStatus(taskId, status);
      },
    ],
    [
      "board drag: status, then sort order",
      async (taskId, status) => {
        const payload = await sortPayload(taskId, status, true);
        await socketStatus(taskId, status);
        await on_task_sort_order_change(io(), socket(), payload);
      },
    ],
    [
      "board drag: both events at once",
      async (taskId, status) => {
        const payload = await sortPayload(taskId, status, true);
        await Promise.all([on_task_sort_order_change(io(), socket(), payload), socketStatus(taskId, status)]);
      },
    ],
    ["PUT /tasks/:id", (taskId, status) => update(taskId, status, false)],
    ["PUT /tasks/:id with expected_updated_at", (taskId, status) => update(taskId, status, true)],
    [
      "PUT /tasks/status/:status_id/:task_id",
      async (taskId, status) => {
        await call(
          TasksController.updateStatus,
          request({
            params: { task_id: taskId, status_id: statuses[status] },
            body: { project_id: projectId, from_index: 1, to_index: 1 },
          })
        );
      },
    ],
    [
      "PUT /tasks/:id/group",
      async (taskId, status) => {
        await call(
          TasksController.updateTaskGroup,
          request({
            params: { id: taskId },
            body: { group_type: "status", group_value: statuses[status], project_id: projectId },
          })
        );
      },
    ],
    [
      "PUT /tasks/bulk/status",
      async (taskId, status) => {
        await call(
          TasksController.bulkChangeStatus,
          request({
            body: { tasks: [{ id: taskId }], status_id: statuses[status], project_id: projectId },
            query: { project: projectId },
          })
        );
      },
    ],
    [
      "POST /tasks/convert-to-subtask with a status group",
      async (taskId, status) => {
        const parent = await createTask("Parent");
        await call(
          TasksControllerV2.convertToSubtask,
          request({
            body: {
              id: taskId,
              project_id: projectId,
              parent_task_id: parent,
              group_by: "status",
              to_group_id: statuses[status],
            },
          })
        );
      },
    ],
  ];

  beforeAll(async () => {
    const [timezone] = await query("SELECT id FROM timezones LIMIT 1;");
    for (const person of people) {
      const [user] = await query(
        `INSERT INTO users (name, email, password, setup_completed, timezone_id)
         VALUES ($1, $2, 'hash', TRUE, $3) RETURNING id;`,
        [person, `${person}-${randomUUID()}@example.com`, timezone.id]
      );
      users[person] = user.id;
    }

    const [team] = await query("INSERT INTO teams (name, user_id) VALUES ($1, $2) RETURNING id;", [
      `Events ${randomUUID().slice(0, 8)}`,
      users.actor,
    ]);
    teamId = team.id;
    const [owner] = await query(
      `INSERT INTO roles (name, team_id, default_role, admin_role, owner)
       VALUES ('Owner', $1, FALSE, TRUE, TRUE) RETURNING id;`,
      [teamId]
    );
    const [member] = await query(
      `INSERT INTO roles (name, team_id, default_role, admin_role, owner)
       VALUES ('Member', $1, TRUE, FALSE, FALSE) RETURNING id;`,
      [teamId]
    );
    for (const person of people) {
      const [row] = await query("INSERT INTO team_members (team_id, user_id, role_id) VALUES ($1, $2, $3) RETURNING id;", [
        teamId,
        users[person],
        person === "actor" ? owner.id : member.id,
      ]);
      members[person] = row.id;
    }

    const [projectStatus] = await query("SELECT id FROM sys_project_statuses LIMIT 1;");
    const [project] = await query("SELECT create_project($1::json) AS res;", [
      JSON.stringify({
        name: `Events ${randomUUID().slice(0, 8)}`,
        key: `EV${Math.floor(100 + Math.random() * 900)}`,
        color_code: "#70a6f3",
        status_id: projectStatus.id,
        user_id: users.actor,
        team_id: teamId,
        project_type: "general",
        project_created_log: "@user created project",
      }),
    ]);
    projectId = project.res.id;

    for (const person of people) {
      if (person !== "actor") {
        await query("SELECT create_project_member($1::json);", [
          JSON.stringify({
            team_member_id: members[person],
            team_id: teamId,
            project_id: projectId,
            user_id: users.actor,
            access_level: "MEMBER",
          }),
        ]);
      }
      const [row] = await query("SELECT id FROM project_members WHERE project_id = $1 AND team_member_id = $2;", [
        projectId,
        members[person],
      ]);
      projectMembers[person] = row.id;
    }

    [{ id: priorityId }] = await query("SELECT id FROM task_priorities WHERE LOWER(name) = 'medium';");

    const list = await query(
      `SELECT ts.id, c.is_todo, c.is_doing, c.is_done, c.is_cancelled, ts.is_closed
       FROM task_statuses ts
       INNER JOIN sys_task_status_categories c ON c.id = ts.category_id
       WHERE ts.project_id = $1 ORDER BY ts.sort_order;`,
      [projectId]
    );
    statuses.todo = list.find((s: any) => s.is_todo).id;
    statuses.doing = list.find((s: any) => s.is_doing).id;
    statuses.done = list.find((s: any) => s.is_done && !s.is_closed).id;
    statuses.cancelled =
      list.find((s: any) => s.is_cancelled)?.id ??
      (
        await query(
          `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
           VALUES ('Cancelled', $1, $2, (SELECT id FROM sys_task_status_categories WHERE is_cancelled), 9) RETURNING id;`,
          [projectId, teamId]
        )
      )[0].id;
  });

  beforeEach(async () => {
    await query("DELETE FROM tasks WHERE project_id = $1;", [projectId]);
    await reset();
  });

  afterAll(async () => {
    await new Promise(resolve => setTimeout(resolve, 500));
    await query("DELETE FROM tasks WHERE project_id = $1;", [projectId]).catch(() => undefined);
    await reset().catch(() => undefined);
    await db.pool.end();
  });

  describe("status changes", () => {
    /** A task the assignee got from the assigner, blocking a task of another person. */
    const blockingPair = async () => {
      const blocker = await createTask("Blocker");
      const blocked = await createTask("Blocked");
      await assign(blocker, "assignee", "assigner");
      await assign(blocked, "other", "actor");
      await depend(blocked, blocker);
      return blocker;
    };

    it.each(statusPaths)("%s: one row per recipient when a blocker is completed and reopened", async (_name, move) => {
      const blocker = await blockingPair();

      await move(blocker, "done");
      expect(await summary()).toEqual([
        "assignee TASK_TRANSITION Blocker",
        "assigner TASK_TRANSITION Blocker",
        "other TASK_UNBLOCKED Blocked",
      ]);

      await reset();
      await move(blocker, "doing");
      expect(await summary()).toEqual([
        "assignee TASK_TRANSITION Blocker",
        "assigner TASK_TRANSITION Blocker",
        "other TASK_BLOCKED Blocked",
      ]);
    });

    it("GitHub automation closing an issue notifies like a user's change", async () => {
      const blocker = await blockingPair();
      const [integrationRow] = await query(
        `INSERT INTO github_integrations (team_id, installation_id, account_login, connected_by)
         VALUES ($1, $2, 'acme', $3) RETURNING id;`,
        [teamId, Math.floor(Math.random() * 1e9), users.actor]
      );
      const [repository] = await query(
        `INSERT INTO github_repositories (integration_id, github_repo_id, full_name)
         VALUES ($1, $2, 'acme/repo') RETURNING id;`,
        [integrationRow.id, Math.floor(Math.random() * 1e9)]
      );
      await query(
        `INSERT INTO github_project_repositories (project_id, repository_id, settings, linked_by)
         VALUES ($1, $2, '{"import": {"close_on_issue_close": true}}'::JSONB, $3);`,
        [projectId, repository.id, users.actor]
      );

      await closeTaskForClosedIssue(blocker, repository.id);

      expect(await summary()).toEqual([
        "assignee TASK_TRANSITION Blocker",
        "assigner TASK_TRANSITION Blocker",
        "other TASK_UNBLOCKED Blocked",
      ]);
    });

    it("tells assigners only about the doing and done categories", async () => {
      const task = await createTask("Task", "doing");
      await assign(task, "assignee", "assigner");

      await socketStatus(task, "todo");

      expect(await summary()).toEqual(["assignee TASK_TRANSITION Task"]);
    });

    it("never notifies the actor, as an assignee or as an assigner", async () => {
      const task = await createTask("Task");
      await assign(task, "actor", "assigner");
      await assign(task, "assignee", "actor");

      await socketStatus(task, "doing");

      expect(await summary()).toEqual(["assignee TASK_TRANSITION Task", "assigner TASK_TRANSITION Task"]);
    });

    it("writes one row for somebody who is both an assignee and an assigner", async () => {
      const task = await createTask("Task");
      await assign(task, "assignee", "assignee");

      await socketStatus(task, "doing");

      expect(await summary()).toEqual(["assignee TASK_TRANSITION Task"]);
      expect((await rows())[0].key).toBe("notifications.taskStatusChanged");
    });

    it("writes nothing when the status does not change", async () => {
      const task = await createTask("Task", "doing");
      await assign(task, "assignee", "assigner");

      await socketStatus(task, "doing");

      expect(await summary()).toEqual([]);
    });

    it("gives a subscriber who got TASK_TRANSITION no TASK_MARKED_DONE row", async () => {
      const task = await createTask("Task");
      await assign(task, "assignee", "assigner");
      for (const person of ["assignee", "other"] as Person[]) {
        await query("INSERT INTO task_subscribers (user_id, task_id, team_member_id, action) VALUES ($1, $2, $3, 'WHEN_DONE');", [
          users[person],
          task,
          members[person],
        ]);
      }

      await socketStatus(task, "done");
      await notifyTaskDoneSubscribers(task);

      expect(await summary()).toEqual([
        "assignee TASK_TRANSITION Task",
        "assigner TASK_TRANSITION Task",
        "other TASK_MARKED_DONE Task",
      ]);
    });
  });

  describe("PUT /tasks/:id/group", () => {
    it("refuses to complete a task with an open blocker, and writes nothing", async () => {
      const blocker = await createTask("Blocker");
      const blocked = await createTask("Blocked");
      await assign(blocked, "assignee", "assigner");
      await depend(blocked, blocker);
      const res = response();

      await TasksController.updateTaskGroup(
        request({
          params: { id: blocked },
          body: { group_type: "status", group_value: statuses.done, project_id: projectId },
        }),
        res
      );

      expect(res.body.done).toBe(false);
      expect(await statusOf(blocked)).toBe(statuses.todo);
      expect(await summary()).toEqual([]);
    });
  });

  describe("blockers", () => {
    const addDependency = async (blocked: string, blocker: string) => {
      await call(
        TaskDependenciesController.saveTaskDependency,
        request({ body: { task_id: blocked, related_task_id: blocker, dependency_type: "blocked_by" } })
      );
    };

    const pair = async (blockerStatus: Status = "todo") => {
      const blocker = await createTask("Blocker", blockerStatus);
      const blocked = await createTask("Blocked");
      await assign(blocked, "assignee", "actor");
      await assign(blocked, "actor", "actor");
      return { blocker, blocked };
    };

    it("reports an open blocker when the dependency is added and when it is removed", async () => {
      const { blocker, blocked } = await pair();

      await addDependency(blocked, blocker);
      expect(await summary()).toEqual(["assignee TASK_BLOCKED Blocked"]);

      await reset();
      const [dependency] = await query("SELECT id FROM task_dependencies WHERE task_id = $1;", [blocked]);
      await call(TaskDependenciesController.deleteById, request({ params: { id: dependency.id } }));
      expect(await summary()).toEqual(["assignee TASK_UNBLOCKED Blocked"]);
    });

    it("says nothing about a dependency on a completed task", async () => {
      const { blocker, blocked } = await pair("done");

      await addDependency(blocked, blocker);

      expect(await summary()).toEqual([]);
    });

    it("reports unblocked only for the last open blocker, including a cancelled one", async () => {
      const { blocker, blocked } = await pair();
      const second = await createTask("Second");
      await depend(blocked, blocker);
      await depend(blocked, second);

      await socketStatus(blocker, "done");
      expect(await summary()).toEqual([]);

      await socketStatus(second, "cancelled");
      expect(await summary()).toEqual(["assignee TASK_UNBLOCKED Blocked"]);
    });

    it("reports unblocked when the blocker task is deleted", async () => {
      const { blocker, blocked } = await pair();
      await depend(blocked, blocker);

      await call(TasksController.deleteById, request({ params: { id: blocker } }));

      expect(await summary()).toEqual(["assignee TASK_UNBLOCKED Blocked"]);
    });

    it("reports unblocked once when the blockers are deleted in bulk, with their subtasks", async () => {
      const { blocker, blocked } = await pair();
      const subtask = await createTask("Subtask", "todo", blocker);
      await depend(blocked, blocker);
      await depend(blocked, subtask);

      await call(
        TasksController.bulkDelete,
        request({ body: { tasks: [{ id: blocker }] }, query: { project: projectId } })
      );

      expect(await summary()).toEqual(["assignee TASK_UNBLOCKED Blocked"]);
    });

    /**
     * Holds `lock` in a third transaction, starts `first` and then `second`, and releases the lock
     * once both wait (or the second has finished), so the two writers meet in a known order.
     */
    const race = async (lock: [string, unknown[]], first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const holder = await db.pool.connect();
      // A deadlock victim among the notification statements only logs its error.
      const errors = jest.spyOn(console, "error");
      try {
        await holder.query("BEGIN");
        const [{ pid }] = (await holder.query("SELECT pg_backend_pid() AS pid;")).rows;
        await holder.query(...lock);
        // Those waiting for the holder, and those waiting for them.
        const waiting = async (): Promise<number> =>
          (
            await query(
              `WITH direct AS (SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))
               SELECT COUNT(*)::INT AS n FROM pg_stat_activity a
               WHERE EXISTS (SELECT 1 FROM direct d WHERE d.pid = a.pid OR d.pid = ANY(pg_blocking_pids(a.pid)));`,
              [pid]
            )
          )[0].n;
        const until = async (reached: () => Promise<boolean>) => {
          const deadline = Date.now() + 5_000;
          while (!(await reached())) {
            if (Date.now() > deadline) throw new Error("the writers did not reach their locks");
            await new Promise(resolve => setTimeout(resolve, 20));
          }
        };

        const started = first();
        await until(async () => (await waiting()) >= 1);
        let finished = false;
        const other = second().finally(() => (finished = true));
        await until(async () => finished || (await waiting()) >= 2);
        await holder.query("COMMIT");
        await Promise.all([started, other]);
        expect(errors.mock.calls.filter(([error]) => (error as any)?.code === "40P01")).toEqual([]);
      } finally {
        errors.mockRestore();
        await holder.query("ROLLBACK");
        holder.release();
      }
    };

    const remove = (taskId: string) => call(TasksController.deleteById, request({ params: { id: taskId } }));

    it("does not deadlock a deletion with a completion of the same blocker", async () => {
      const { blocker, blocked } = await pair();
      await depend(blocked, blocker);

      // Stops the deletion at the blocker's row, which a status change can still lock.
      await race(
        ["SELECT id FROM tasks WHERE id = $1 FOR KEY SHARE;", [blocker]],
        () => remove(blocker),
        () => socketStatus(blocker, "done")
      );

      expect(await summary()).toEqual(["assignee TASK_UNBLOCKED Blocked"]);
    });

    it("does not deadlock the deletion of a blocked task with a completion of its blocker", async () => {
      // The blocker blocks two tasks, and one of them also blocks the other. Advisory locks are
      // taken in id order, so the task that stays blocked by the deleted one gets the lower id.
      const blocker = await createTask("Blocker");
      const [stays, removed] = [await createTask("One"), await createTask("Two")].sort();
      await assign(stays, "assignee", "actor");
      // The completion writes a row about the task being deleted, which needs that task's row.
      await assign(removed, "other", "actor");
      await depend(removed, blocker);
      await depend(stays, blocker);
      await depend(stays, removed);

      // Stops the completion between the two advisory locks.
      await race(
        ["SELECT pg_advisory_xact_lock(hashtext('task_blockers'), hashtext($1));", [removed]],
        () => socketStatus(blocker, "done"),
        () => remove(removed)
      );

      expect((await rows()).map(row => `${row.who} ${row.type}`)).toEqual(["assignee TASK_UNBLOCKED"]);
    });

    /** A blocked task and its blocker, the blocked one with the lower id: rows are locked in id order. */
    const lowBlockedPair = async () => {
      const [blocked, blocker] = [await createTask("One"), await createTask("Two")].sort();
      await assign(blocked, "assignee", "actor");
      await depend(blocked, blocker);
      return { blocker, blocked };
    };

    const exists = async (taskId: string) => (await query("SELECT 1 FROM tasks WHERE id = $1;", [taskId])).length > 0;

    const removeBoth = (blocked: string, blocker: string) =>
      call(
        TasksController.bulkDelete,
        request({ body: { tasks: [{ id: blocked }, { id: blocker }] }, query: { project: projectId } })
      );

    // The writers that lock a task themselves before recording its status change.
    const lockingPaths = statusPaths.filter(([name]) =>
      [
        "socket status change",
        "PUT /tasks/status/:status_id/:task_id",
        "PUT /tasks/:id with expected_updated_at",
      ].includes(name)
    );

    it.each(lockingPaths)("does not deadlock %s completing a blocker with a bulk deletion", async (_name, move) => {
      const { blocker, blocked } = await lowBlockedPair();

      // Stops the completion after its row locks, at the foreign key check of the new status.
      await race(
        ["SELECT id FROM task_statuses WHERE id = $1 FOR UPDATE;", [statuses.done]],
        () => move(blocker, "done"),
        () => removeBoth(blocked, blocker)
      );

      expect([await exists(blocked), await exists(blocker)]).toEqual([false, false]);
    });

    // Both writers are stopped before their notification rows, which refer to the blocked task.
    const holdNotifications: [string, unknown[]] = ["LOCK TABLE user_notifications IN EXCLUSIVE MODE;", []];

    it("does not deadlock the deletions of a blocker and of its blocked task", async () => {
      const { blocker, blocked } = await lowBlockedPair();

      await race(holdNotifications, () => remove(blocker), () => remove(blocked));

      expect([await exists(blocked), await exists(blocker)]).toEqual([false, false]);
    });

    it("does not deadlock a removed dependency with the deletion of the blocked task", async () => {
      const { blocked } = await lowBlockedPair();
      const [dependency] = await query("SELECT id FROM task_dependencies WHERE task_id = $1;", [blocked]);

      await race(
        holdNotifications,
        () => call(TaskDependenciesController.deleteById, request({ params: { id: dependency.id } })),
        () => remove(blocked)
      );

      expect(await exists(blocked)).toBe(false);
    });

    it("does not deadlock a removed dependency with the deletion of the blocker", async () => {
      // The blocker has the lower id: a deletion locks it before the blocked task.
      const [blocker, blocked] = [await createTask("One"), await createTask("Two")].sort();
      await assign(blocked, "assignee", "actor");
      await depend(blocked, blocker);
      const [dependency] = await query("SELECT id FROM task_dependencies WHERE task_id = $1;", [blocked]);

      // Stops the removal before it touches both tasks.
      await race(
        ["SELECT id FROM task_dependencies WHERE id = $1 FOR UPDATE;", [dependency.id]],
        () => call(TaskDependenciesController.deleteById, request({ params: { id: dependency.id } })),
        () => remove(blocker)
      );

      expect(await exists(blocker)).toBe(false);
    });

    it("does not deadlock an added dependency with a bulk deletion of both tasks", async () => {
      const [blocked, blocker] = [await createTask("One"), await createTask("Two")].sort();

      await race(
        ["SELECT pg_advisory_xact_lock(hashtext('task_blockers'), hashtext($1));", [blocked]],
        () => addDependency(blocked, blocker),
        () => removeBoth(blocked, blocker)
      );

      expect([await exists(blocked), await exists(blocker)]).toEqual([false, false]);
    });

    const reorder = (ids: string[]) =>
      on_task_sort_order_change(io(), socket(), {
        project_id: projectId,
        group_by: "priority",
        from_group: priorityId,
        to_group: priorityId,
        from_index: 1,
        to_index: 1,
        to_last_index: false,
        team_id: teamId,
        task: { id: ids[0], project_id: projectId, status: statuses.todo, priority: priorityId },
        task_updates: ids.map((task_id, sort_order) => ({ task_id, sort_order })),
      });

    const bulkPriority = (ids: string[]) =>
      call(
        TasksController.bulkChangePriority,
        request({
          body: { tasks: ids.map(id => ({ id })), priority_id: priorityId, project_id: projectId },
          query: { project: projectId },
        })
      );

    it.each([
      ["a reorder", reorder],
      ["a bulk priority change", bulkPriority],
    ])("does not deadlock a completion of a blocker with %s that takes its blocked task first", async (_name, write) => {
      // The blocker has the lower id, so the completion locks it first, while the other writer
      // updates the tasks in list order: the blocked one first.
      const [blocker, blocked] = [await createTask("One"), await createTask("Two")].sort();
      await assign(blocked, "assignee", "actor");
      await depend(blocked, blocker);
      const between = await createTask("Between");

      // Stops the other writer between the blocked task and the blocker.
      await race(
        ["SELECT id FROM tasks WHERE id = $1 FOR UPDATE;", [between]],
        () => write([blocked, between, blocker]),
        () => socketStatus(blocker, "done")
      );

      expect(await statusOf(blocker)).toBe(statuses.done);
      expect((await rows()).map(row => `${row.who} ${row.type}`)).toEqual(["assignee TASK_UNBLOCKED"]);
    });

    it("does not deadlock a removed dependency with a reorder of both tasks", async () => {
      const { blocker, blocked } = await lowBlockedPair();
      const [dependency] = await query("SELECT id FROM task_dependencies WHERE task_id = $1;", [blocked]);
      const between = await createTask("Between");

      // The list has the blocker first, the removal locks the blocked task first.
      await race(
        ["SELECT id FROM tasks WHERE id = $1 FOR UPDATE;", [between]],
        () => reorder([blocker, between, blocked]),
        () => call(TaskDependenciesController.deleteById, request({ params: { id: dependency.id } }))
      );

      expect((await rows()).map(row => `${row.who} ${row.type}`)).toEqual(["assignee TASK_UNBLOCKED"]);
    });

    it("does not deadlock a completion of a blocking subtask with a removed dependency", async () => {
      // The blocked task is the parent, which the completion updates too; it has the lower id.
      const { blocker, blocked } = await lowBlockedPair();
      await query("UPDATE tasks SET parent_task_id = $2 WHERE id = $1;", [blocker, blocked]);
      const [dependency] = await query("SELECT id FROM task_dependencies WHERE task_id = $1;", [blocked]);

      // Stops the completion after its row locks, before the parent's progress is updated.
      await race(
        ["SELECT id FROM task_statuses WHERE id = $1 FOR UPDATE;", [statuses.done]],
        () => socketStatus(blocker, "done"),
        () => call(TaskDependenciesController.deleteById, request({ params: { id: dependency.id } }))
      );

      expect(await statusOf(blocker)).toBe(statuses.done);
      expect((await rows()).map(row => `${row.who} ${row.type}`)).toEqual(["assignee TASK_UNBLOCKED"]);
    });

    it("reports unblocked once when both blockers of a task are completed at the same time", async () => {
      const blocked = await createTask("Blocked");
      await assign(blocked, "assignee", "actor");
      const blockers = [await createTask("One"), await createTask("Two")];
      for (const blocker of blockers) await depend(blocked, blocker);

      // Holds both completions before their blocker checks, with neither committed.
      await race(
        ["SELECT pg_advisory_xact_lock(hashtext('task_blockers'), hashtext($1));", [blocked]],
        () => socketStatus(blockers[0], "done"),
        () => socketStatus(blockers[1], "done")
      );

      expect(await summary()).toEqual(["assignee TASK_UNBLOCKED Blocked"]);
    });
  });

  describe("assignment", () => {
    const quickAssign = async (taskId: string, person: Person, mode: 0 | 1) => {
      await on_quick_assign_or_remove(
        io(),
        socket(),
        JSON.stringify({
          task_id: taskId,
          team_member_id: members[person],
          project_id: projectId,
          reporter_id: users.actor,
          mode,
        })
      );
    };

    it("notifies the affected user of a quick assign and unassign", async () => {
      const task = await createTask("Task");

      await quickAssign(task, "assignee", 0);
      await eventually(["assignee TASK_ASSIGNMENT Task"]);

      await reset();
      await quickAssign(task, "assignee", 1);
      await eventually(["assignee TASK_UNASSIGN Task"]);
    });

    it("writes no row for assigning yourself", async () => {
      const task = await createTask("Task");

      await quickAssign(task, "actor", 0);

      await eventually([]);
    });

    it("notifies the assignees of a task created with POST /tasks", async () => {
      await call(
        TasksController.create,
        request({
          body: {
            name: "Created",
            project_id: projectId,
            status_id: statuses.todo,
            priority_id: priorityId,
            reporter_id: users.actor,
            team_id: teamId,
            assignees: [members.assignee, members.actor],
            attachments: [],
            labels: [],
          },
        })
      );
      const [created] = await query("SELECT id FROM tasks WHERE project_id = $1;", [projectId]);
      taskNames.set(created.id, "Created");

      await eventually(["assignee TASK_ASSIGNMENT Created"]);
    });

    it("notifies the assignee of a new software issue", async () => {
      await call(
        SoftwareIssuesController.create,
        request({ body: { project_id: projectId, name: "Issue", assignee_id: members.assignee } })
      );
      const [issue] = await query("SELECT id FROM tasks WHERE project_id = $1;", [projectId]);
      taskNames.set(issue.id, "Issue");

      await eventually(["assignee TASK_ASSIGNMENT Issue"]);
    });

    it("notifies the assignees of a recurring occurrence, except its reporter", async () => {
      const task = await createTask("Recurring");
      await assign(task, "assignee", "actor");
      await assign(task, "actor", "actor");

      await notifyRecurringTaskAssignees(
        (["assignee", "actor"] as const).map(person => ({
          reporterId: users.actor,
          taskId: task,
          userId: users[person],
          teamId,
        }))
      );

      await eventually(["assignee TASK_ASSIGNMENT Recurring"]);
    });

    it("notifies the next phase's assignee on a handoff, and nothing for the status reset", async () => {
      await query("UPDATE projects SET phase_assignees_enabled = TRUE WHERE id = $1;", [projectId]);
      const [current] = await query(
        "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ('Build', '#70a6f3', $1, 1) RETURNING id;",
        [projectId]
      );
      await query(
        `INSERT INTO project_phases (name, color_code, project_id, sort_index, default_assignee_id)
         VALUES ('Verify', '#70a6f3', $1, 0, $2);`,
        [projectId, members.assignee]
      );
      try {
        const task = await createTask("Handoff");
        await assign(task, "other", "actor");
        await query("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2);", [task, current.id]);

        await socketStatus(task, "done");

        expect(await statusOf(task)).toBe(statuses.todo);
        await eventually(["assignee PHASE_TASK_ASSIGNED Handoff", "other TASK_TRANSITION Handoff"]);
      } finally {
        await query("DELETE FROM project_phases WHERE project_id = $1;", [projectId]);
        await query("UPDATE projects SET phase_assignees_enabled = FALSE WHERE id = $1;", [projectId]);
      }
    });

    it("notifies the affected users when the assignees are replaced on the socket", async () => {
      const task = await createTask("Task");
      await assign(task, "assignee", "actor");

      await on_task_assignees_change(
        io(),
        socket(),
        JSON.stringify({
          task_id: task,
          team_id: teamId,
          team_member_id: [members.other, members.actor],
          project_id: projectId,
          reporter_id: users.actor,
          mode: 0,
        })
      );

      await eventually(["assignee TASK_UNASSIGN Task", "other TASK_ASSIGNMENT Task"]);
    });

    it("notifies the affected users when PUT /tasks/:id changes the assignees", async () => {
      const task = await createTask("Task");
      await assign(task, "assignee", "actor");

      await call(
        TasksController.update,
        request({
          params: { id: task },
          body: {
            id: task,
            name: "Task",
            project_id: projectId,
            status_id: statuses.todo,
            priority_id: priorityId,
            total_minutes: 0,
            assignees: [members.other, members.actor],
            reporter_id: users.actor,
            inline: true,
          },
        })
      );

      await eventually(["assignee TASK_UNASSIGN Task", "other TASK_ASSIGNMENT Task"]);
    });

    it("writes one row per newly assigned user and task on a bulk assignment", async () => {
      const first = await createTask("First");
      const second = await createTask("Second");
      await assign(first, "assignee", "actor");

      await call(
        TasksController.bulkAssignMembers,
        request({
          body: {
            tasks: [{ id: first }, { id: second }],
            members: [{ id: members.assignee }, { id: members.other }, { id: members.actor }],
            project_id: projectId,
          },
        })
      );

      expect(await summary()).toEqual([
        "assignee TASK_ASSIGNMENT Second",
        "other TASK_ASSIGNMENT First",
        "other TASK_ASSIGNMENT Second",
      ]);
    });

    it("notifies the assignees and reports the blockers of a duplicated task", async () => {
      const blocker = await createTask("Blocker");
      const task = await createTask("Task");
      const subtask = await createTask("Sub", "todo", task);
      await assign(task, "assignee", "assigner");
      await assign(subtask, "other", "assigner");
      await depend(task, blocker);

      await call(
        TaskDuplicateController.duplicate,
        request({
          body: {
            task_id: task,
            project_id: projectId,
            options: { assignees: true, subtasks: true, dependencies: true },
          },
        })
      );
      const copies = await query("SELECT id, name FROM tasks WHERE project_id = $1;", [projectId]);
      copies.forEach((copy: any) => {
        if (!taskNames.has(copy.id)) taskNames.set(copy.id, copy.name);
      });

      const written = await rows();
      expect(written.map(row => `${row.who} ${row.type}`)).toEqual([
        "assignee TASK_ASSIGNMENT",
        "assignee TASK_BLOCKED",
        "other TASK_ASSIGNMENT",
      ]);
    });

    it("notifies the assignee of a task made from a client portal change request", async () => {
      const [client] = await query("INSERT INTO clients (name, team_id) VALUES ($1, $2) RETURNING id;", [
        `Client ${randomUUID().slice(0, 8)}`,
        teamId,
      ]);
      const [changeRequest] = await query(
        `INSERT INTO client_portal_change_requests
           (cr_no, organization_team_id, client_id, project_id, title, description, requester_name, status)
         VALUES ('CR-1', $1, $2, $3, 'Change', 'Please', 'Client', 'approved') RETURNING id;`,
        [teamId, client.id, projectId]
      );

      await convertChangeRequestToWork({
        teamId,
        id: changeRequest.id,
        userId: users.actor,
        actor: { side: "internal", name: "actor", userId: users.actor },
        body: { mode: "create", title: "Converted", assignee_id: members.assignee } as any,
      });
      const [created] = await query("SELECT id FROM tasks WHERE project_id = $1;", [projectId]);
      taskNames.set(created.id, "Converted");

      expect(await summary()).toEqual(["assignee TASK_ASSIGNMENT Converted"]);
    });
  });

  describe("comments", () => {
    const comment = async (
      taskId: string,
      person: Person,
      input: { mentions?: Person[]; assignee?: Person; parent?: string } = {}
    ): Promise<string> => {
      const mentions = input.mentions ?? [];
      const body = await call(
        TaskCommentsController.create,
        request({
          person,
          body: {
            task_id: taskId,
            content: `hello ${mentions.map(mention => `@${mention}`).join(" ")}`,
            mentions: mentions.map(mention => ({ name: mention, team_member_id: members[mention] })),
            attachments: [],
            ...(input.assignee ? { assignee_id: users[input.assignee] } : {}),
            ...(input.parent ? { parent_comment_id: input.parent } : {}),
          },
        })
      );
      return body.id;
    };

    const commentedTask = async () => {
      const task = await createTask("Task");
      await assign(task, "assignee", "actor");
      await assign(task, "actor", "actor");
      return task;
    };

    const byComment = async () => (await rows()).map(row => `${row.who} ${row.type} ${row.comment}`);

    it("writes a mention row with the comment id, and no second row for the mentioned assignee", async () => {
      const task = await commentedTask();

      const id = await comment(task, "actor", { mentions: ["assignee", "other", "actor"] });

      expect(await byComment()).toEqual([`assignee TASK_COMMENT_MENTION ${id}`, `other TASK_COMMENT_MENTION ${id}`]);
    });

    it("writes a mention row when an edit adds a mention", async () => {
      const task = await commentedTask();
      const id = await comment(task, "actor", { mentions: ["other"] });
      await reset();

      await call(
        TaskCommentsController.update,
        request({
          params: { id },
          body: {
            content: "hello @other @assignee",
            mentions: [
              { name: "other", team_member_id: members.other },
              { name: "assignee", team_member_id: members.assignee },
            ],
          },
        })
      );

      expect(await byComment()).toEqual([`assignee TASK_COMMENT_MENTION ${id}`]);
    });

    it("tells the person a comment is assigned to on creation", async () => {
      const task = await commentedTask();

      const id = await comment(task, "actor", { assignee: "other" });

      expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${id}`, `other COMMENT_ASSIGNED ${id}`]);
    });

    it("replaces the recipient's row when the comment is assigned later", async () => {
      const task = await commentedTask();
      const id = await comment(task, "actor");

      for (const person of ["assignee", "other", "actor"] as Person[]) {
        await call(TaskCommentsController.assign, request({ params: { id }, body: { assignee_id: users[person] } }));
      }

      expect(await byComment()).toEqual([`assignee COMMENT_ASSIGNED ${id}`, `other COMMENT_ASSIGNED ${id}`]);
    });

    it("tells the thread's author, assignee and earlier repliers about a reply", async () => {
      const task = await commentedTask();
      const root = await comment(task, "author", { assignee: "other" });
      await comment(task, "replier", { parent: root });
      await reset();

      const reply = await comment(task, "actor", { parent: root });

      expect(await byComment()).toEqual([
        `assignee COMMENT_ADDED ${reply}`,
        `author COMMENT_REPLY ${reply}`,
        `other COMMENT_REPLY ${reply}`,
        `replier COMMENT_REPLY ${reply}`,
      ]);
    });

    it("applies the precedence mention, assigned, reply, added", async () => {
      const task = await commentedTask();
      const root = await comment(task, "assignee");
      await reset();

      // The task assignee is also the thread's author: a reply, or a mention if mentioned.
      const reply = await comment(task, "actor", { parent: root });
      expect(await byComment()).toEqual([`assignee COMMENT_REPLY ${reply}`]);

      await reset();
      const mention = await comment(task, "actor", { parent: root, mentions: ["assignee"] });
      expect(await byComment()).toEqual([`assignee TASK_COMMENT_MENTION ${mention}`]);

      await reset();
      const both = await comment(task, "actor", { assignee: "other", mentions: ["other"] });
      expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${both}`, `other TASK_COMMENT_MENTION ${both}`]);
    });

    describe("people who cannot open the task", () => {
      afterEach(async () => {
        await query("UPDATE projects SET restrict_tasks_to_assignee = FALSE WHERE id = $1;", [projectId]);
        await query("UPDATE team_members SET active = TRUE WHERE team_id = $1;", [teamId]);
        for (const person of people) {
          await query(
            `INSERT INTO project_members (id, team_member_id, project_access_level_id, project_id, role_id)
             SELECT $1, $2, (SELECT id FROM project_access_levels WHERE key = 'MEMBER'), $3,
                    (SELECT role_id FROM team_members WHERE id = $2)
             ON CONFLICT DO NOTHING;`,
            [projectMembers[person], members[person], projectId]
          );
        }
      });

      it("keeps somebody removed from the project out, unless addressed", async () => {
        const task = await createTask("Task");
        await assign(task, "assignee", "assigner");
        const root = await comment(task, "author");
        await query("DELETE FROM project_members WHERE id = ANY($1::uuid[]);", [
          [projectMembers.assigner, projectMembers.author],
        ]);
        await reset();

        await socketStatus(task, "doing");
        expect(await summary()).toEqual(["assignee TASK_TRANSITION Task"]);

        await reset();
        const reply = await comment(task, "actor", { parent: root });
        expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${reply}`]);

        // The mention picker and the assign API take any active team member.
        await reset();
        const mention = await comment(task, "actor", { mentions: ["author"] });
        expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${mention}`, `author TASK_COMMENT_MENTION ${mention}`]);

        await reset();
        const assigned = await comment(task, "actor", { assignee: "assigner" });
        expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${assigned}`, `assigner COMMENT_ASSIGNED ${assigned}`]);
      });

      it("keeps a restricted task from assigners and thread participants, unless addressed", async () => {
        await query("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1;", [projectId]);
        const task = await createTask("Task");
        await assign(task, "assignee", "assigner");
        const root = await comment(task, "author");
        await reset();

        await socketStatus(task, "doing");
        expect(await summary()).toEqual(["assignee TASK_TRANSITION Task"]);

        // A mention or an assigned comment opens the task for its addressee.
        await reset();
        const reply = await comment(task, "actor", { parent: root, mentions: ["other"] });
        expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${reply}`, `other TASK_COMMENT_MENTION ${reply}`]);

        await reset();
        const assigned = await comment(task, "actor", { assignee: "replier" });
        expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${assigned}`, `replier COMMENT_ASSIGNED ${assigned}`]);

        // An assignee of a subtask sees the parent.
        await assign(await createTask("Subtask", "todo", task), "assigner", "actor");
        await reset();
        await socketStatus(task, "done");
        expect(await summary()).toEqual(["assignee TASK_TRANSITION Task", "assigner TASK_TRANSITION Task"]);
      });

      it("writes no row for a deactivated assignee", async () => {
        const task = await createTask("Task");
        await assign(task, "assignee", "actor");
        await assign(task, "other", "actor");
        await query("UPDATE team_members SET active = FALSE WHERE id = $1;", [members.other]);

        await socketStatus(task, "doing");
        expect(await summary()).toEqual(["assignee TASK_TRANSITION Task"]);

        await reset();
        const id = await comment(task, "actor");
        expect(await byComment()).toEqual([`assignee COMMENT_ADDED ${id}`]);
      });
    });

    it("writes only PROJECT_COMMENT_MENTION for somebody mentioned in the project chat", async () => {
      await call(
        ProjectCommentsController.create,
        request({
          body: {
            project_id: projectId,
            content: "hello @assignee",
            mentions: [{ id: users.assignee, name: "assignee" }],
          },
        })
      );

      await new Promise(resolve => setTimeout(resolve, 500));
      const written = (await rows()).filter(row => row.who === "assignee" || row.who === "actor");
      expect(written.map(row => `${row.who} ${row.type}`)).toEqual(["assignee PROJECT_COMMENT_MENTION"]);
    });
  });
});
