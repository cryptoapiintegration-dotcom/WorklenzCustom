import { randomUUID } from "crypto";
import { Pool } from "pg";

interface Migration {
  up(pgm: { sql(statement: string): void }): Promise<void>;
  down(pgm: { sql(statement: string): void }): Promise<void>;
}
const migration: Migration = require("../../database/pg-migrations/1798700000000_make_task_priority_nullable");
const integration = process.env.TEST_TASK_GUARD_DATABASE_URL ? describe : describe.skip;

const TABLES = ["tasks", "cpt_tasks", "pt_tasks", "task_recurring_templates"];

// This must point to a disposable database. Application DB_* credentials are never used.
integration("nullable task priority migration (database)", () => {
  const schema = `nullable_priority_${randomUUID().replace(/-/g, "")}`;
  const priority = { low: randomUUID(), medium: randomUUID(), high: randomUUID() };
  let pool: Pool;
  let admin: Pool;

  const apply = async (direction: "up" | "down") => {
    const statements: string[] = [];
    await migration[direction]({ sql: statement => { statements.push(statement); } });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Functions are schema-qualified in the migration; keep them inside the test schema.
      for (const sql of statements) await client.query(sql.replace(/\bpublic\./g, ""));
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };

  const priorities = async (table: string) =>
    (await pool.query(`SELECT name, priority_id FROM ${table} ORDER BY name`)).rows;

  const existing = [
    { name: "a", priority_id: priority.low },
    { name: "b", priority_id: priority.medium },
    { name: "c", priority_id: priority.high },
  ];

  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.TEST_TASK_GUARD_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: process.env.TEST_TASK_GUARD_DATABASE_URL,
      options: `-c search_path=${schema},public`,
    });
    await pool.query("CREATE TABLE task_priorities(id UUID PRIMARY KEY, value INT NOT NULL)");
    await pool.query(
      "INSERT INTO task_priorities VALUES ($1, 0), ($2, 1), ($3, 2)",
      [priority.low, priority.medium, priority.high],
    );
    for (const table of TABLES) {
      await pool.query(`CREATE TABLE ${table}(name TEXT, priority_id UUID NOT NULL REFERENCES task_priorities)`);
      await pool.query(
        `INSERT INTO ${table} VALUES ('a', $1), ('b', $2), ('c', $3)`,
        [priority.low, priority.medium, priority.high],
      );
    }
    await apply("up");
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it.each(TABLES)("%s keeps existing priorities and accepts a row without one", async table => {
    expect(await priorities(table)).toEqual(existing);
    await pool.query(`INSERT INTO ${table} VALUES ('d', NULL)`);
    expect(await priorities(table)).toEqual([...existing, { name: "d", priority_id: null }]);
  });

  it("is harmless to run a second time", async () => {
    await apply("up");
    for (const table of TABLES) {
      expect(await priorities(table)).toEqual([...existing, { name: "d", priority_id: null }]);
    }
  });

  it("rolls back to a required priority, giving unset rows Medium", async () => {
    await apply("down");
    for (const table of TABLES) {
      expect(await priorities(table)).toEqual([...existing, { name: "d", priority_id: priority.medium }]);
      await expect(pool.query(`INSERT INTO ${table} VALUES ('e', NULL)`)).rejects.toThrow("not-null");
    }
  });
});
