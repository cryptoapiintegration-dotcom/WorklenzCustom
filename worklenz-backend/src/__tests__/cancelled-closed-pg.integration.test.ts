import { randomUUID } from "crypto";
import { Pool, PoolClient } from "pg";

const hasDatabase = Boolean(
  process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER
);
const integration = hasDatabase ? describe : describe.skip;

integration("Cancelled/Closed PostgreSQL integration tests (PR 1)", () => {
  let pool: Pool;
  let userId: string;
  let teamId: string;
  let teamMemberId: string;
  let projectMemberId: string;
  let projectId: string;
  let priorityId: string;
  let todoStatusId: string;
  let doingStatusId: string;
  let doneStatusId: string;
  let closedStatusId: string;
  let cancelledStatusId: string;
  let todoCategoryId: string;
  let doneCategoryId: string;
  let cancelledCategoryId: string;

  beforeAll(async () => {
    pool = new Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    });

    const tzRes = await pool.query(`SELECT id FROM timezones LIMIT 1`);
    const timezoneId = tzRes.rows[0]?.id;
    if (!timezoneId) {
      throw new Error("No timezone row found in test database");
    }

    const email = `pg-cancel-test-${randomUUID()}@example.com`;
    const userRes = await pool.query(
      `INSERT INTO users (name, email, password, setup_completed, timezone_id)
       VALUES ('PG Test User', $1, 'hash', TRUE, $2)
       RETURNING id`,
      [email, timezoneId]
    );
    userId = userRes.rows[0].id;

    const teamRes = await pool.query(
      `INSERT INTO teams (name, user_id) VALUES ($1, $2) RETURNING id`,
      [`PG Test Team ${randomUUID().slice(0, 8)}`, userId]
    );
    teamId = teamRes.rows[0].id;

    const roleRes = await pool.query(
      `INSERT INTO roles (name, team_id, default_role, admin_role, owner)
       VALUES ('Owner', $1, TRUE, TRUE, TRUE)
       RETURNING id`,
      [teamId]
    );
    const roleId = roleRes.rows[0].id;

    const tmRes = await pool.query(
      `INSERT INTO team_members (team_id, user_id, role_id)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [teamId, userId, roleId]
    );
    teamMemberId = tmRes.rows[0].id;

    const catsRes = await pool.query(
      `SELECT id, is_todo, is_done, is_cancelled FROM sys_task_status_categories`
    );
    todoCategoryId = catsRes.rows.find((r) => r.is_todo)?.id;
    doneCategoryId = catsRes.rows.find((r) => r.is_done)?.id;
    cancelledCategoryId = catsRes.rows.find((r) => r.is_cancelled)?.id;

    const projectStatusRes = await pool.query(`SELECT id FROM sys_project_statuses LIMIT 1`);
    const projectStatusId = projectStatusRes.rows[0]?.id;
    if (!projectStatusId) {
      throw new Error("No sys_project_statuses row found in test database");
    }

    const projRes = await pool.query(
      `SELECT create_project($1::json) AS res`,
      [
        JSON.stringify({
          name: `PG Cancel Proj ${randomUUID().slice(0, 8)}`,
          key: `PG${Math.floor(100 + Math.random() * 900)}`,
          color_code: "#70a6f3",
          status_id: projectStatusId,
          user_id: userId,
          team_id: teamId,
          project_type: "general",
          project_created_log: "@user created project",
        }),
      ]
    );
    projectId = projRes.rows[0].res.id;

    const prioRes = await pool.query(`SELECT id FROM task_priorities LIMIT 1`);
    priorityId = prioRes.rows[0]?.id;
    if (!priorityId) {
      throw new Error("No task_priorities row found in test database");
    }

    const pmRes = await pool.query(
      `SELECT id FROM project_members WHERE project_id = $1 AND team_member_id = $2 LIMIT 1`,
      [projectId, teamMemberId]
    );
    projectMemberId = pmRes.rows[0]?.id;
    if (!projectMemberId) {
      throw new Error("No project_member row found for test project");
    }

    const stRes = await pool.query(
      `SELECT ts.id, ts.name, ts.is_closed, stsc.is_todo, stsc.is_doing, stsc.is_done, stsc.is_cancelled
       FROM task_statuses ts
       JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id
       WHERE ts.project_id = $1`,
      [projectId]
    );
    todoStatusId = stRes.rows.find((r) => r.is_todo && r.name === "To Do")?.id ?? stRes.rows.find((r) => r.is_todo)?.id;
    doingStatusId = stRes.rows.find((r) => r.is_doing)?.id;
    doneStatusId = stRes.rows.find((r) => r.is_done && !r.is_closed)?.id;
    closedStatusId = stRes.rows.find((r) => r.is_done && r.is_closed)?.id;
    cancelledStatusId = stRes.rows.find((r) => r.is_cancelled)?.id;
  });

  beforeEach(async () => {
    await pool.query(`DELETE FROM tasks WHERE project_id = $1`, [projectId]);
  });

  afterAll(async () => {
    if (pool) {
      if (projectId) {
        await pool.query(`DELETE FROM tasks WHERE project_id = $1`, [projectId]).catch(() => undefined);
        await pool.query(`DELETE FROM task_statuses WHERE project_id = $1`, [projectId]).catch(() => undefined);
        await pool.query(`DELETE FROM projects WHERE id = $1`, [projectId]).catch(() => undefined);
      }
      if (teamId) {
        await pool.query(`DELETE FROM team_members WHERE team_id = $1`, [teamId]).catch(() => undefined);
        await pool.query(`DELETE FROM roles WHERE team_id = $1`, [teamId]).catch(() => undefined);
        await pool.query(`DELETE FROM teams WHERE id = $1`, [teamId]).catch(() => undefined);
      }
      if (userId) {
        await pool.query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => undefined);
      }
      await pool.end();
    }
  });

  let nextSortOrder = 1;

  const insertTask = async (name: string, statusId: string, opts?: { parentId?: string; endDate?: string }) => {
    const sortOrder = nextSortOrder++;
    const res = await pool.query(
      `INSERT INTO tasks (name, priority_id, project_id, reporter_id, status_id, parent_task_id, end_date, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [name, priorityId, projectId, userId, statusId, opts?.parentId ?? null, opts?.endDate ?? null, sortOrder]
    );
    return res.rows[0].id as string;
  };

  it("P1-1: preserves completed_at on Done -> Closed and resets to NULL on Cancelled or Doing", async () => {
    const taskId = await insertTask("CompletedAt Task", todoStatusId);

    const fixedTime = "2025-01-15T10:00:00.000Z";
    await pool.query(`UPDATE tasks SET status_id = $1 WHERE id = $2`, [doneStatusId, taskId]);
    await pool.query(`UPDATE tasks SET completed_at = $1 WHERE id = $2`, [fixedTime, taskId]);

    // Done -> Closed via handle_on_task_status_change preserves completed_at
    const res = await pool.query(`SELECT handle_on_task_status_change($1, $2, $3) AS res`, [
      userId,
      taskId,
      closedStatusId,
    ]);
    expect(new Date(res.rows[0].res.completed_at).toISOString()).toBe(fixedTime);

    // Closed -> Cancelled resets completed_at to NULL
    await pool.query(`SELECT handle_on_task_status_change($1, $2, $3)`, [
      userId,
      taskId,
      cancelledStatusId,
    ]);
    const afterCancel = await pool.query(`SELECT completed_at FROM tasks WHERE id = $1`, [taskId]);
    expect(afterCancel.rows[0].completed_at).toBeNull();
  });

  it("P1-2: get_task_complete_ratio excludes Cancelled subtasks from denominator", async () => {
    const parentId = await insertTask("Parent Task", todoStatusId);
    await insertTask("Done Sub", doneStatusId, { parentId });
    await insertTask("Cancelled Sub", cancelledStatusId, { parentId });

    const ratioRes = await pool.query(`SELECT get_task_complete_ratio($1) AS res`, [parentId]);
    expect(ratioRes.rows[0].res.total_tasks).toBe(2);
    expect(ratioRes.rows[0].res.total_completed).toBe(1);
    expect(ratioRes.rows[0].res.ratio).toBe(50);

    // When all subtasks are Cancelled, falls back to parent's own is_done status
    const parent2Id = await insertTask("Parent All Cancelled", doneStatusId);
    await insertTask("Only Cancelled Sub", cancelledStatusId, { parentId: parent2Id });
    const ratio2Res = await pool.query(`SELECT get_task_complete_ratio($1) AS res`, [parent2Id]);
    expect(ratio2Res.rows[0].res.total_tasks).toBe(0);
    expect(ratio2Res.rows[0].res.ratio).toBe(100);
  });

  it("P2-3: move_tasks_and_delete_status handles last Cancelled status with and without tasks", async () => {
    const taskId = await insertTask("Task on Cancelled", cancelledStatusId);

    // Deleting last Cancelled status with tasks and no replacing_status fails
    await expect(
      pool.query(`SELECT move_tasks_and_delete_status($1::json)`, [
        JSON.stringify({ id: cancelledStatusId, project_id: projectId }),
      ])
    ).rejects.toThrow("ERROR_ONE_SHOULD_EXISTS");

    // Deleting last Cancelled status with explicit replacing_status moves task and deletes status
    await pool.query(`SELECT move_tasks_and_delete_status($1::json)`, [
      JSON.stringify({ id: cancelledStatusId, project_id: projectId, replacing_status: todoStatusId }),
    ]);
    const moved = await pool.query(`SELECT status_id FROM tasks WHERE id = $1`, [taskId]);
    expect(moved.rows[0].status_id).toBe(todoStatusId);

    // Recreate a Cancelled status with no tasks and delete it cleanly
    const extraRes = await pool.query(
      `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
       VALUES ('Cancelled 2', $1, $2, $3, 99) RETURNING id`,
      [projectId, teamId, cancelledCategoryId]
    );
    const extraCancelledId = extraRes.rows[0].id;
    await expect(
      pool.query(`SELECT move_tasks_and_delete_status($1::json)`, [
        JSON.stringify({ id: extraCancelledId, project_id: projectId }),
      ])
    ).resolves.toBeDefined();

    // Restore cancelledStatusId for subsequent tests
    const restored = await pool.query(
      `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
       VALUES ('Cancelled', $1, $2, $3, 8) RETURNING id`,
      [projectId, teamId, cancelledCategoryId]
    );
    cancelledStatusId = restored.rows[0].id;
  });

  it("P2-3: can_update_task treats Cancelled dependency as non-blocking", async () => {
    const blockerId = await insertTask("Blocker", todoStatusId);
    const dependentId = await insertTask("Dependent", todoStatusId);
    await pool.query(`INSERT INTO task_dependencies (task_id, related_task_id) VALUES ($1, $2)`, [
      dependentId,
      blockerId,
    ]);

    const blocked = await pool.query(`SELECT can_update_task($1, $2) AS can`, [dependentId, doneStatusId]);
    expect(blocked.rows[0].can).toBe(false);

    await pool.query(`UPDATE tasks SET status_id = $1 WHERE id = $2`, [cancelledStatusId, blockerId]);
    const unblocked = await pool.query(`SELECT can_update_task($1, $2) AS can`, [dependentId, doneStatusId]);
    expect(unblocked.rows[0].can).toBe(true);
  });

  it("P2-3: is_overdue and is_overdue_for_date return false for Cancelled and Closed", async () => {
    const pastDate = "2020-01-01T00:00:00.000Z";
    const todoTask = await insertTask("Overdue Todo", todoStatusId, { endDate: pastDate });
    const cancelledTask = await insertTask("Overdue Cancelled", cancelledStatusId, { endDate: pastDate });
    const closedTask = await insertTask("Overdue Closed", closedStatusId, { endDate: pastDate });

    expect((await pool.query(`SELECT is_overdue($1) AS v`, [todoTask])).rows[0].v).toBe(true);
    expect((await pool.query(`SELECT is_overdue($1) AS v`, [cancelledTask])).rows[0].v).toBe(false);
    expect((await pool.query(`SELECT is_overdue($1) AS v`, [closedTask])).rows[0].v).toBe(false);

    expect((await pool.query(`SELECT is_overdue_for_date($1, '2025-01-01'::date) AS v`, [todoTask])).rows[0].v).toBe(true);
    expect((await pool.query(`SELECT is_overdue_for_date($1, '2025-01-01'::date) AS v`, [cancelledTask])).rows[0].v).toBe(false);
    expect((await pool.query(`SELECT is_overdue_for_date($1, '2025-01-01'::date) AS v`, [closedTask])).rows[0].v).toBe(false);
  });

  it("P2-2: DB trigger enforces is_closed = TRUE => category.is_done = TRUE", async () => {
    await expect(
      pool.query(
        `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, is_closed)
         VALUES ('Invalid Closed Todo', $1, $2, $3, 100, TRUE)`,
        [projectId, teamId, todoCategoryId]
      )
    ).rejects.toThrow("ERROR_IS_CLOSED_REQUIRES_DONE_CATEGORY");

    await expect(
      pool.query(
        `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, is_closed)
         VALUES ('Invalid Closed Cancelled', $1, $2, $3, 101, TRUE)`,
        [projectId, teamId, cancelledCategoryId]
      )
    ).rejects.toThrow("ERROR_IS_CLOSED_REQUIRES_DONE_CATEGORY");

    const validRes = await pool.query(
      `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, is_closed)
       VALUES ('Valid Closed Done', $1, $2, $3, 102, TRUE) RETURNING id`,
      [projectId, teamId, doneCategoryId]
    );
    expect(validRes.rows[0].id).toBeTruthy();
    await pool.query(`DELETE FROM task_statuses WHERE id = $1`, [validRes.rows[0].id]);
  });

  it("P2-4: tasks_task_subscriber_notify_done_trigger skips duplicate notify on Done -> Closed", async () => {
    const listener: PoolClient = await pool.connect();
    const notifications: string[] = [];
    listener.on("notification", (msg) => {
      if (msg.channel === "db_task_status_changed" && msg.payload) {
        notifications.push(msg.payload);
      }
    });
    await listener.query("LISTEN db_task_status_changed");

    try {
      const taskId = await insertTask("Notify Task", todoStatusId);
      await pool.query(`UPDATE tasks SET status_id = $1 WHERE id = $2`, [doneStatusId, taskId]);
      await pool.query(`UPDATE tasks SET status_id = $1 WHERE id = $2`, [closedStatusId, taskId]);
      // Give pg_notify delivery a tick
      await new Promise((r) => setTimeout(r, 100));
      const matching = notifications.filter((id) => id === taskId);
      expect(matching).toHaveLength(1);
    } finally {
      await listener.query("UNLISTEN db_task_status_changed");
      listener.release();
    }
  });

  it("P2-3: analytical SQL functions exclude Cancelled and preserve Closed", async () => {
    const pastDate = "2020-01-01T00:00:00.000Z";
    const tCancelled = await insertTask("Analytics Cancelled", cancelledStatusId, { endDate: pastDate });
    const tClosed = await insertTask("Analytics Closed", closedStatusId, { endDate: pastDate });
    await pool.query(
      `INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
       VALUES ($1, $2, $3, $4), ($5, $2, $3, $4)`,
      [tCancelled, projectMemberId, teamMemberId, userId, tClosed]
    );

    const overview = (await pool.query(`SELECT get_project_overview_data($1, FALSE) AS res`, [projectId])).rows[0].res;
    expect(overview.overdue_count).toBe(0);

    const byMember = (
      await pool.query(`SELECT get_tasks_by_project_member($1, $2, FALSE) AS res`, [projectId, teamMemberId])
    ).rows[0].res;
    const cancelledRow = byMember.find((r: any) => r.id === tCancelled);
    const closedRow = byMember.find((r: any) => r.id === tClosed);
    expect(cancelledRow?.is_overdue).toBe(false);
    expect(closedRow?.is_overdue).toBe(false);

    const projStats = (await pool.query(`SELECT get_reporting_projects_stats($1, FALSE) AS res`, [userId])).rows[0].res;
    expect(projStats.all_tasks_count).toBeGreaterThanOrEqual(1);
    expect(projStats.completed_tasks_count).toBeGreaterThanOrEqual(1);

    const memberStats = (
      await pool.query(`SELECT get_reporting_members_stats($1, FALSE, $2) AS res`, [teamMemberId, userId])
    ).rows[0].res;
    expect(memberStats.overdue_tasks).toBe(0);
    expect(memberStats.total_tasks_completed).toBeGreaterThanOrEqual(1);
  });
});
