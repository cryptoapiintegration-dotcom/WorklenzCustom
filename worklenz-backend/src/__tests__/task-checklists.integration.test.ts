import { randomUUID } from "crypto";
import { Pool } from "pg";

interface Migration {
  up(pgm: { sql(statement: string): void }): Promise<void> | void;
  down(pgm: { sql(statement: string): void }): Promise<void> | void;
}

const migration: Migration = require("../../database/pg-migrations/1797300000000_create_task_checklists");
const integration = process.env.TEST_TASK_GUARD_DATABASE_URL ? describe : describe.skip;

integration("task checklists migration & aggregation integration", () => {
  const schema = `checklists_test_${randomUUID().replace(/-/g, "")}`;
  const teamId = randomUUID();
  const projectId = randomUUID();
  const taskId = randomUUID();
  const userId = randomUUID();
  let admin: Pool;
  let pool: Pool;

  const apply = async (direction: "up" | "down") => {
    const statements: string[] = [];
    await migration[direction]({
      sql: (statement: string) => {
        statements.push(statement);
      },
    });
    for (const statement of statements) {
      await pool.query(statement);
    }
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.TEST_TASK_GUARD_DATABASE_URL });
    await admin.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: process.env.TEST_TASK_GUARD_DATABASE_URL,
      options: `-c search_path=${schema},public -c timezone=UTC`,
    });

    await pool.query(`
      CREATE TABLE users (id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), name TEXT);
      CREATE TABLE teams (id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), name TEXT);
      CREATE TABLE projects (id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), team_id UUID NOT NULL REFERENCES teams(id));
      CREATE TABLE tasks (id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), project_id UUID NOT NULL REFERENCES projects(id));
    `);

    await pool.query(`INSERT INTO users (id, name) VALUES ($1, 'Test User')`, [userId]);
    await pool.query(`INSERT INTO teams (id, name) VALUES ($1, 'Test Team')`, [teamId]);
    await pool.query(`INSERT INTO projects (id, team_id) VALUES ($1, $2)`, [projectId, teamId]);
    await pool.query(`INSERT INTO tasks (id, project_id) VALUES ($1, $2)`, [taskId, projectId]);

    await apply("up");
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it("creates tables, enforces self-parent check, cascades deletes, and rolls back cleanly", async () => {
    const clRes = await pool.query(
      `INSERT INTO task_checklists (task_id, name, sort_order, created_by)
       VALUES ($1, 'Release checklist', 0, $2)
       RETURNING id`,
      [taskId, userId]
    );
    const checklistId = clRes.rows[0].id;

    const parentRes = await pool.query(
      `INSERT INTO task_checklist_items (checklist_id, task_id, title, resolved, assignee_id, sort_order, created_by)
       VALUES ($1, $2, 'Run migrations', TRUE, $3, 0, $3)
       RETURNING id`,
      [checklistId, taskId, userId]
    );
    const parentItemId = parentRes.rows[0].id;

    await pool.query(
      `INSERT INTO task_checklist_items (checklist_id, task_id, parent_item_id, title, resolved, sort_order, created_by)
       VALUES ($1, $2, $3, 'Verify down()', FALSE, 0, $4)`,
      [checklistId, taskId, parentItemId, userId]
    );

    await expect(
      pool.query(
        `UPDATE task_checklist_items SET parent_item_id = id WHERE id = $1`,
        [parentItemId]
      )
    ).rejects.toThrow();

    const aggRes = await pool.query(
      `SELECT COUNT(*)::INT AS checklist_items_count,
              COUNT(*) FILTER (WHERE resolved)::INT AS checklist_resolved_count
       FROM task_checklist_items
       WHERE task_id = $1`,
      [taskId]
    );
    expect(aggRes.rows[0]).toEqual({
      checklist_items_count: 2,
      checklist_resolved_count: 1,
    });

    await pool.query(`DELETE FROM task_checklists WHERE id = $1`, [checklistId]);
    const afterDelete = await pool.query(
      `SELECT COUNT(*)::INT AS cnt FROM task_checklist_items WHERE task_id = $1`,
      [taskId]
    );
    expect(afterDelete.rows[0].cnt).toBe(0);

    await apply("down");
    const tablesRes = await pool.query(
      `SELECT to_regclass('task_checklists') AS cl, to_regclass('task_checklist_items') AS cli`
    );
    expect(tablesRes.rows[0]).toEqual({ cl: null, cli: null });
  });
});
