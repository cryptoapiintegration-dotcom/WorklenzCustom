import createHttpError from "http-errors";
import { PoolClient } from "pg";
import db from "../../config/db";
import { DUPLICATE_KEY_VALUE } from "../../shared/constants";
import {
  IProvisioningUserRequest,
  ProvisioningRole,
  WorkspaceSelector,
  hashProvisioningUserRequest,
} from "./provisioning-user-request";

export interface IProvisionedUser {
  workspace: { organization_id: string | null; team_id: string };
  user: { id: string; email: string; name: string; avatar_url: string | null; is_bot: boolean };
  team_member: { id: string; role: string; active: boolean; is_guest: boolean };
  /** Projects of this team the member belongs to. */
  project_ids: string[];
  /** True when this call created the team membership; false on a replay or for a member that already existed. */
  created: boolean;
}

interface IQueryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

interface IIdempotencyRow {
  request_hash: string;
  user_id: string | null;
  team_member_id: string | null;
  is_bot: boolean;
}

interface ITeam {
  id: string;
  organization_id: string | null;
}

const ROLE_NAMES: Record<ProvisioningRole, string> = { owner: "Owner", admin: "Admin", member: "Member" };

const gone = () => createHttpError(410, "The user created for this idempotency_key no longer exists");

const resolveTeam = async (selector: WorkspaceSelector): Promise<ITeam> => {
  const result =
    "teamId" in selector
      ? await db.query("SELECT id, organization_id FROM teams WHERE id = $1", [selector.teamId])
      : await db.query(
        `SELECT t.id, t.organization_id
         FROM provisioning_workspaces pw
         JOIN teams t ON t.id = pw.team_id
         WHERE pw.idempotency_key = $1`,
        [selector.workspaceKey],
      );
  const team = result.rows[0] as ITeam | undefined;
  if (!team) throw createHttpError(404, "Workspace not found");
  return team;
};

const findIdempotencyRow = async (
  queryable: IQueryable,
  teamId: string,
  key: string,
): Promise<IIdempotencyRow | undefined> => {
  const result = await queryable.query(
    `SELECT request_hash, user_id, team_member_id, is_bot
     FROM provisioning_users
     WHERE team_id = $1 AND idempotency_key = $2`,
    [teamId, key],
  );
  return result.rows[0] as IIdempotencyRow | undefined;
};

/** Every query is scoped by team_id: a team_member id from another workspace never resolves here. */
const loadResult = async (
  queryable: IQueryable,
  team: ITeam,
  teamMemberId: string,
  isBot: boolean,
  created: boolean,
): Promise<IProvisionedUser | undefined> => {
  const member = await queryable.query(
    `SELECT u.id AS user_id, u.email, u.name, u.avatar_url,
            tm.id AS team_member_id, tm.active, tm.is_guest,
            CASE WHEN r.owner IS TRUE THEN 'owner'
                 WHEN r.name = 'Admin' THEN 'admin'
                 WHEN r.name = 'Member' THEN 'member'
                 ELSE LOWER(r.name) END AS role
     FROM team_members tm
     JOIN users u ON u.id = tm.user_id
     JOIN roles r ON r.id = tm.role_id
     WHERE tm.id = $1 AND tm.team_id = $2`,
    [teamMemberId, team.id],
  );
  const row = member.rows[0];
  if (!row) return undefined;

  const projects = await queryable.query(
    `SELECT pm.project_id
     FROM project_members pm
     JOIN projects p ON p.id = pm.project_id
     WHERE pm.team_member_id = $1 AND p.team_id = $2
     ORDER BY pm.project_id`,
    [teamMemberId, team.id],
  );

  return {
    workspace: { organization_id: team.organization_id, team_id: team.id },
    user: { id: row.user_id, email: row.email, name: row.name, avatar_url: row.avatar_url, is_bot: isBot },
    team_member: { id: row.team_member_id, role: row.role, active: row.active === true, is_guest: row.is_guest === true },
    project_ids: projects.rows.map((project) => project.project_id as string),
    created,
  };
};

const replay = async (team: ITeam, row: IIdempotencyRow, requestHash: string): Promise<IProvisionedUser> => {
  if (row.request_hash !== requestHash) {
    throw createHttpError(409, "idempotency_key was already used with a different request payload");
  }
  if (!row.user_id || !row.team_member_id) throw gone();
  const result = await loadResult(db, team, row.team_member_id, row.is_bot, false);
  if (!result) throw gone();
  return result;
};

const isEmailTakenError = (error: unknown): boolean => {
  const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
  return code === DUPLICATE_KEY_VALUE && typeof constraint === "string" && constraint.includes("email");
};

export class ProvisioningUserService {
  /**
   * Adds a user to an existing workspace without e-mail, invitation or password.
   *
   * Idempotent per (team_id, idempotency_key) through provisioning_users, and per e-mail inside the team: an
   * address that is already an active member of the team is returned as it is (`created: false`, role and projects
   * are not modified). An address that belongs to a user of another organization is never attached (409).
   * The idempotency row is inserted first so that concurrent first-time requests with one key queue behind each
   * other; a failure rolls everything back, including that row, so the same key can be retried.
   */
  public static async createUser(request: IProvisioningUserRequest): Promise<IProvisionedUser> {
    const team = await resolveTeam(request.workspace);
    const requestHash = hashProvisioningUserRequest(request, team.id);

    const known = await findIdempotencyRow(db, team.id, request.idempotencyKey);
    if (known) return replay(team, known, requestHash);

    const client = await db.connect();
    let existing: IIdempotencyRow | undefined;

    try {
      await client.query("BEGIN");

      const inserted = await client.query(
        `INSERT INTO provisioning_users (team_id, idempotency_key, request_hash, is_bot)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (team_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [team.id, request.idempotencyKey, requestHash, request.isBot],
      );

      if (inserted.rows[0]) {
        const result = await ProvisioningUserService.createInTransaction(
          client,
          inserted.rows[0].id as string,
          team,
          request,
        );
        await client.query("COMMIT");
        return result;
      }

      // ON CONFLICT waited for any in-flight insert, so the committed row is visible here.
      existing = await findIdempotencyRow(client, team.id, request.idempotencyKey);
      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (isEmailTakenError(error)) {
        throw createHttpError(409, "email already belongs to a user that is not part of this workspace");
      }
      throw error;
    } finally {
      client.release();
    }

    if (!existing) throw createHttpError(409, "Concurrent request with the same idempotency_key; retry");
    return replay(team, existing, requestHash);
  }

  private static async createInTransaction(
    client: PoolClient,
    idempotencyRowId: string,
    team: ITeam,
    request: IProvisioningUserRequest,
  ): Promise<IProvisionedUser> {
    // Requests for one e-mail address (with different idempotency keys) run one after another, so the second one
    // sees the user the first one created instead of racing on the unique e-mail index.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`provisioning-user:${request.email}`]);

    if (request.projectIds.length > 0) {
      const projects = await client.query(
        "SELECT id FROM projects WHERE team_id = $1 AND id = ANY($2::UUID[])",
        [team.id, request.projectIds],
      );
      if (projects.rows.length !== request.projectIds.length) {
        throw createHttpError(400, "project_ids must all belong to the workspace");
      }
    }

    const found = (
      await client.query("SELECT id, is_deleted FROM users WHERE LOWER(email) = $1", [request.email])
    ).rows[0] as { id: string; is_deleted: boolean | null } | undefined;

    // A soft-deleted account may only be restored through a support-led review, never by provisioning.
    if (found?.is_deleted === true) {
      throw createHttpError(409, "email belongs to a deleted account");
    }

    let userId: string;
    let teamMemberId: string;
    let createdMember = true;

    if (found) {
      userId = found.id;
      const member = (
        await client.query("SELECT id, active FROM team_members WHERE team_id = $1 AND user_id = $2", [team.id, userId])
      ).rows[0] as { id: string; active: boolean | null } | undefined;

      if (member) {
        if (member.active !== true) {
          throw createHttpError(409, "email belongs to a deactivated member of this workspace");
        }
        teamMemberId = member.id;
        createdMember = false;
      } else {
        await ProvisioningUserService.assertSameOrganization(client, team, userId);
        teamMemberId = await ProvisioningUserService.insertMember(client, team, userId, request);
      }
    } else {
      const user = await client.query(
        `INSERT INTO users (name, email, password, timezone_id, active_team, setup_completed, avatar_url)
         VALUES ($1, $2, NULL, (SELECT id FROM timezones WHERE name = 'UTC'), $3, TRUE, $4)
         RETURNING id`,
        [request.name, request.email, team.id, request.avatarUrl],
      );
      userId = user.rows[0].id as string;
      teamMemberId = await ProvisioningUserService.insertMember(client, team, userId, request);
    }

    if (createdMember) {
      for (const projectId of request.projectIds) {
        await client.query("SELECT create_project_member($1::JSON)", [
          JSON.stringify({
            team_member_id: teamMemberId,
            team_id: team.id,
            project_id: projectId,
            // The actor is the member itself, which suppresses the "added by" notification.
            user_id: userId,
            access_level: "MEMBER",
          }),
        ]);
      }
    }

    await client.query(
      "UPDATE provisioning_users SET user_id = $2, team_member_id = $3 WHERE id = $1",
      [idempotencyRowId, userId, teamMemberId],
    );

    const result = await loadResult(client, team, teamMemberId, request.isBot, createdMember);
    if (!result) throw gone();
    return result;
  }

  /** The user must already belong to this workspace's organization (owner or member of one of its teams). */
  private static async assertSameOrganization(client: PoolClient, team: ITeam, userId: string): Promise<void> {
    const sameOrganization = team.organization_id
      ? await client.query(
        `SELECT 1
         WHERE EXISTS (SELECT 1 FROM organizations WHERE id = $2 AND user_id = $1)
            OR EXISTS (SELECT 1
                       FROM team_members tm
                       JOIN teams t ON t.id = tm.team_id
                       WHERE tm.user_id = $1 AND t.organization_id = $2)`,
        [userId, team.organization_id],
      )
      : { rows: [] };
    if (!sameOrganization.rows[0]) {
      throw createHttpError(409, "email already belongs to a user of another organization; users are never attached across organizations");
    }
  }

  private static async insertMember(
    client: PoolClient,
    team: ITeam,
    userId: string,
    request: IProvisioningUserRequest,
  ): Promise<string> {
    const role = (
      await client.query("SELECT id FROM roles WHERE team_id = $1 AND name = $2", [team.id, ROLE_NAMES[request.role]])
    ).rows[0] as { id: string } | undefined;
    if (!role) throw createHttpError(409, `The workspace has no ${ROLE_NAMES[request.role]} role`);

    if (request.role === "owner" && !request.allowAdditionalOwner) {
      const owner = await client.query(
        `SELECT 1
         FROM team_members tm
         JOIN roles r ON r.id = tm.role_id
         WHERE tm.team_id = $1 AND r.owner IS TRUE AND tm.active IS TRUE
         LIMIT 1`,
        [team.id],
      );
      if (owner.rows[0]) {
        throw createHttpError(409, "The workspace already has an owner; set allow_additional_owner to add another one");
      }
    }

    const member = await client.query(
      "INSERT INTO team_members (user_id, team_id, role_id) VALUES ($1, $2, $3) RETURNING id",
      [userId, team.id, role.id],
    );
    return member.rows[0].id as string;
  }
}
