/**
 * Database-backed checks for per-user comment read watermarks (`task_comment_reads`): the real
 * task comments router with its access guards, over HTTP and PostgreSQL.
 *
 * Runs only when TEST_COMMENT_READS_DATABASE_URL points to a database that has the base schema and
 * all pg-migrations applied.
 */
import { randomUUID } from "crypto";
import express from "express";
import http from "http";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_COMMENT_READS_DATABASE_URL;
let mockPool: Pool;

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: unknown[]) => (mockPool.query as any)(...args),
    connect: () => mockPool.connect(),
  },
}));

import taskCommentsApiRouter from "../routes/apis/task-comments-api-router";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { IO } from "../shared/io";
import { SocketEvents } from "../socket.io/events";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const integration = databaseUrl ? describe : describe.skip;

integration("task comment read watermarks (database)", () => {
  const suffix = randomUUID().slice(0, 8);
  const ids = {
    author: randomUUID(),
    viewer: randomUUID(),
    stranger: randomUUID(),
    team: randomUUID(),
    foreignTeam: randomUUID(),
    ownerRole: randomUUID(),
    memberRole: randomUUID(),
    foreignRole: randomUUID(),
    project: randomUUID(),
    task: randomUUID(),
    subtask: randomUUID(),
    otherTask: randomUUID(),
  };
  const users: Record<string, Record<string, unknown>> = {};
  const members: Record<string, string> = {};
  let server: http.Server;
  let emitEvent: jest.SpyInstance;
  let emitToRoom: jest.SpyInstance;

  const call = (as: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    requestJson(server, method, `/task-comments${path}`, { body, headers: { "x-test-user": as, ...headers } });

  const markRead = (body: Record<string, unknown> = {}, as = "viewer", taskId = ids.task) =>
    call(as, "POST", `/${taskId}/read`, body);

  const unread = async (as = "viewer"): Promise<string[]> => {
    const response = await call(as, "GET", `/${ids.task}`);
    expect(response.status).toBe(200);
    return response.body.body.filter((c: any) => c.is_unread).map((c: any) => c.id);
  };

  const addComment = async (options: {
    by?: string;
    at?: string;
    parent?: string;
    taskId?: string;
    deleted?: boolean;
  } = {}): Promise<string> => {
    const id = randomUUID();
    const by = options.by ?? "author";
    await mockPool.query(
      `INSERT INTO task_comments (id, user_id, team_member_id, task_id, parent_comment_id, created_at, is_deleted)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, users[by].id, members[by], options.taskId ?? ids.task, options.parent ?? null,
        options.at ?? "2026-02-01T10:00:00Z", options.deleted ?? false]
    );
    return id;
  };

  const notify = async (userKey: string, commentId: string | null): Promise<string> =>
    (await mockPool.query(
      `INSERT INTO user_notifications (message, user_id, team_id, task_id, project_id, comment_id)
       VALUES ('comment', $1, $2, $3, $4, $5) RETURNING id`,
      [users[userKey].id, ids.team, ids.task, ids.project, commentId]
    )).rows[0].id;

  const isRead = async (notificationId: string): Promise<boolean> =>
    (await mockPool.query("SELECT read FROM user_notifications WHERE id = $1", [notificationId])).rows[0].read;

  const watermarks = async (): Promise<Array<{ thread_root_id: string | null; last_read_at: Date; team_id: string }>> =>
    (await mockPool.query(
      "SELECT thread_root_id, last_read_at, team_id FROM task_comment_reads WHERE task_id = $1",
      [ids.task]
    )).rows;

  beforeAll(async () => {
    mockPool = new Pool({ connectionString: databaseUrl, options: "-c timezone=UTC" });
    const first = async (sql: string) => (await mockPool.query(sql)).rows[0].id;
    const tz = await first("SELECT id FROM timezones LIMIT 1");

    for (const key of ["author", "viewer", "stranger"] as const) {
      await mockPool.query("INSERT INTO users (id, name, email, timezone_id) VALUES ($1, $2, $3, $4)", [
        ids[key], `cr ${key} ${suffix}`, `cr-${key}-${suffix}@example.test`, tz,
      ]);
    }
    await mockPool.query("INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3), ($4, $5, $6)", [
      ids.team, `cr team ${suffix}`, ids.author, ids.foreignTeam, `cr foreign ${suffix}`, ids.stranger,
    ]);
    await mockPool.query(
      `INSERT INTO roles (id, name, team_id, owner)
       VALUES ($1, 'Owner', $4, TRUE), ($2, 'Member', $4, FALSE), ($3, 'Owner', $5, TRUE)`,
      [ids.ownerRole, ids.memberRole, ids.foreignRole, ids.team, ids.foreignTeam]
    );
    for (const [key, teamId, roleId, owner] of [
      ["author", ids.team, ids.ownerRole, true],
      ["viewer", ids.team, ids.memberRole, false],
      ["stranger", ids.foreignTeam, ids.foreignRole, true],
    ] as const) {
      members[key] = (await mockPool.query(
        "INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3) RETURNING id",
        [teamId, roleId, ids[key]]
      )).rows[0].id;
      users[key] = {
        id: ids[key], name: `cr ${key}`, team_id: teamId, team_member_id: members[key], owner,
        is_admin: owner, role_name: owner ? "Owner" : "Member", is_guest: false,
      };
    }

    const projectStatus = await first("SELECT id FROM sys_project_statuses LIMIT 1");
    const projectPriority = await first("SELECT id FROM sys_project_priorities LIMIT 1");
    await mockPool.query(
      "INSERT INTO projects (id, name, key, team_id, owner_id, status_id, priority_id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [ids.project, `cr project ${suffix}`, `CR${suffix.slice(0, 4)}`.toUpperCase(), ids.team, ids.author,
        projectStatus, projectPriority]
    );
    await mockPool.query(
      `INSERT INTO project_members (project_id, team_member_id, project_access_level_id, role_id)
       VALUES ($1, $2, (SELECT id FROM project_access_levels WHERE key = 'MEMBER'), $3)`,
      [ids.project, members.viewer, ids.memberRole]
    );
    const statusId = randomUUID();
    await mockPool.query(
      `INSERT INTO task_statuses (id, name, project_id, team_id, category_id)
       VALUES ($1, 'cr todo', $2, $3, (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1))`,
      [statusId, ids.project, ids.team]
    );
    const priority = await first("SELECT id FROM task_priorities ORDER BY value LIMIT 1");
    for (const [index, [id, parent]] of [[ids.task, null], [ids.subtask, ids.task], [ids.otherTask, null]].entries()) {
      await mockPool.query(
        `INSERT INTO tasks (id, name, project_id, status_id, priority_id, reporter_id, parent_task_id, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, `cr task ${id}`, ids.project, statusId, priority, ids.author, parent, index + 1]
      );
    }

    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.user = { ...users[req.headers["x-test-user"] as string] };
      if (req.headers["x-test-token"]) req.mcpAuth = { teamId: ids.team, userId: req.user.id };
      next();
    });
    app.use("/task-comments", taskCommentsApiRouter);
    server = await listen(app);
  });

  beforeEach(async () => {
    emitEvent = jest.spyOn(DomainEventEmitter, "emit").mockResolvedValue(undefined as never);
    emitToRoom = jest.spyOn(IO, "emitToRoom").mockImplementation(() => undefined);
    await mockPool.query("DELETE FROM user_notifications WHERE task_id = $1", [ids.task]);
    await mockPool.query("DELETE FROM task_comments WHERE task_id = ANY($1::uuid[])", [[ids.task, ids.otherTask]]);
    await mockPool.query("DELETE FROM task_comment_reads WHERE task_id = $1", [ids.task]);
    await mockPool.query("UPDATE projects SET restrict_tasks_to_assignee = FALSE WHERE id = $1", [ids.project]);
    await mockPool.query("UPDATE team_members SET comment_unread_since = '2026-01-01T00:00:00Z' WHERE team_id = $1", [ids.team]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (server) await closeServer(server);
    if (!mockPool) return;
    const teams = [ids.team, ids.foreignTeam];
    await mockPool.query("DELETE FROM user_notifications WHERE team_id = $1", [ids.team]);
    await mockPool.query("DELETE FROM task_comments WHERE task_id = ANY($1::uuid[])", [[ids.task, ids.otherTask]]);
    await mockPool.query("DELETE FROM tasks_assignees WHERE task_id = $1", [ids.subtask]);
    await mockPool.query("DELETE FROM tasks WHERE id = $1", [ids.subtask]);
    await mockPool.query("DELETE FROM tasks WHERE project_id = $1", [ids.project]);
    await mockPool.query("DELETE FROM project_members WHERE project_id = $1", [ids.project]);
    await mockPool.query("DELETE FROM projects WHERE id = $1", [ids.project]);
    await mockPool.query("DELETE FROM team_members WHERE team_id = ANY($1::uuid[])", [teams]);
    await mockPool.query("DELETE FROM roles WHERE team_id = ANY($1::uuid[])", [teams]);
    await mockPool.query("DELETE FROM teams WHERE id = ANY($1::uuid[])", [teams]);
    await mockPool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[ids.author, ids.viewer, ids.stranger]]);
    await mockPool.end();
  });

  it("keeps separate watermarks for the root feed and for each thread", async () => {
    const root = await addComment();
    const secondRoot = await addComment();
    const reply = await addComment({ parent: root });
    const otherReply = await addComment({ parent: secondRoot });

    expect((await unread()).sort()).toEqual([root, secondRoot, reply, otherReply].sort());

    const feed = await markRead();
    expect(feed.status).toBe(200);
    expect(feed.body.body).toEqual({ thread_root_id: null, last_read_at: expect.any(String) });
    expect((await unread()).sort()).toEqual([reply, otherReply].sort());

    const thread = await markRead({ thread_root_id: root });
    expect(thread.body.body.thread_root_id).toBe(root);
    expect(await unread()).toEqual([otherReply]);
    expect((await watermarks()).map(w => w.team_id)).toEqual([ids.team, ids.team]);
  });

  it("never reports own, deleted or pre-baseline comments, and an edit does not make a comment unread", async () => {
    await addComment({ by: "viewer" });
    await addComment({ deleted: true });
    await addComment({ at: "2025-12-31T23:59:59Z" });
    const seen = await addComment();

    expect(await unread()).toEqual([seen]);

    await markRead();
    await mockPool.query("UPDATE task_comments SET is_edited = TRUE, updated_at = NOW() WHERE id = $1", [seen]);
    expect(await unread()).toEqual([]);

    // A watermark below the baseline does not bring older comments back.
    await mockPool.query("DELETE FROM task_comment_reads WHERE task_id = $1", [ids.task]);
    await markRead({ read_until: "2025-01-01T00:00:00Z" });
    expect(await unread()).toEqual([seen]);
  });

  it("compares with millisecond precision, so echoing created_at marks that comment read", async () => {
    const first = await addComment({ at: "2026-02-01T10:00:00.123456Z" });
    const later = await addComment({ at: "2026-02-01T10:00:00.124000Z" });
    const listed = await call("viewer", "GET", `/${ids.task}`);
    const createdAt = listed.body.body.find((c: any) => c.id === first).created_at;
    expect(createdAt).toBe("2026-02-01T10:00:00.123Z");

    await markRead({ read_until: createdAt });

    expect(await unread()).toEqual([later]);
  });

  it("clamps a future read_until to now and never moves a watermark backwards", async () => {
    const before = Date.now();
    const clamped = await markRead({ read_until: "2999-01-01T00:00:00Z" });
    const lastReadAt = Date.parse(clamped.body.body.last_read_at);
    expect(lastReadAt).toBeGreaterThanOrEqual(before - 1000);
    expect(lastReadAt).toBeLessThanOrEqual(Date.now() + 1000);

    const older = await markRead({ read_until: "2026-02-01T00:00:00Z" });

    expect(older.body.body.last_read_at).toBe(clamped.body.body.last_read_at);
    expect(await watermarks()).toHaveLength(1);
  });

  it("marks only the viewer's notifications of the read scope up to read_until", async () => {
    const root = await addComment();
    const newerRoot = await addComment({ at: "2026-03-01T10:00:00Z" });
    const reply = await addComment({ parent: root });
    const inScope = await notify("viewer", root);
    const newer = await notify("viewer", newerRoot);
    const threadScoped = await notify("viewer", reply);
    const withoutComment = await notify("viewer", null);
    const someoneElses = await notify("author", root);

    await markRead({ read_until: "2026-02-15T00:00:00Z" });

    expect(await Promise.all([inScope, newer, threadScoped, withoutComment, someoneElses].map(isRead)))
      .toEqual([true, false, false, false, false]);
    expect(emitToRoom).toHaveBeenCalledWith(`user:${ids.viewer}`, SocketEvents.NOTIFICATIONS_READ);
    expect(emitToRoom).toHaveBeenCalledWith(`user:${ids.viewer}`, SocketEvents.NOTIFICATIONS_STATE_CHANGE, {
      changes: [{ id: inScope, read: true }],
    });

    await markRead({ thread_root_id: root });
    expect(await isRead(threadScoped)).toBe(true);

    emitToRoom.mockClear();
    await markRead({ thread_root_id: root });
    expect(emitToRoom).not.toHaveBeenCalled();
  });

  it("emits no webhook and leaves tasks.updated_at untouched", async () => {
    const root = await addComment();
    await notify("viewer", root);
    const updatedAt = async () =>
      (await mockPool.query("SELECT updated_at::text AS value FROM tasks WHERE id = $1", [ids.task])).rows[0].value;
    const before = await updatedAt();

    await markRead();
    await markRead({ thread_root_id: root });

    expect(await updatedAt()).toBe(before);
    expect(emitEvent).not.toHaveBeenCalled();
  });

  it("returns no unread state to a token request", async () => {
    await addComment();

    const response = await call("viewer", "GET", `/${ids.task}`, undefined, { "x-test-token": "1" });

    expect(response.status).toBe(200);
    expect(response.body.body).toHaveLength(1);
    expect(response.body.body[0]).not.toHaveProperty("is_unread");
  });

  it("rejects a thread_root_id that is not a root comment of the task, and a malformed body", async () => {
    const root = await addComment();
    const reply = await addComment({ parent: root });
    const foreign = await addComment({ taskId: ids.otherTask });

    for (const body of [
      { thread_root_id: reply },
      { thread_root_id: foreign },
      { thread_root_id: "not-a-uuid" },
      { read_until: "yesterday" },
    ]) {
      expect((await markRead(body)).status).toBe(400);
    }
    expect(await watermarks()).toHaveLength(0);
  });

  it("refuses a user of another team with 403", async () => {
    expect((await markRead({}, "stranger")).status).toBe(403);
    expect(await watermarks()).toHaveLength(0);
  });

  it("lets a view-only viewer mark comments read, and refuses a member who cannot see the task", async () => {
    await mockPool.query("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1", [ids.project]);
    expect((await markRead()).status).toBe(403);

    // Assigned to a subtask only: the parent task is visible but read-only.
    await mockPool.query(
      `INSERT INTO tasks_assignees (task_id, team_member_id, project_member_id, assigned_by)
       SELECT $1, $2, id, $3 FROM project_members WHERE project_id = $4 AND team_member_id = $2`,
      [ids.subtask, members.viewer, ids.author, ids.project]
    );
    const comment = await addComment();

    expect((await markRead()).status).toBe(200);
    expect(await unread()).not.toContain(comment);
    expect((await call("viewer", "POST", "", { task_id: ids.task, content: "x", mentions: [] })).status).toBe(403);
  });

  it("applies the migration again without moving existing baselines", async () => {
    const statements: string[] = [];
    require("../../database/pg-migrations/1799100000000_create_task_comment_reads.js")
      .up({ sql: (sql: string) => statements.push(sql) });

    for (const sql of statements) await mockPool.query(sql);

    const baseline = await mockPool.query("SELECT comment_unread_since FROM team_members WHERE id = $1", [members.viewer]);
    expect(baseline.rows[0].comment_unread_since.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});
