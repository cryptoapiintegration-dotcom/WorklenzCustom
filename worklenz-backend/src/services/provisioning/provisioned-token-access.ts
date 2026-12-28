import db from "../../config/db";

export const PROVISIONING_SERVICE_TOKEN_ACCESS_ENV = "WORKLENZ_PROVISIONING_SERVICE_TOKEN_ACCESS";

/**
 * Whether the operator lets service tokens of this workspace work without the hosted MCP plan:
 * the setting is on and the workspace was created by the provisioning API.
 */
export const hasProvisionedTokenAccess = async (teamId: string): Promise<boolean> => {
  if (process.env[PROVISIONING_SERVICE_TOKEN_ACCESS_ENV] !== "true") return false;
  const result = await db.query("SELECT 1 FROM provisioning_workspaces WHERE team_id = $1 LIMIT 1", [teamId]);
  return result.rows.length > 0;
};
