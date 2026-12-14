import { randomUUID } from 'crypto';
import { Pool } from 'pg';

const hasDatabase = Boolean(
  process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER
);
const integration = hasDatabase ? describe : describe.skip;

const EXPECTED_9_STATUSES = [
  { name: 'Backlog', color_code: '#64748b', sort_order: 0 },
  { name: 'To Do', color_code: '#3b82f6', sort_order: 1 },
  { name: 'In Progress', color_code: '#0ea5e9', sort_order: 2 },
  { name: 'In Review', color_code: '#8b5cf6', sort_order: 3 },
  { name: 'QA', color_code: '#f59e0b', sort_order: 4 },
  { name: 'Blocked', color_code: '#ef4444', sort_order: 5 },
  { name: 'Done', color_code: '#10b981', sort_order: 6 },
  { name: 'Closed', color_code: '#059669', sort_order: 7 },
  { name: 'Cancelled', color_code: '#6b7280', sort_order: 8 },
];

integration('team_default_task_statuses PostgreSQL integration', () => {
  let pool: Pool;
  let TeamDefaultStatusesController: typeof import('../controllers/team-default-statuses-controller').default;

  const createdTeamIds: string[] = [];
  const createdUserIds: string[] = [];

  const createRes = () => {
    const res: any = {
      statusCode: 200,
      payload: null,
      status: jest.fn((code: number) => {
        res.statusCode = code;
        return res;
      }),
      send: jest.fn((body: any) => {
        res.payload = body;
        return res;
      }),
    };
    return res;
  };

  beforeAll(async () => {
    pool = new Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    });

    const dbModule = require('../config/db').default;
    dbModule.query = (sql: string, params?: any[]) => pool.query(sql, params);
    dbModule.connect = () => pool.connect();

    TeamDefaultStatusesController =
      require('../controllers/team-default-statuses-controller').default;
  });

  afterAll(async () => {
    if (!pool) return;
    for (const teamId of createdTeamIds) {
      await pool.query('DELETE FROM tasks WHERE project_id IN (SELECT id FROM projects WHERE team_id = $1)', [teamId]).catch(() => {});
      await pool.query('DELETE FROM projects WHERE team_id = $1', [teamId]).catch(() => {});
      await pool.query('DELETE FROM clients WHERE team_id = $1', [teamId]).catch(() => {});
      await pool.query('DELETE FROM teams WHERE id = $1', [teamId]).catch(() => {});
    }
    for (const userId of createdUserIds) {
      await pool.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    }
    await pool.end();
  });

  async function createTestWorkspace() {
    const userId = randomUUID();
    const teamId = randomUUID();
    const email = `tds-test-${userId}@example.com`;
    const tzRes = await pool.query('SELECT id FROM timezones LIMIT 1');
    const timezoneId = tzRes.rows[0]?.id;
    if (!timezoneId) {
      throw new Error('No timezone row found in test database');
    }

    await pool.query(
      `INSERT INTO users (id, name, email, password, active_team, timezone_id)
       VALUES ($1, 'TDS Test User', $2, 'hash', NULL, $3)`,
      [userId, email, timezoneId]
    );
    createdUserIds.push(userId);

    await pool.query(
      `INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3)`,
      [teamId, `TDS Team ${teamId.slice(0, 8)}`, userId]
    );
    createdTeamIds.push(teamId);

    await pool.query(
      `UPDATE users SET active_team = $1 WHERE id = $2`,
      [teamId, userId]
    );

    const roleRes = await pool.query(
      `INSERT INTO roles (team_id, name, default_role) VALUES ($1, 'Member', TRUE) RETURNING id`,
      [teamId]
    );

    await pool.query(
      `INSERT INTO team_members (team_id, user_id, role_id) VALUES ($1, $2, $3)`,
      [teamId, userId, roleRes.rows[0].id]
    );

    return { userId, teamId };
  }

  it('verifies migration schema, unique index, and create_project client deleted_at guard', async () => {
    const idx = await pool.query(
      `SELECT indexname FROM pg_indexes
       WHERE tablename = 'team_default_task_statuses'
         AND indexname = 'team_default_task_statuses_team_name_uindex'`
    );
    expect(idx.rows).toHaveLength(1);

    const fn = await pool.query(
      `SELECT pg_get_functiondef('create_project(json)'::regprocedure) AS def`
    );
    const fnDef = fn.rows[0].def as string;
    expect(fnDef).toContain('team_default_task_statuses');
    expect(fnDef).toContain('deleted_at IS NULL');
  });

  it('handles general & software projects before customization, after customization, and after reset', async () => {
    const { userId, teamId } = await createTestWorkspace();
    const projectStatusRes = await pool.query('SELECT id FROM sys_project_statuses LIMIT 1');
    const projectStatusId = projectStatusRes.rows[0]?.id;
    if (!projectStatusId) {
      throw new Error('No sys_project_statuses row found in test database');
    }

    // 1. Before customization: GET is strictly read-only and returns 9 WorklenzCustom defaults
    const getBeforeRes = createRes();
    await TeamDefaultStatusesController.get({ user: { team_id: teamId } } as any, getBeforeRes);
    expect(getBeforeRes.statusCode).toBe(200);
    expect(getBeforeRes.payload.body).toHaveLength(9);
    expect(getBeforeRes.payload.body.every((r: any) => r.is_default === true)).toBe(true);
    expect(new Set(getBeforeRes.payload.body.map((r: any) => r.id)).size).toBe(9);
    expect(
      getBeforeRes.payload.body.map((r: any) => ({
        name: r.name,
        color_code: r.color_code,
        sort_order: r.sort_order,
      }))
    ).toEqual(EXPECTED_9_STATUSES);

    const dbCountBefore = await pool.query(
      'SELECT COUNT(*)::int AS count FROM team_default_task_statuses WHERE team_id = $1',
      [teamId]
    );
    expect(dbCountBefore.rows[0].count).toBe(0);

    // Logical error on first mutation (e.g. duplicate name on create) must ROLLBACK lazy seeding
    const catsForRollback = await pool.query(
      'SELECT id, is_todo FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1'
    );
    const dupCreateRes = createRes();
    await TeamDefaultStatusesController.create(
      {
        user: { team_id: teamId },
        body: { name: 'To Do', category_id: catsForRollback.rows[0].id },
      } as any,
      dupCreateRes
    );
    expect(dupCreateRes.payload.done).toBe(false);
    const dbCountAfterDup = await pool.query(
      'SELECT COUNT(*)::int AS count FROM team_default_task_statuses WHERE team_id = $1',
      [teamId]
    );
    expect(dbCountAfterDup.rows[0].count).toBe(0);

    // Soft-deleted client should NOT be reused by create_project
    const deletedClientId = randomUUID();
    await pool.query(
      `INSERT INTO clients (id, name, team_id, deleted_at)
       VALUES ($1, 'Acme Corp', $2, CURRENT_TIMESTAMP)`,
      [deletedClientId, teamId]
    );

    // General project before customization -> 7 WorklenzCustom defaults
    const genBeforeRes = await pool.query(`SELECT create_project($1::json) AS project`, [
      JSON.stringify({
        name: 'General Before',
        key: 'GENB',
        color_code: '#70a6f3',
        status_id: projectStatusId,
        user_id: userId,
        team_id: teamId,
        project_type: 'general',
        client_name: 'Acme Corp',
        project_created_log: '@user created project',
      }),
    ]);
    const genBeforeId = genBeforeRes.rows[0].project.id;
    const genBeforeClient = await pool.query('SELECT client_id FROM projects WHERE id = $1', [genBeforeId]);
    expect(genBeforeClient.rows[0].client_id).not.toBe(deletedClientId);

    const genBeforeStatuses = await pool.query(
      'SELECT name, color_code, sort_order FROM task_statuses WHERE project_id = $1 ORDER BY sort_order',
      [genBeforeId]
    );
    expect(genBeforeStatuses.rows).toEqual(EXPECTED_9_STATUSES);

    // Software project before customization -> 7 WorklenzCustom defaults
    const swBeforeRes = await pool.query(`SELECT create_project($1::json) AS project`, [
      JSON.stringify({
        name: 'Software Before',
        key: 'SWB',
        color_code: '#70a6f3',
        status_id: projectStatusId,
        user_id: userId,
        team_id: teamId,
        project_type: 'software',
        project_created_log: '@user created project',
      }),
    ]);
    const swBeforeStatuses = await pool.query(
      'SELECT name, color_code, sort_order FROM task_statuses WHERE project_id = $1 ORDER BY sort_order',
      [swBeforeRes.rows[0].project.id]
    );
    expect(swBeforeStatuses.rows).toEqual(EXPECTED_9_STATUSES);

    // 2. Customize via controller: create a 4th status (triggers lazy seed)
    const cats = await pool.query(
      'SELECT id, name, color_code, color_code_dark, is_todo, is_doing, is_done FROM sys_task_status_categories'
    );
    const todoCat = cats.rows.find(c => c.is_todo);
    const doingCat = cats.rows.find(c => c.is_doing);

    const createRes1 = createRes();
    await TeamDefaultStatusesController.create(
      {
        user: { team_id: teamId },
        body: { name: 'QA Review', category_id: doingCat.id, color_code: '#3b82f680' },
      } as any,
      createRes1
    );
    expect(createRes1.payload.done).toBe(true);
    const qaStatusId = createRes1.payload.body.id;

    // MVCC check: updateColor must return the NEW color_code and color_code_dark
    const colorRes = createRes();
    await TeamDefaultStatusesController.updateColor(
      {
        user: { team_id: teamId },
        params: { id: qaStatusId },
        body: { color_code: '#ef4444' },
      } as any,
      colorRes
    );
    expect(colorRes.payload.done).toBe(true);
    expect(colorRes.payload.body.color_code).toBe('#ef4444');
    expect(colorRes.payload.body.color_code_dark).toBe('#ef4444');

    // Clear custom color -> should return category default color (not #ef4444!)
    const clearColorRes = createRes();
    await TeamDefaultStatusesController.updateColor(
      {
        user: { team_id: teamId },
        params: { id: qaStatusId },
        body: { color_code: null },
      } as any,
      clearColorRes
    );
    expect(clearColorRes.payload.body.color_code).toBe(doingCat.color_code);

    // MVCC check: updateCategory must return the NEW category_id and NEW category color
    const catRes = createRes();
    await TeamDefaultStatusesController.updateCategory(
      {
        user: { team_id: teamId },
        params: { id: qaStatusId },
        body: { category_id: todoCat.id },
      } as any,
      catRes
    );
    expect(catRes.payload.done).toBe(true);
    expect(catRes.payload.body.category_id).toBe(todoCat.id);
    expect(catRes.payload.body.color_code).toBe(todoCat.color_code);

    // Both general & software projects after customization copy custom statuses
    const genCustomRes = await pool.query(`SELECT create_project($1::json) AS project`, [
      JSON.stringify({
        name: 'General Custom',
        key: 'GENC',
        color_code: '#70a6f3',
        status_id: projectStatusId,
        user_id: userId,
        team_id: teamId,
        project_type: 'general',
        project_created_log: '@user created project',
      }),
    ]);
    const swCustomRes = await pool.query(`SELECT create_project($1::json) AS project`, [
      JSON.stringify({
        name: 'Software Custom',
        key: 'SWC',
        color_code: '#70a6f3',
        status_id: projectStatusId,
        user_id: userId,
        team_id: teamId,
        project_type: 'software',
        project_created_log: '@user created project',
      }),
    ]);
    const genCustomStatuses = await pool.query(
      'SELECT name FROM task_statuses WHERE project_id = $1 ORDER BY sort_order',
      [genCustomRes.rows[0].project.id]
    );
    const swCustomStatuses = await pool.query(
      'SELECT name FROM task_statuses WHERE project_id = $1 ORDER BY sort_order',
      [swCustomRes.rows[0].project.id]
    );
    expect(genCustomStatuses.rows.map(r => r.name)).toContain('QA Review');
    expect(swCustomStatuses.rows.map(r => r.name)).toContain('QA Review');

    // 3. Reset deletes team_default_task_statuses and restores system fallback for both project types
    const resetRes = createRes();
    await TeamDefaultStatusesController.reset({ user: { team_id: teamId } } as any, resetRes);
    expect(resetRes.payload.done).toBe(true);

    const dbCountAfterReset = await pool.query(
      'SELECT COUNT(*)::int AS count FROM team_default_task_statuses WHERE team_id = $1',
      [teamId]
    );
    expect(dbCountAfterReset.rows[0].count).toBe(0);

    const swAfterResetRes = await pool.query(`SELECT create_project($1::json) AS project`, [
      JSON.stringify({
        name: 'Software After Reset',
        key: 'SWAR',
        color_code: '#70a6f3',
        status_id: projectStatusId,
        user_id: userId,
        team_id: teamId,
        project_type: 'software',
        project_created_log: '@user created project',
      }),
    ]);
    const swAfterResetStatuses = await pool.query(
      'SELECT name, color_code, sort_order FROM task_statuses WHERE project_id = $1 ORDER BY sort_order',
      [swAfterResetRes.rows[0].project.id]
    );
    expect(swAfterResetStatuses.rows).toEqual(EXPECTED_9_STATUSES);

    // 4. Onboarding complete_account_setup creates 7 WorklenzCustom default statuses
    const onboarding = await createTestWorkspace();
    await pool.query(
      `INSERT INTO organizations (user_id, organization_name) VALUES ($1, 'Onboarding Org')`,
      [onboarding.userId]
    );
    const setupRes = await pool.query(`SELECT complete_account_setup($1::uuid, $2::uuid, $3::json) AS result`, [
      onboarding.userId,
      onboarding.teamId,
      JSON.stringify({
        team_name: 'Onboarding Team',
        project_name: 'Onboarding Project',
        key: 'ONB',
        tasks: ['First Task'],
      }),
    ]);
    const onboardingProjectId = setupRes.rows[0].result.id;
    const onboardingStatuses = await pool.query(
      'SELECT name, color_code, sort_order FROM task_statuses WHERE project_id = $1 ORDER BY sort_order',
      [onboardingProjectId]
    );
    expect(onboardingStatuses.rows).toEqual(EXPECTED_9_STATUSES);
  });
});
