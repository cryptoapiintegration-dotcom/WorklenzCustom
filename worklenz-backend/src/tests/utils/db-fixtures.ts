/**
 * Rows a database-backed suite creates for itself, so it never depends on what other suites left behind.
 * Everything goes through the live SQL functions. Pass a query bound to a transaction that the suite
 * rolls back.
 */
import { randomUUID } from "crypto";

export type FixtureQuery = (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;

export interface WorkspaceFixture {
  organizationId: string;
  teamId: string;
  userId: string;
}

/** A user who owns a new organization with one team. */
export const createWorkspaceFixture = async (query: FixtureQuery, label: string): Promise<WorkspaceFixture> => {
  const name = `${label} ${randomUUID().slice(0, 8)}`;
  const registered = await query("SELECT register_user($1) AS user", [
    JSON.stringify({ name, team_name: name, email: `${randomUUID()}@fixture.test`, timezone: "UTC" }),
  ]);
  const { id: userId, team_id: teamId } = registered.rows[0].user;
  const team = await query("SELECT organization_id FROM teams WHERE id = $1", [teamId]);
  return { organizationId: team.rows[0].organization_id, teamId, userId };
};

/** A project of the workspace with default statuses; `clientName` also creates its client. */
export const createProjectFixture = async (
  query: FixtureQuery,
  workspace: WorkspaceFixture,
  options: { clientName?: string } = {}
): Promise<{ projectId: string; clientId: string | null }> => {
  const suffix = randomUUID().slice(0, 8);
  const status = await query("SELECT id FROM sys_project_statuses WHERE is_default IS TRUE LIMIT 1");
  const created = await query("SELECT create_project($1) AS project", [
    JSON.stringify({
      name: `Fixture project ${suffix}`,
      key: suffix.slice(0, 5).toUpperCase(),
      color_code: "#70a6f3",
      status_id: status.rows[0].id,
      client_name: options.clientName,
      team_id: workspace.teamId,
      user_id: workspace.userId,
      project_created_log: "Project created by @user",
    }),
  ]);
  const projectId: string = created.rows[0].project.id;
  const project = await query("SELECT client_id FROM projects WHERE id = $1", [projectId]);
  return { projectId, clientId: project.rows[0].client_id };
};

/** A task with one entry in its Activity Log. */
export const createTaskWithActivityFixture = async (
  query: FixtureQuery,
  workspace: WorkspaceFixture,
  projectId: string
): Promise<string> => {
  const created = await query("SELECT create_quick_task($1) AS task", [
    JSON.stringify({ name: "Fixture task", project_id: projectId, reporter_id: workspace.userId }),
  ]);
  const taskId: string = created.rows[0].task.id;
  await query(
    `INSERT INTO task_activity_logs (task_id, team_id, attribute_type, user_id, log_type, project_id)
     VALUES ($1, $2, 'name', $3, 'create', $4)`,
    [taskId, workspace.teamId, workspace.userId, projectId]
  );
  return taskId;
};
