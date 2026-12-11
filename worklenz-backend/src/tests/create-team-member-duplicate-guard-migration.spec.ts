import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";

interface MigrationBuilder {
  sql: (statement: string) => void;
}

interface Migration {
  up: (builder: MigrationBuilder) => void;
  down: (builder: MigrationBuilder) => void;
}

const migration = require(path.resolve(
  __dirname,
  "../../database/pg-migrations/1796988556955_restore-create-team-member-duplicate-guard.js"
)) as Migration;

describe("create_team_member duplicate guard migration SQL invariants", () => {
  it("restores duplicate guard, preserves BTRIM normalization, and uses DROP TABLE IF EXISTS in up()", () => {
    const sql = jest.fn();

    migration.up({ sql });

    expect(sql).toHaveBeenCalledTimes(1);
    const statement = sql.mock.calls[0][0] as string;
    expect(statement).toContain("CREATE OR REPLACE FUNCTION create_team_member");
    expect(statement).toContain("LOWER(BTRIM(TRIM('\"' FROM _email)::TEXT))");
    expect(statement).toMatch(
      /CONTINUE\s+WHEN\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+team_member_info_view\s+WHERE\s+team_id\s*=\s*_team_id\s+AND\s+LOWER\(TRIM\(email\)\)\s*=\s*_email\s*\)\s*;/
    );
    expect(statement.indexOf("CONTINUE WHEN EXISTS")).toBeLessThan(
      statement.indexOf("SELECT id FROM users")
    );
    expect(statement).toContain("DROP TABLE IF EXISTS temp_new_team_members;");
  });

  it("restores pre-guard definition in down()", () => {
    const sql = jest.fn();

    migration.down({ sql });

    expect(sql).toHaveBeenCalledTimes(1);
    const statement = sql.mock.calls[0][0] as string;
    expect(statement).toContain("CREATE OR REPLACE FUNCTION create_team_member");
    expect(statement).toContain("LOWER(BTRIM(TRIM('\"' FROM _email)::TEXT))");
    expect(statement).not.toContain("CONTINUE WHEN EXISTS");
    expect(statement).toContain("DROP TABLE temp_new_team_members;");
    expect(statement).not.toContain("DROP TABLE IF EXISTS temp_new_team_members;");
  });
});

const integration = process.env.TEST_SECURITY_DATABASE_URL ? describe : describe.skip;

integration("create_team_member duplicate guard PostgreSQL integration", () => {
  const schema = `ctm_guard_${randomUUID().replace(/-/g, "")}`;
  let admin: Pool;
  let pool: Pool;
  const teamId = randomUUID();
  const roleId = randomUUID();
  const userId = randomUUID();

  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.TEST_SECURITY_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: process.env.TEST_SECURITY_DATABASE_URL,
      options: `-c search_path=${schema},public`,
    });

    await pool.query(`
      CREATE FUNCTION is_null_or_empty(val TEXT) RETURNS BOOLEAN LANGUAGE SQL AS $$
        SELECT val IS NULL OR BTRIM(val) = '';
      $$;
      CREATE FUNCTION is_null_or_empty(val UUID) RETURNS BOOLEAN LANGUAGE SQL AS $$
        SELECT val IS NULL;
      $$;
      CREATE TABLE roles (id UUID PRIMARY KEY, team_id UUID, name TEXT, admin_role BOOLEAN, default_role BOOLEAN);
      CREATE TABLE users (id UUID PRIMARY KEY, email TEXT, name TEXT);
      CREATE TABLE team_members (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        job_title_id UUID,
        user_id UUID,
        team_id UUID,
        role_id UUID
      );
      CREATE TABLE email_invitations (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        team_id UUID,
        team_member_id UUID,
        email TEXT,
        name TEXT
      );
      CREATE VIEW team_member_info_view AS
      SELECT tm.id AS team_member_id, tm.team_id, COALESCE(u.email, ei.email) AS email
      FROM team_members tm
      LEFT JOIN users u ON u.id = tm.user_id
      LEFT JOIN email_invitations ei ON ei.team_member_id = tm.id;
    `);

    const statements: string[] = [];
    migration.up({ sql: (statement) => statements.push(statement) });
    for (const statement of statements) {
      await pool.query(statement);
    }

    await pool.query(
      "INSERT INTO roles (id, team_id, name, admin_role, default_role) VALUES ($1, $2, 'Member', FALSE, TRUE)",
      [roleId, teamId]
    );
    await pool.query(
      "INSERT INTO users (id, email, name) VALUES ($1, 'existing@example.com', 'Existing User')",
      [userId]
    );
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE email_invitations, team_members");
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  it("skips duplicate email on repeated create_team_member calls and handles empty result cleanly", async () => {
    const first = await pool.query("SELECT create_team_member($1::json) AS result", [
      JSON.stringify({ team_id: teamId, emails: ["  Existing@Example.com  "] }),
    ]);
    expect(first.rows[0].result).toHaveLength(1);
    expect(first.rows[0].result[0].email).toBe("existing@example.com");

    const second = await pool.query("SELECT create_team_member($1::json) AS result", [
      JSON.stringify({ team_id: teamId, emails: ["existing@example.com", "NEW+1@Example.com "] }),
    ]);
    expect(second.rows[0].result).toHaveLength(1);
    expect(second.rows[0].result[0].email).toBe("new+1@example.com");

    const third = await pool.query("SELECT create_team_member($1::json) AS result", [
      JSON.stringify({ team_id: teamId, emails: ["  EXISTING@example.com "] }),
    ]);
    expect(third.rows[0].result).toBeNull();

    const membersCount = await pool.query(
      "SELECT count(*)::int AS cnt FROM team_members WHERE team_id = $1",
      [teamId]
    );
    expect(membersCount.rows[0].cnt).toBe(2);
  });
});
