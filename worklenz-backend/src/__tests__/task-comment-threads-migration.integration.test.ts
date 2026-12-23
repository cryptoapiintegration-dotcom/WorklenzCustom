import { randomUUID } from "crypto";
import { Pool } from "pg";

interface Migration {
  up(pgm: { sql(statement: string): void }): void;
  down(pgm: { sql(statement: string): void }): void;
}

const migration: Migration = require("../../database/pg-migrations/1798000000000_add_task_comment_threads");
const integration = process.env.TEST_SECURITY_DATABASE_URL ? describe : describe.skip;

const NEW_COLUMNS = ["parent_comment_id", "assignee_id", "resolved_at", "resolved_by"];
const NEW_INDEXES = ["idx_task_comments_parent_comment", "idx_task_comments_assignee", "idx_task_comments_open_roots"];

// Runs against a disposable database; everything lives in a throwaway schema.
integration("task comment threads migration (up/down roundtrip)", () => {
  const schema = `comment_threads_${randomUUID().replace(/-/g, "")}`;
  let admin: Pool;
  let pool: Pool;
  const taskId = randomUUID();
  const memberId = randomUUID();
  let userId: string;
  let otherUserId: string;
  let legacyCommentId: string;

  const apply = async (direction: "up" | "down") => {
    const statements: string[] = [];
    migration[direction]({ sql: statement => { statements.push(statement); } });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const sql of statements) await client.query(sql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };

  const columns = async (): Promise<string[]> => (await pool.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = 'task_comments' ORDER BY column_name`,
    [schema],
  )).rows.map(row => row.column_name);

  const indexes = async (): Promise<string[]> => (await pool.query(
    `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'task_comments' ORDER BY indexname`,
    [schema],
  )).rows.map(row => row.indexname);

  const constraints = async (): Promise<string[]> => (await pool.query(
    `SELECT conname FROM pg_constraint WHERE conrelid = 'task_comments'::regclass ORDER BY conname`,
  )).rows.map(row => row.conname);

  const insertComment = async (extra: Record<string, unknown> = {}): Promise<string> => {
    const id = (extra.id as string | undefined) ?? randomUUID();
    const rest = Object.entries(extra).filter(([key]) => key !== "id");
    const cols = ["id", "user_id", "team_member_id", "task_id", ...rest.map(([key]) => key)];
    const values = [id, userId, memberId, taskId, ...rest.map(([, value]) => value)];
    await pool.query(
      `INSERT INTO task_comments (${cols.join(", ")}) VALUES (${cols.map((_, index) => `$${index + 1}`).join(", ")})`,
      values,
    );
    return id;
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.TEST_SECURITY_DATABASE_URL });
    await admin.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: process.env.TEST_SECURITY_DATABASE_URL,
      options: `-c search_path=${schema},public`,
      max: 4,
    });
    // Minimal copy of the pre-migration shape (database/sql/1_tables.sql + soft-delete migrations).
    await pool.query(`
      CREATE TABLE users (id UUID PRIMARY KEY DEFAULT uuid_generate_v4());
      CREATE TABLE task_comments (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id        UUID NOT NULL,
        team_member_id UUID NOT NULL,
        task_id        UUID NOT NULL,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ses_message_id TEXT,
        is_deleted     BOOLEAN NOT NULL DEFAULT FALSE
      );
    `);
    userId = (await pool.query("INSERT INTO users DEFAULT VALUES RETURNING id")).rows[0].id;
    otherUserId = (await pool.query("INSERT INTO users DEFAULT VALUES RETURNING id")).rows[0].id;
    legacyCommentId = await insertComment();
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it("up adds only the four nullable columns, three indexes and the self-parent check", async () => {
    const columnsBefore = await columns();
    const indexesBefore = await indexes();
    const constraintsBefore = await constraints();

    await apply("up");

    expect(await columns()).toEqual([...columnsBefore, ...NEW_COLUMNS].sort());
    expect(await indexes()).toEqual([...indexesBefore, ...NEW_INDEXES].sort());
    expect(await constraints()).toContain("task_comments_no_self_parent");
    expect((await constraints()).length).toBeGreaterThan(constraintsBefore.length);

    const nullable = await pool.query(
      `SELECT column_name, is_nullable, data_type FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'task_comments' AND column_name = ANY($2) ORDER BY column_name`,
      [schema, NEW_COLUMNS],
    );
    expect(nullable.rows).toEqual([
      { column_name: "assignee_id", is_nullable: "YES", data_type: "uuid" },
      { column_name: "parent_comment_id", is_nullable: "YES", data_type: "uuid" },
      { column_name: "resolved_at", is_nullable: "YES", data_type: "timestamp with time zone" },
      { column_name: "resolved_by", is_nullable: "YES", data_type: "uuid" },
    ]);

    const openRoots = await pool.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = 'idx_task_comments_open_roots'`,
      [schema],
    );
    expect(openRoots.rows[0].indexdef).toContain("resolved_at IS NULL");
    expect(openRoots.rows[0].indexdef).toContain("parent_comment_id IS NULL");
  });

  it("comments created before the migration read the new fields as NULL", async () => {
    const { rows } = await pool.query(
      `SELECT parent_comment_id, assignee_id, resolved_at, resolved_by FROM task_comments WHERE id = $1`,
      [legacyCommentId],
    );
    expect(rows).toEqual([{ parent_comment_id: null, assignee_id: null, resolved_at: null, resolved_by: null }]);
  });

  it("is idempotent: a second up is a no-op", async () => {
    const before = { columns: await columns(), indexes: await indexes(), constraints: await constraints() };
    await apply("up");
    expect({ columns: await columns(), indexes: await indexes(), constraints: await constraints() }).toEqual(before);
  });

  it("enforces the contract: self-parent rejected, parent cascade, user delete sets NULL", async () => {
    const selfId = randomUUID();
    await expect(insertComment({ id: selfId, parent_comment_id: selfId })).rejects.toThrow(/task_comments_no_self_parent|violates/);

    const rootId = await insertComment();
    const replyId = await insertComment({ parent_comment_id: rootId });
    const assignedId = await insertComment({
      assignee_id: otherUserId, resolved_by: otherUserId, resolved_at: new Date().toISOString(),
    });

    await expect(insertComment({ parent_comment_id: randomUUID() })).rejects.toThrow(/foreign key/);
    await expect(insertComment({ assignee_id: randomUUID() })).rejects.toThrow(/foreign key/);

    await pool.query("DELETE FROM users WHERE id = $1", [otherUserId]);
    const afterUserDelete = await pool.query(
      "SELECT assignee_id, resolved_by, resolved_at IS NOT NULL AS still_resolved FROM task_comments WHERE id = $1",
      [assignedId],
    );
    expect(afterUserDelete.rows[0]).toEqual({ assignee_id: null, resolved_by: null, still_resolved: true });

    await pool.query("DELETE FROM task_comments WHERE id = $1", [rootId]);
    const remaining = await pool.query("SELECT 1 FROM task_comments WHERE id = $1", [replyId]);
    expect(remaining.rowCount).toBe(0);
  });

  it("down removes exactly what up added and leaves existing comments intact", async () => {
    await apply("down");

    const cols = await columns();
    for (const column of NEW_COLUMNS) expect(cols).not.toContain(column);
    expect(cols).toEqual(expect.arrayContaining(["id", "user_id", "team_member_id", "task_id", "created_at", "updated_at", "ses_message_id", "is_deleted"]));
    const idx = await indexes();
    for (const index of NEW_INDEXES) expect(idx).not.toContain(index);
    expect(idx).toContain("task_comments_pkey");
    expect(await constraints()).not.toContain("task_comments_no_self_parent");

    const legacy = await pool.query("SELECT id FROM task_comments WHERE id = $1", [legacyCommentId]);
    expect(legacy.rowCount).toBe(1);
  });

  it("down is repeatable and up can be re-applied after down", async () => {
    await apply("down");
    await apply("up");
    expect(await columns()).toEqual(expect.arrayContaining(NEW_COLUMNS));
    expect(await indexes()).toEqual(expect.arrayContaining(NEW_INDEXES));
    expect(await constraints()).toContain("task_comments_no_self_parent");
  });
});
