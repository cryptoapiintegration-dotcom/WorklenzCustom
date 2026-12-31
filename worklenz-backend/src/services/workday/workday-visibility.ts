import db from "../../config/db";
import { IPassportSession } from "../../interfaces/passport-session";
import { hasOrganizationPermission, ORGANIZATION_PERMISSIONS } from "../../shared/organization-permissions";
import {
  getEffectiveTeamRole,
  getManagedMembers,
  hasTeamAdminPrivileges,
  TEAM_ROLE_NAMES,
} from "../../shared/team-permissions";

/** `null` means every employee of the workspace; otherwise the only user ids the viewer may see. */
export type WorkdayScope = string[] | null;

/**
 * Whose workday records the signed-in user may read. Guests are rejected before this is called.
 * Note that `admin_role` is not consulted: Team Leads carry it too.
 */
export async function getWorkdayScope(user: IPassportSession): Promise<WorkdayScope> {
  if (hasTeamAdminPrivileges(user)) return null;
  if (await hasOrganizationPermission(user, ORGANIZATION_PERMISSIONS.VIEW_REPORTS)) return null;

  const self = user.id as string;
  if (getEffectiveTeamRole(user) !== TEAM_ROLE_NAMES.TEAM_LEAD || !user.team_member_id) return [self];

  const managedMemberIds = await getManagedMembers(user.team_member_id);
  if (!managedMemberIds.length) return [self];

  const result = await db.query(
    `SELECT user_id
     FROM team_members
     WHERE team_id = $1 AND id = ANY($2::UUID[]) AND user_id IS NOT NULL`,
    [user.team_id, managedMemberIds]
  );

  return [...new Set([self, ...result.rows.map((row: { user_id: string }) => row.user_id)])];
}
