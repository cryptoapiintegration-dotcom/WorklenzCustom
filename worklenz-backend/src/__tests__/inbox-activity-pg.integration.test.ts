import { randomUUID } from "crypto";

import db from "../config/db";
import NotificationController from "../controllers/notification-controller";
import ProjectCommentsController from "../controllers/project-comments-controller";
import TaskCommentsController from "../controllers/task-comments-controller";
import { IO } from "../shared/io";
import { SocketEvents } from "../socket.io/events";

jest.mock("../shared/email", () => ({
  ...jest.requireActual("../shared/email"),
  sendEmail: async () => null,
}));

const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER);
const integration = hasDatabase ? describe : describe.skip;

type Person = "owner" | "member";

integration("Home Inbox activity (PostgreSQL)", () => {
  jest.setTimeout(60_000);

  const users = {} as Record<Person, string>;
  /** team_members ids in the session team. */
  const members = {} as Record<Person, string>;
  const projects: Record<string, string> = {};
  const tasks: Record<string, string> = {};
  let teamId: string;
  let otherTeamId: string;
  let priorityId: string;
  let emitted: jest.SpyInstance;

  const query = async (text: string, values?: unknown[]) => (await db.query(text, values)).rows;

  const createTeam = async (name: string) => {
    const [team] = await query("INSERT INTO teams (name, user_id) VALUES ($1, $2) RETURNING id;", [
      `${name} ${randomUUID().slice(0, 8)}`,
      users.owner,
    ]);
    const ids = {} as Record<Person, string>;
    for (const person of ["owner", "member"] as Person[]) {
      const isOwner = person === "owner";
      const [role] = await query(
        `INSERT INTO roles (name, team_id, default_role, admin_role, owner)
         VALUES ($1, $2, $3, $4, $4) RETURNING id;`,
        [isOwner ? "Owner" : "Member", team.id, !isOwner, isOwner]
      );
      const [row] = await query("INSERT INTO team_members (team_id, user_id, role_id) VALUES ($1, $2, $3) RETURNING id;", [
        team.id,
        users[person],
        role.id,
      ]);
      ids[person] = row.id;
    }
    return { id: team.id as string, members: ids };
  };

  /** A project of the team that the member belongs to, with one task per name. */
  const createProject = async (name: string, team: { id: string; members: Record<Person, string> }, taskNames: string[]) => {
    const [status] = await query("SELECT id FROM sys_project_statuses LIMIT 1;");
    const [row] = await query("SELECT create_project($1::json) AS res;", [
      JSON.stringify({
        name: `${name} ${randomUUID().slice(0, 8)}`,
        key: `A${randomUUID().slice(0, 4).toUpperCase()}`,
        color_code: "#70a6f3",
        status_id: status.id,
        user_id: users.owner,
        team_id: team.id,
        project_type: "general",
        project_created_log: "@user created project",
      }),
    ]);
    projects[name] = row.res.id;
    await query("SELECT create_project_member($1::json);", [
      JSON.stringify({
        team_member_id: team.members.member,
        team_id: team.id,
        project_id: projects[name],
        user_id: users.owner,
        access_level: "MEMBER",
      }),
    ]);

    for (const taskName of taskNames) {
      const [task] = await query(
        `INSERT INTO tasks (name, priority_id, project_id, reporter_id, status_id, sort_order)
         VALUES ($1, $2, $3, $4,
                 (SELECT id FROM task_statuses WHERE project_id = $3 ORDER BY sort_order LIMIT 1),
                 (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM tasks WHERE project_id = $3))
         RETURNING id;`,
        [taskName, priorityId, projects[name], users.owner]
      );
      tasks[taskName] = task.id;
    }
  };

  const createComment = async (taskId: string, options: { assignee?: Person; mention?: Person } = {}) => {
    const [comment] = await query(
      `INSERT INTO task_comments (user_id, team_member_id, task_id, assignee_id)
       VALUES ($1, $2, $3, $4) RETURNING id;`,
      [users.owner, members.owner, taskId, options.assignee ? users[options.assignee] : null]
    );
    if (options.mention) {
      await query(
        `INSERT INTO task_comment_mentions (comment_id, mentioned_index, mentioned_by, informed_by)
         VALUES ($1, 0, $2, $3);`,
        [comment.id, users.owner, members[options.mention]]
      );
    }
    return comment.id as string;
  };

  const notify = async (input: {
    task?: string;
    project?: string;
    team?: string;
    comment?: string;
    type?: string;
    at?: string;
  }) => {
    const [row] = await query(
      `INSERT INTO user_notifications
           (message, user_id, team_id, task_id, project_id, comment_id, notification_type_key, created_at)
       VALUES ('event', $1, $2, $3, $4, $5, $6, COALESCE($7::TIMESTAMPTZ, clock_timestamp()))
       RETURNING id;`,
      [
        users.member,
        input.team ?? teamId,
        input.task ? tasks[input.task] : null,
        input.project ? projects[input.project] : null,
        input.comment ?? null,
        input.type ?? "TASK_ASSIGNMENT",
        input.at ?? null,
      ]
    );
    return row.id as string;
  };

  const sessionUser = (person: Person) => ({
    id: users[person],
    team_id: teamId,
    team_member_id: members[person],
    name: person,
    email: `${person}@example.com`,
    owner: person === "owner",
    is_admin: person === "owner",
  });

  const call = async (
    handler: (req: any, res: any) => Promise<any>,
    input: { person?: Person; params?: object; body?: object; query?: object } = {}
  ) => {
    const res: any = { statusCode: 200 };
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.send = (body: unknown) => {
      res.body = body;
      return res;
    };
    await handler(
      {
        user: sessionUser(input.person ?? "member"),
        params: input.params ?? {},
        body: input.body ?? {},
        query: input.query ?? {},
        headers: {},
        get: () => undefined,
      },
      res
    );
    return res;
  };

  const activity = async (queryParams: object = {}) =>
    (await call(NotificationController.getActivity, { query: queryParams })).body.body;
  const unreadCount = async () => (await call(NotificationController.getActivityUnreadCount)).body.body;

  /** State changes pushed to the member's tabs. */
  const pushedStates = () =>
    emitted.mock.calls
      .filter(([room, event]) => room === `user:${users.member}` && event === SocketEvents.NOTIFICATIONS_STATE_CHANGE)
      .map(([, , payload]) => payload);

  beforeAll(async () => {
    const [timezone] = await query("SELECT id FROM timezones LIMIT 1;");
    for (const person of ["owner", "member"] as Person[]) {
      const [user] = await query(
        `INSERT INTO users (name, email, password, setup_completed, timezone_id)
         VALUES ($1, $2, 'hash', TRUE, $3) RETURNING id;`,
        [person, `${person}-${randomUUID()}@example.com`, timezone.id]
      );
      users[person] = user.id;
    }
    [{ id: priorityId }] = await query("SELECT id FROM task_priorities WHERE LOWER(name) = 'medium';");

    const team = await createTeam("Activity");
    const otherTeam = await createTeam("Elsewhere");
    teamId = team.id;
    otherTeamId = otherTeam.id;
    Object.assign(members, team.members);

    await createProject("open", team, ["Visible", "Archived"]);
    await createProject("left", team, ["Left behind"]);
    await createProject("hidden", team, ["In archived project"]);
    await createProject("restricted", team, ["Unassigned", "Assigned", "Mentioned", "Comment assigned"]);
    await createProject("foreign", otherTeam, ["Other team"]);

    await query("UPDATE tasks SET archived = TRUE WHERE id = $1;", [tasks.Archived]);
    await query("DELETE FROM project_members WHERE project_id = $1 AND team_member_id = $2;", [
      projects.left,
      members.member,
    ]);
    await query("INSERT INTO archived_projects (user_id, project_id) VALUES ($1, $2);", [users.member, projects.hidden]);
    await query("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1;", [projects.restricted]);
    await query(
      `INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
       SELECT $1, id, team_member_id, $2 FROM project_members WHERE project_id = $3 AND team_member_id = $4;`,
      [tasks.Assigned, users.owner, projects.restricted, members.member]
    );
  });

  beforeEach(async () => {
    await query("DELETE FROM user_notifications WHERE user_id = ANY($1::uuid[]);", [Object.values(users)]);
    emitted = jest.spyOn(IO, "emitToRoom");
  });

  afterEach(() => emitted.mockRestore());

  afterAll(async () => {
    // Notification writers of the comment paths are not awaited.
    await new Promise(resolve => setTimeout(resolve, 500));
    await db.pool.end();
  });

  it("returns only rows of the session team for tasks the user can open", async () => {
    const mention = await createComment(tasks.Mentioned, { mention: "member" });
    const assigned = await createComment(tasks["Comment assigned"], { assignee: "member" });

    await notify({ task: "Visible", project: "open" });
    await notify({ task: "Archived", project: "open" });
    await notify({ task: "Left behind", project: "left" });
    await notify({ task: "In archived project", project: "hidden" });
    await notify({ task: "Unassigned", project: "restricted" });
    await notify({ task: "Assigned", project: "restricted" });
    await notify({ task: "Mentioned", project: "restricted", comment: mention });
    await notify({ task: "Comment assigned", project: "restricted", comment: assigned });
    await notify({ task: "Other team", project: "foreign", team: otherTeamId });
    await notify({ project: "open", type: "PROJECT_COMMENT_ADDED" });

    const page = await activity();

    expect(page.items.map((item: { task_name: string }) => item.task_name)).toEqual([
      "Comment assigned",
      "Mentioned",
      "Assigned",
      "Visible",
    ]);
    expect(page.next_cursor).toBeNull();
    expect(await unreadCount()).toBe(4);
  });

  it("pages newest first without losing rows that share a timestamp", async () => {
    const at = "2026-05-01T10:00:00.123456Z";
    const ids = [
      await notify({ task: "Visible", project: "open", at }),
      await notify({ task: "Visible", project: "open", at }),
      await notify({ task: "Visible", project: "open", at }),
    ];

    const first = await activity({ limit: "2" });
    const second = await activity({ limit: "2", cursor: first.next_cursor });

    expect([...first.items, ...second.items].map(item => item.id)).toEqual([...ids].sort().reverse());
    expect(second.next_cursor).toBeNull();
    const refused = await call(NotificationController.getActivity, { query: { cursor: "nonsense" } });
    expect(refused.statusCode).toBe(400);
  });

  it("marks items read and unread and tells the user's other tabs", async () => {
    const id = await notify({ task: "Visible", project: "open" });

    await call(NotificationController.update, { params: { id } });
    expect(await unreadCount()).toBe(0);
    await call(NotificationController.unread, { params: { id } });
    expect(await unreadCount()).toBe(1);
    await call(NotificationController.readAll);
    expect(await unreadCount()).toBe(0);

    expect(pushedStates()).toEqual([
      { changes: [{ id, read: true }] },
      { changes: [{ id, read: false }] },
      { all_read: true },
    ]);
  });

  it("does not let a user change another user's item", async () => {
    const id = await notify({ task: "Visible", project: "open" });

    await call(NotificationController.update, { person: "owner", params: { id } });

    expect(await unreadCount()).toBe(1);
    expect(pushedStates()).toEqual([]);
  });

  // A comment that both mentions and assigns somebody gives them the mention row only.
  it.each([
    ["COMMENT_ASSIGNED", undefined],
    ["TASK_COMMENT_MENTION", "member" as const],
  ])("resolves and reopens the assignee's %s item together with the comment", async (type, mention) => {
    const comment = await createComment(tasks.Visible, { assignee: "member", mention });
    const id = await notify({ task: "Visible", project: "open", comment, type });
    const state = async () => {
      const { items } = await activity();
      return items.map((item: { id: string; read: boolean; resolved: boolean }) => [item.id, item.read, item.resolved]);
    };

    await call(TaskCommentsController.resolve.bind(TaskCommentsController), { person: "owner", params: { id: comment } });
    expect(await state()).toEqual([[id, true, true]]);

    await call(TaskCommentsController.reopen.bind(TaskCommentsController), { person: "owner", params: { id: comment } });
    expect(await state()).toEqual([[id, false, false]]);

    expect(pushedStates()).toEqual([
      { changes: [{ id, read: true, resolved: true }] },
      { changes: [{ id, read: false, resolved: false }] },
    ]);
  });

  it("still sends the comment webhook when telling the open tabs fails", async () => {
    const comment = await createComment(tasks.Visible, { assignee: "member" });
    const webhook = jest.spyOn(TaskCommentsController as any, "emitCommentThreadEvent");
    const realQuery = db.query.bind(db) as (text: string, values?: unknown[]) => Promise<any>;
    const failing = jest.spyOn(db, "query").mockImplementation(((text: string, values?: unknown[]) =>
      text.includes("FROM user_notifications WHERE comment_id")
        ? Promise.reject(new Error("connection lost"))
        : realQuery(text, values)) as never);

    try {
      const res = await call(TaskCommentsController.resolve.bind(TaskCommentsController), {
        person: "owner",
        params: { id: comment },
      });

      expect(res.body.done).toBe(true);
      expect(webhook).toHaveBeenCalledTimes(1);
    } finally {
      failing.mockRestore();
      webhook.mockRestore();
    }
  });

  it("delivers a project chat message to every tab of the recipient", async () => {
    await call(ProjectCommentsController.create.bind(ProjectCommentsController), {
      person: "owner",
      body: { project_id: projects.open, content: "Hello", mentions: [] },
    });

    expect(emitted).toHaveBeenCalledWith(
      `user:${users.member}`,
      SocketEvents.NEW_PROJECT_COMMENT_RECEIVED,
      expect.objectContaining({ project_id: projects.open, author_id: users.owner })
    );
  });
});
