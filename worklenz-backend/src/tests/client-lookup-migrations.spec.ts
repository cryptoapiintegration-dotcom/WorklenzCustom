import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { Pool, PoolClient } from "pg";
import { createProjectFixture, createWorkspaceFixture, FixtureQuery, WorkspaceFixture } from "./utils/db-fixtures";

dotenv.config();

/**
 * A project must never be attached to a deleted client. A migration that redefines create_project or
 * update_project from an older copy would silently undo that, so the latest definition of each function
 * has to keep the `deleted_at IS NULL` filter.
 */

const MIGRATIONS_DIR = path.resolve(__dirname, "../../database/pg-migrations");
const CLIENT_LOOKUP = /SELECT\s+id\s+FROM\s+clients\s+WHERE\s+LOWER\(name\)\s*=\s*LOWER\(_client_name\)[^;]*;/gi;

const migrationFiles = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter(file => file.endsWith(".js"))
  .sort();

/** The SQL that applying the migration runs; `down` keeps older copies of the functions and is ignored. */
const upSql = (file: string): string => {
  const statements: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require(path.join(MIGRATIONS_DIR, file)).up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
};

const latestDefinition = (functionName: string): { file: string; body: string } => {
  const signature = `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+${functionName}\\s*\\(\\s*_body\\s+json\\s*\\)`;
  for (const file of [...migrationFiles].reverse()) {
    // Only files that define the function are executed: others may need more of `pgm` than `sql`.
    if (!new RegExp(signature, "i").test(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"))) continue;
    const definitions = [...upSql(file).matchAll(new RegExp(`${signature}[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`, "gi"))];
    if (definitions.length) return { file, body: definitions[definitions.length - 1][1] };
  }
  throw new Error(`No migration defines ${functionName}`);
};

describe("client lookups in create_project / update_project", () => {
  it.each(["create_project", "update_project"])("the latest definition of %s skips deleted clients", functionName => {
    const { file, body } = latestDefinition(functionName);
    const lookups = body.match(CLIENT_LOOKUP) ?? [];

    expect({ file, lookups: lookups.length }).toEqual({ file, lookups: 1 });
    expect({ file, lookup: lookups[0] }).toEqual({ file, lookup: expect.stringMatching(/deleted_at\s+IS\s+NULL/i) });
  });
});

const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER);
const integration = hasDatabase ? describe : describe.skip;

integration("update_project against PostgreSQL", () => {
  let pool: Pool;
  let client: PoolClient;
  const query: FixtureQuery = (text, params) => client.query(text, params);

  beforeAll(async () => {
    pool = new Pool({
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
    });
    client = await pool.connect();
    await client.query("BEGIN");
  });

  afterAll(async () => {
    await client?.query("ROLLBACK");
    client?.release();
    await pool?.end();
  });

  const addDeletedClient = async (name: string, teamId: string): Promise<string> =>
    (await query("INSERT INTO clients (name, team_id, deleted_at) VALUES ($1, $2, NOW()) RETURNING id", [name, teamId]))
      .rows[0].id;

  const saveProject = async (workspace: WorkspaceFixture, projectId: string, clientName: string) => {
    const project = (await query("SELECT name, key, color_code, status_id FROM projects WHERE id = $1", [projectId]))
      .rows[0];
    await query("SELECT update_project($1)", [
      JSON.stringify({
        ...project,
        id: projectId,
        team_id: workspace.teamId,
        user_id: workspace.userId,
        client_name: clientName,
      }),
    ]);
  };

  const attachedClient = async (projectId: string) =>
    (
      await query(
        "SELECT c.id, c.name, c.deleted_at FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = $1",
        [projectId]
      )
    ).rows[0];

  it("keeps the project's own soft-deleted client when the name is unchanged", async () => {
    const workspace = await createWorkspaceFixture(query, "Client lookup");
    const { projectId, clientId } = await createProjectFixture(query, workspace, { clientName: "Own client" });
    await query("UPDATE clients SET deleted_at = NOW() WHERE id = $1", [clientId]);

    await saveProject(workspace, projectId, "own client");

    expect((await attachedClient(projectId)).id).toBe(clientId);
    const clients = await query("SELECT id FROM clients WHERE team_id = $1", [workspace.teamId]);
    expect(clients.rows).toEqual([{ id: clientId }]);
  });

  it.each([
    { current: "no client", clientName: undefined },
    { current: "a soft-deleted client", clientName: "Previous client" },
  ])(
    "does not attach a soft-deleted client when the name changes from $current",
    async ({ clientName }) => {
      const workspace = await createWorkspaceFixture(query, "Client lookup");
      const { projectId, clientId } = await createProjectFixture(query, workspace, { clientName });
      await query("UPDATE clients SET deleted_at = NOW() WHERE id = $1", [clientId]);
      const deletedId = await addDeletedClient("Removed client", workspace.teamId);

      await saveProject(workspace, projectId, "Removed client");

      const attached = await attachedClient(projectId);
      expect(attached).toEqual({ id: expect.any(String), name: "Removed client", deleted_at: null });
      expect(attached.id).not.toBe(deletedId);
    }
  );
});
