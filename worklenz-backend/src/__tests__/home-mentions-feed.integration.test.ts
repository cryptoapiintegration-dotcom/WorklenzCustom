/**
 * Database-backed checks for the Home comment feed, GET /home/mentions (TAS-165): which comments it
 * holds, its filters and count, and that `can_reply` / `can_resolve` agree with the route guards.
 *
 * Runs only when TEST_HOME_FEED_DATABASE_URL points to a database that has the base schema and all
 * pg-migrations applied. The role must be allowed to `SET session_replication_role` (superuser).
 */
import { randomUUID } from "crypto";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_HOME_FEED_DATABASE_URL;
let mockPool: Pool;

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: unknown[]) => (mockPool.query as any)(...args),
    connect: () => mockPool.connect(),
  },
}));

import HomePageController from "../controllers/home-page-controller";
import taskCommentsApiRouter from "../routes/apis/task-comments-api-router";

const integration = databaseUrl ? describe : describe.skip;

interface IFeedItem {
  id: string;
  parent_comment_id: string | null;
  is_mention: boolean;
  is_assigned: boolean;
  can_reply: boolean;
  can_resolve: boolean;
}

integration("Home comment feed (database)", () => {
  const suffix = randomUUID().slice(0, 8);
  const users = { me: randomUUID(), owner: randomUUID(), guest: randomUUID() };
  const teams = { own: randomUUID(), other: randomUUID() };
  const roles = { owner: randomUUID(), member: randomUUID(), otherOwner: randomUUID(), otherMember: randomUUID() };
  const projects = {
    open: randomUUID(),
    restricted: randomUUID(),
    notMine: randomUUID(),
    archivedByMe: randomUUID(),
    otherTeam: randomUUID(),
    // A permission scheme assigned to each denies Member one permission.
    noComment: randomUUID(),
    noView: randomUUID(),
  };
  const tasks = {
    open: randomUUID(),
    restrictedOthers: randomUUID(),
    restrictedUnrelated: randomUUID(),
    restrictedMine: randomUUID(),
    archived: randomUUID(),
    notMine: randomUUID(),
    archivedByMe: randomUUID(),
    otherTeam: randomUUID(),
    noComment: randomUUID(),
    noView: randomUUID(),
  };
  const members: Record<string, string> = {};
  const projectMembers: Record<string, string> = {};
  const comments: Record<string, string> = {};
  let commentCount = 0;

  const query = (text: string, params?: unknown[]) => mockPool.query(text, params);

  const addComment = async (
    name: string,
    task: keyof typeof tasks,
    options: {
      assignee?: keyof typeof users;
      mentions?: Array<keyof typeof users>;
      parent?: string;
      resolved?: boolean;
      deleted?: boolean;
    } = {}
  ) => {
    const id = randomUUID();
    comments[name] = id;
    const team = task === "otherTeam" ? "other" : "own";
    // Later comments are newer, so the feed returns them first.
    const createdAt = new Date(Date.UTC(2026, 0, 1, 0, commentCount++)).toISOString();
    await query(
      `INSERT INTO task_comments (id, user_id, team_member_id, task_id, created_at, assignee_id, parent_comment_id,
                                  resolved_at, resolved_by, is_deleted)
       VALUES ($1, $2, $3, $4, $5::TIMESTAMPTZ, $6, $7,
               CASE WHEN $8::BOOLEAN THEN $5::TIMESTAMPTZ END, CASE WHEN $8::BOOLEAN THEN $2::UUID END, $9)`,
      [
        id,
        users.owner,
        members[`${team}:owner`],
        tasks[task],
        createdAt,
        options.assignee ? users[options.assignee] : null,
        options.parent ? comments[options.parent] : null,
        options.resolved ?? false,
        options.deleted ?? false,
      ]
    );
    await query(
      "INSERT INTO task_comment_contents (index, comment_id, team_member_id, text_content) VALUES (0, $1, $2, $3)",
      [id, members[`${team}:owner`], name]
    );
    for (const [index, user] of (options.mentions ?? []).entries()) {
      await query(
        `INSERT INTO task_comment_mentions (comment_id, mentioned_index, mentioned_by, informed_by)
         VALUES ($1, $2, $3, $4)`,
        [id, index, users.owner, members[`${team}:${user}`]]
      );
    }
  };

  const sessionOf = (user: keyof typeof users) => ({
    id: users[user],
    team_id: teams.own,
    team_member_id: members[`own:${user}`],
    owner: user === "owner",
    is_admin: false,
  });

  const makeRes = () => {
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.send = (body: unknown) => {
      res.body = body;
      res.onSend?.();
      return res;
    };
    return res;
  };

  const getFeed = async (user: keyof typeof users, params: Record<string, string> = {}) => {
    const res = makeRes();
    await HomePageController.getMentions({ user: sessionOf(user), query: params } as any, res);
    expect(res.statusCode).toBe(200);
    return res.body.body as { items: IFeedItem[]; assigned_count: number };
  };

  // Compared by name so that a failure says which comment is wrong.
  const namesOf = (items: IFeedItem[]) =>
    items.map(item => Object.keys(comments).find(name => comments[name] === item.id));

  /** Whether every guard in front of the route's controller lets the request through. */
  const passesGuards = async (method: "post" | "patch", path: string, req: Record<string, unknown>) => {
    const layer = (taskCommentsApiRouter as any).stack.find(
      (item: any) => item.route?.path === path && item.route.methods[method]
    );
    for (const { handle } of layer.route.stack.slice(0, -1)) {
      const passed = await new Promise<boolean>((resolve, reject) => {
        const res = makeRes();
        res.onSend = () => resolve(false);
        // The access guard enforces the assignee edit scope only for methods that write.
        Object.assign(req, { method: method.toUpperCase() });
        Promise.resolve(handle(req, res, () => resolve(true))).catch(reject);
      });
      if (!passed) return false;
    }
    return true;
  };

  const serverAcceptsReply = (user: keyof typeof users, taskId: string, parentId: string) =>
    passesGuards("post", "/", {
      user: sessionOf(user),
      params: {},
      query: {},
      body: { task_id: taskId, parent_comment_id: parentId, content: "ok", mentions: [], attachments: [] },
    });

  const serverAcceptsResolve = (user: keyof typeof users, commentId: string) =>
    passesGuards("patch", "/:id/resolve", { user: sessionOf(user), params: { id: commentId }, query: {}, body: {} });

  beforeAll(async () => {
    mockPool = new Pool({ connectionString: databaseUrl });
    const one = async (text: string) => (await query(text)).rows[0].id as string;
    const timezone = await one("SELECT id FROM timezones LIMIT 1");
    const projectStatus = await one("SELECT id FROM sys_project_statuses LIMIT 1");
    const projectPriority = await one("SELECT id FROM sys_project_priorities LIMIT 1");
    const taskPriority = await one("SELECT id FROM task_priorities ORDER BY value LIMIT 1");
    const category = await one("SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1");
    const accessLevels = {
      me: await one("SELECT id FROM project_access_levels WHERE key = 'MEMBER'"),
      // A trigger derives team_members.is_guest from this.
      guest: await one("SELECT id FROM project_access_levels WHERE key = 'GUEST'"),
    };

    for (const [name, id] of Object.entries(users)) {
      await query("INSERT INTO users (id, name, email, timezone_id) VALUES ($1, $2, $3, $4)", [
        id, `hf ${name} ${suffix}`, `hf-${name}-${suffix}@example.test`, timezone,
      ]);
    }
    for (const [name, id] of Object.entries(teams)) {
      await query("INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3)", [id, `hf ${name} ${suffix}`, users.owner]);
    }
    await query(
      `INSERT INTO roles (id, name, team_id, owner)
       VALUES ($1, 'Owner', $5, TRUE), ($2, 'Member', $5, FALSE), ($3, 'Owner', $6, TRUE), ($4, 'Member', $6, FALSE)`,
      [roles.owner, roles.member, roles.otherOwner, roles.otherMember, teams.own, teams.other]
    );
    const memberships: Array<["own" | "other", keyof typeof users, string]> = [
      ["own", "owner", roles.owner],
      ["own", "me", roles.member],
      ["own", "guest", roles.member],
      ["other", "owner", roles.otherOwner],
      ["other", "me", roles.otherMember],
    ];
    for (const [team, user, role] of memberships) {
      members[`${team}:${user}`] = (await query(
        "INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3) RETURNING id",
        [teams[team], role, users[user]]
      )).rows[0].id;
    }

    const statuses: Record<string, string> = {};
    for (const [index, [name, id]] of Object.entries(projects).entries()) {
      const team = name === "otherTeam" ? "other" : "own";
      await query(
        `INSERT INTO projects (id, name, key, team_id, owner_id, status_id, priority_id, restrict_tasks_to_assignee)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, `hf ${name} ${suffix}`, `H${index}${suffix.slice(0, 3)}`.toUpperCase(), teams[team], users.owner,
          projectStatus, projectPriority, name === "restricted"]
      );
      statuses[name] = randomUUID();
      await query("INSERT INTO task_statuses (id, name, project_id, team_id, category_id) VALUES ($1, 'hf todo', $2, $3, $4)", [
        statuses[name], id, teams[team], category,
      ]);
      for (const user of ["me", "guest"] as const) {
        const teamMember = members[`${team}:${user}`];
        if (name === "notMine" || !teamMember) continue;
        projectMembers[`${name}:${user}`] = (await query(
          `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [teamMember, accessLevels[user], id, team === "own" ? roles.member : roles.otherMember]
        )).rows[0].id;
      }
    }
    await query("INSERT INTO archived_projects (user_id, project_id) VALUES ($1, $2)", [users.me, projects.archivedByMe]);
    for (const [project, permission] of [["noComment", "Comment"], ["noView", "View project"]] as const) {
      const scheme = (await query("INSERT INTO permission_schemes (team_id, name) VALUES ($1, $2) RETURNING id", [
        teams.own, `hf ${project} ${suffix}`,
      ])).rows[0].id;
      await query(
        "INSERT INTO permission_scheme_grants (scheme_id, role_name, permission, granted) VALUES ($1, 'Member', $2, FALSE)",
        [scheme, permission]
      );
      await query("INSERT INTO project_scheme_assignments (project_id, scheme_id) VALUES ($1, $2)", [projects[project], scheme]);
    }

    const client = await mockPool.connect();
    try {
      await client.query("SET session_replication_role = replica");
      const taskProjects: Record<keyof typeof tasks, keyof typeof projects> = {
        open: "open",
        restrictedOthers: "restricted",
        restrictedUnrelated: "restricted",
        restrictedMine: "restricted",
        archived: "open",
        notMine: "notMine",
        archivedByMe: "archivedByMe",
        otherTeam: "otherTeam",
        noComment: "noComment",
        noView: "noView",
      };
      for (const [index, [name, id]] of Object.entries(tasks).entries()) {
        const project = taskProjects[name as keyof typeof tasks];
        await client.query(
          `INSERT INTO tasks (id, name, project_id, status_id, priority_id, reporter_id, task_no, sort_order, archived)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $9, $8)`,
          [id, `hf ${name}`, projects[project], statuses[project], taskPriority, users.owner, index + 1, name === "archived", index + 1]
        );
      }
      await client.query(
        "INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)",
        [tasks.restrictedMine, projectMembers["restricted:me"], members["own:me"], users.owner]
      );
    } finally {
      await client.query("SET session_replication_role = DEFAULT");
      client.release();
    }

    // In the feed of `me`, oldest first.
    await addComment("noComment", "noComment", { assignee: "me", mentions: ["me"] });
    await addComment("assigned", "open", { assignee: "me" });
    await addComment("mention", "open", { mentions: ["me"] });
    await addComment("both", "open", { assignee: "me", mentions: ["me"] });
    await addComment("resolvedBoth", "open", { assignee: "me", mentions: ["me"], resolved: true });
    await addComment("reply", "open", { parent: "resolvedBoth", mentions: ["me"] });
    await addComment("deletedRoot", "open", { deleted: true });
    await addComment("orphanReply", "open", { parent: "deletedRoot", mentions: ["me"] });
    await addComment("restrictedBoth", "restrictedOthers", { assignee: "me", mentions: ["me"] });
    await addComment("restrictedMine", "restrictedMine", { assignee: "me" });
    // Not in it.
    await addComment("resolvedAssigned", "open", { assignee: "me", resolved: true });
    await addComment("deletedMention", "open", { mentions: ["me"], deleted: true });
    await addComment("someoneElses", "open", { assignee: "owner", mentions: ["owner"] });
    await addComment("restrictedAssigned", "restrictedUnrelated", { assignee: "me" });
    await addComment("archivedTask", "archived", { assignee: "me", mentions: ["me"] });
    await addComment("notMyProject", "notMine", { assignee: "me", mentions: ["me"] });
    await addComment("archivedProject", "archivedByMe", { assignee: "me", mentions: ["me"] });
    await addComment("otherTeam", "otherTeam", { assignee: "me", mentions: ["me"] });
    await addComment("noView", "noView", { assignee: "me", mentions: ["me"] });
    // For the guest.
    await addComment("guestAssigned", "open", { assignee: "guest" });
  });

  afterAll(async () => {
    if (!mockPool) return;
    const taskIds = Object.values(tasks);
    const projectIds = Object.values(projects);
    const teamIds = Object.values(teams);
    const commentIds = Object.values(comments);
    await query("DELETE FROM task_comment_mentions WHERE comment_id = ANY($1::uuid[])", [commentIds]);
    await query("DELETE FROM task_comment_contents WHERE comment_id = ANY($1::uuid[])", [commentIds]);
    await query("DELETE FROM task_comments WHERE id = ANY($1::uuid[])", [commentIds]);
    await query("DELETE FROM tasks_assignees WHERE task_id = ANY($1::uuid[])", [taskIds]);
    await query("DELETE FROM tasks WHERE id = ANY($1::uuid[])", [taskIds]);
    await query("DELETE FROM archived_projects WHERE project_id = ANY($1::uuid[])", [projectIds]);
    await query("DELETE FROM project_members WHERE project_id = ANY($1::uuid[])", [projectIds]);
    await query("DELETE FROM projects WHERE id = ANY($1::uuid[])", [projectIds]);
    await query("DELETE FROM team_members WHERE team_id = ANY($1::uuid[])", [teamIds]);
    await query("DELETE FROM roles WHERE team_id = ANY($1::uuid[])", [teamIds]);
    await query("DELETE FROM teams WHERE id = ANY($1::uuid[])", [teamIds]);
    await query("DELETE FROM users WHERE id = ANY($1::uuid[])", [Object.values(users)]);
    await mockPool.end();
  });

  const everything = [
    "restrictedMine", "restrictedBoth", "orphanReply", "reply", "resolvedBoth", "both", "mention", "assigned",
    "noComment",
  ];

  it.each([
    { filter: "all", expected: everything },
    { filter: "assigned", expected: ["restrictedMine", "restrictedBoth", "both", "assigned", "noComment"] },
    {
      filter: "mentions",
      expected: ["restrictedBoth", "orphanReply", "reply", "resolvedBoth", "both", "mention", "noComment"],
    },
    { filter: "toString", expected: everything },
  ])("returns the comments of filter=$filter, newest first, each once", async ({ filter, expected }) => {
    const feed = await getFeed("me", { filter });

    expect(namesOf(feed.items)).toEqual(expected);
    expect(feed.assigned_count).toBe(5);
  });

  it("flags a comment as a mention, assigned, or both, and a resolved one as a mention only", async () => {
    const { items } = await getFeed("me");
    const flags = (name: string) => {
      const item = items.find(candidate => candidate.id === comments[name])!;
      return [item.is_assigned, item.is_mention];
    };

    expect(flags("assigned")).toEqual([true, false]);
    expect(flags("mention")).toEqual([false, true]);
    expect(flags("both")).toEqual([true, true]);
    expect(flags("resolvedBoth")).toEqual([false, true]);
  });

  it("counts every visible assigned comment, not only the returned page", async () => {
    const feed = await getFeed("me", { limit: "1" });

    expect(namesOf(feed.items)).toEqual(["restrictedMine"]);
    expect(feed.assigned_count).toBe(5);
  });

  it("shows an owner the comments of projects they have not joined", async () => {
    const { items } = await getFeed("owner");

    expect(namesOf(items)).toEqual(["someoneElses"]);
  });

  it("never lets a guest resolve", async () => {
    const feed = await getFeed("guest");

    expect(namesOf(feed.items)).toEqual(["guestAssigned"]);
    expect(feed.items[0].can_resolve).toBe(false);
    expect(await serverAcceptsResolve("guest", comments.guestAssigned)).toBe(false);
  });

  it.each(["me", "guest", "owner"] as const)("offers %s exactly the actions the route guards accept", async user => {
    const { items } = await getFeed(user);
    expect(items.length).toBeGreaterThan(0);

    for (const [index, item] of items.entries()) {
      const { task_id: taskId } = item as IFeedItem & { task_id: string };
      const name = namesOf(items)[index];
      expect([name, item.can_reply]).toEqual([
        name,
        // The controller, behind the guards, refuses a reply under a deleted root.
        name !== "orphanReply" && (await serverAcceptsReply(user, taskId, item.parent_comment_id ?? item.id)),
      ]);
      // Only thread roots can be resolved; the controller refuses a reply too.
      expect([name, item.can_resolve]).toEqual([
        name,
        !item.parent_comment_id && (await serverAcceptsResolve(user, item.id)),
      ]);
    }
  });

  it("offers no reply to a comment whose thread root is deleted, nor edits outside the assignee scope", async () => {
    const { items } = await getFeed("me");
    const item = (name: string) => items.find(candidate => candidate.id === comments[name])!;

    expect(item("orphanReply").can_reply).toBe(false);
    expect(item("restrictedBoth")).toMatchObject({ can_reply: false, can_resolve: false });
    expect(item("restrictedMine")).toMatchObject({ can_reply: true, can_resolve: true });
  });

  // The parity test above checks that the route guards refuse the same actions.
  it('offers no action without the "Comment" permission, and no item without "View project"', async () => {
    const { items } = await getFeed("me");

    expect(items.find(item => item.id === comments.noComment)).toMatchObject({ can_reply: false, can_resolve: false });
    expect(namesOf(items)).not.toContain("noView");
  });
});
