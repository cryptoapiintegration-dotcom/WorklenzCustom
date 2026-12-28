import createHttpError from "http-errors";
import db from "../../config/db";
import { MCP_SCOPES } from "../../mcp/config";
import { SERVICE_TOKEN_PREFIX, generateToken, hashToken } from "../../mcp/tokens";
import { McpScope } from "../../mcp/types";
import { isValidUuid } from "../../shared/validation-helpers";

export interface IServiceTokenDto {
  id: string;
  team_id: string;
  organization_id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  scopes: McpScope[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface IServiceTokenListItemDto extends IServiceTokenDto {
  issued_by: string | null;
  on_behalf: boolean;
  user_name: string;
  issued_by_name: string | null;
  /** Whether the viewer may rotate this token. */
  can_rotate: boolean;
}

export interface IServiceTokenCreatedDto extends IServiceTokenDto {
  token: string;
}

export interface IServiceTokenAccount {
  id: string;
  name: string;
  email: string;
}

/** The token as far as the audit log is concerned. */
export interface IServiceTokenSubject {
  id: string;
  user_id: string;
  user_name: string;
  name: string;
}

interface IQueryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

export interface ICreateServiceTokenInput {
  teamId: string;
  organizationId: string;
  userId: string;
  name: string;
  scopes?: unknown;
  expiresAt?: string | null;
  /** The signed-in user who issued the token; absent for the provisioning API. */
  issuedBy?: string;
  /** The issuer is not the token's user, so the token is restricted to the Member role. */
  onBehalf?: boolean;
  /** Runs the insert on this connection (e.g. inside a transaction) instead of the shared pool. */
  client?: IQueryable;
}

export type ICreateMemberTokenInput = Omit<ICreateServiceTokenInput, "issuedBy" | "onBehalf" | "client"> & {
  issuedBy: string;
};

/**
 * SQL condition: the membership holds more than the Member role (Owner, Admin, Team Lead or the
 * workspace owner of record). Expects the aliases `r` (roles), `t` (teams) and `tm` (team_members).
 * Team Lead is matched by name: workspaces created in the app give that role no `admin_role`.
 */
export const PRIVILEGED_MEMBERSHIP_SQL =
  "(r.owner IS TRUE OR r.admin_role IS TRUE OR t.user_id = tm.user_id OR LOWER(TRIM(r.name)) IN ('team lead', 'teamlead'))";

/** FROM and WHERE of the memberships that can hold a token issued by someone else, apart from the role. */
const ACTIVE_ACCOUNT_SQL = `FROM team_members tm
       JOIN users u ON u.id = tm.user_id
       JOIN roles r ON r.id = tm.role_id
       JOIN teams t ON t.id = tm.team_id
      WHERE tm.active IS TRUE
        AND tm.is_guest IS NOT TRUE
        AND u.is_deleted IS NOT TRUE`;

const INVALID_ACCOUNT_MESSAGE = "user_id must be an active, non-guest member of this workspace";

const VALID_SCOPES = new Set<string>(MCP_SCOPES);

export function normalizeServiceTokenScopes(scopes: unknown): McpScope[] {
  if (scopes === undefined || scopes === null) {
    return ["read", "write"];
  }
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw createHttpError(400, "At least one scope (read, write) is required");
  }
  const unique = Array.from(
    new Set(
      scopes
        .filter((s): s is string => typeof s === "string")
        .map(s => s.trim())
        .filter(Boolean),
    ),
  );
  if (unique.length === 0) {
    throw createHttpError(400, "At least one valid scope is required");
  }
  const invalid = unique.filter(s => !VALID_SCOPES.has(s));
  if (invalid.length > 0) {
    throw createHttpError(400, `Unsupported token scopes: ${invalid.join(", ")}`);
  }
  return unique as McpScope[];
}

function toTokenPrefix(plainToken: string): string {
  return plainToken.slice(0, 14);
}

/**
 * Looks up the account another user wants to hold a token for. FOR SHARE keeps the membership from
 * being deactivated, removed or changed until the surrounding transaction ends.
 */
async function findActiveAccount(
  client: IQueryable,
  teamId: string,
  userId: string,
): Promise<{ name: string; is_privileged: boolean } | null> {
  const result = await client.query(
    `SELECT u.name, ${PRIVILEGED_MEMBERSHIP_SQL} AS is_privileged
       ${ACTIVE_ACCOUNT_SQL}
        AND tm.team_id = $1::UUID
        AND tm.user_id = $2::UUID
        FOR SHARE OF tm`,
    [teamId, userId],
  );
  if (!result.rows.length) return null;
  return { name: result.rows[0].name, is_privileged: result.rows.some(row => row.is_privileged) };
}

async function inTransaction<T>(run: (client: IQueryable) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export class ServiceTokenService {
  public static async listTokens(
    teamId: string,
    viewerId: string,
    userId?: unknown,
  ): Promise<IServiceTokenListItemDto[]> {
    if (userId !== undefined && (typeof userId !== "string" || !isValidUuid(userId))) {
      throw createHttpError(400, "user_id must be a valid UUID");
    }

    const result = await db.query(
      `SELECT st.id,
              st.team_id,
              st.organization_id,
              st.user_id,
              st.name,
              st.token_prefix,
              st.scopes,
              st.last_used_at,
              st.expires_at,
              st.revoked_at,
              st.created_at,
              st.updated_at,
              st.issued_by,
              st.on_behalf,
              holder.name AS user_name,
              issuer.name AS issued_by_name,
              (st.user_id = $2::UUID OR EXISTS (
                SELECT 1 ${ACTIVE_ACCOUNT_SQL}
                   AND tm.team_id = st.team_id
                   AND tm.user_id = st.user_id
                   AND NOT ${PRIVILEGED_MEMBERSHIP_SQL}
              )) AS can_rotate
       FROM mcp_service_tokens st
       JOIN users holder ON holder.id = st.user_id
       LEFT JOIN users issuer ON issuer.id = st.issued_by
       WHERE st.team_id = $1::UUID
         AND st.revoked_at IS NULL
         AND ($3::UUID IS NULL OR st.user_id = $3::UUID)
       ORDER BY st.created_at DESC`,
      [teamId, viewerId, userId ?? null],
    );
    return result.rows;
  }

  /** Accounts an Owner or Admin may issue a token for, apart from their own. */
  public static async listEligibleAccounts(teamId: string, viewerId: string): Promise<IServiceTokenAccount[]> {
    const result = await db.query(
      `SELECT u.id, u.name, u.email
       ${ACTIVE_ACCOUNT_SQL}
        AND tm.team_id = $1::UUID
        AND tm.user_id <> $2::UUID
        AND NOT ${PRIVILEGED_MEMBERSHIP_SQL}
      ORDER BY LOWER(u.name), LOWER(u.email)`,
      [teamId, viewerId],
    );
    return result.rows;
  }

  /** Issues a token for another user of the workspace, who must have the Member role. */
  public static async createMemberToken(
    input: ICreateMemberTokenInput,
  ): Promise<{ created: IServiceTokenCreatedDto; accountName: string }> {
    if (typeof input.userId !== "string" || !isValidUuid(input.userId)) {
      throw createHttpError(400, INVALID_ACCOUNT_MESSAGE);
    }

    return inTransaction(async client => {
      const account = await findActiveAccount(client, input.teamId, input.userId);
      if (!account) throw createHttpError(400, INVALID_ACCOUNT_MESSAGE);
      if (account.is_privileged) {
        throw createHttpError(403, "Tokens can be issued only for accounts with the Member role");
      }
      const created = await ServiceTokenService.createToken({ ...input, onBehalf: true, client });
      return { created, accountName: account.name };
    });
  }

  public static async createToken(input: ICreateServiceTokenInput): Promise<IServiceTokenCreatedDto> {
    if (typeof input.name !== "string") {
      throw createHttpError(400, "Token name is required and must be a string");
    }
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length > 255) {
      throw createHttpError(400, "Token name is required and must be at most 255 characters");
    }

    const scopes = normalizeServiceTokenScopes(input.scopes);

    let expiresAt: string | null = null;
    if (input.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== "") {
      if (typeof input.expiresAt !== "string" || Number.isNaN(Date.parse(input.expiresAt))) {
        throw createHttpError(400, "Invalid expires_at timestamp");
      }
      if (Date.parse(input.expiresAt) <= Date.now()) {
        throw createHttpError(400, "expires_at must be in the future");
      }
      expiresAt = new Date(input.expiresAt).toISOString();
    }

    const plainToken = generateToken(SERVICE_TOKEN_PREFIX);
    const tokenHash = hashToken(plainToken);
    const tokenPrefix = toTokenPrefix(plainToken);

    const result = await (input.client ?? db).query(
      `INSERT INTO mcp_service_tokens (
         team_id,
         organization_id,
         user_id,
         name,
         token_prefix,
         token_hash,
         scopes,
         expires_at,
         issued_by,
         on_behalf
       )
       VALUES ($1::UUID, $2::UUID, $3::UUID, $4, $5, $6, $7::TEXT[], $8::TIMESTAMPTZ, $9::UUID, $10::BOOLEAN)
       RETURNING id,
                 team_id,
                 organization_id,
                 user_id,
                 name,
                 token_prefix,
                 scopes,
                 last_used_at,
                 expires_at,
                 revoked_at,
                 created_at,
                 updated_at`,
      [
        input.teamId,
        input.organizationId,
        input.userId,
        trimmedName,
        tokenPrefix,
        tokenHash,
        scopes,
        expiresAt,
        input.issuedBy ?? null,
        input.onBehalf ?? false,
      ],
    );

    return {
      ...result.rows[0],
      token: plainToken,
    };
  }

  /**
   * Replaces the secret. The caller gets the new secret, so another user's token can be rotated only
   * while that user could be given a token; such a rotation makes it an on-behalf token.
   */
  public static async rotateToken(
    teamId: string,
    tokenId: string,
    actorUserId: string,
  ): Promise<{ rotated: { id: string; token: string; token_prefix: string }; subject: IServiceTokenSubject } | null> {
    const plainToken = generateToken(SERVICE_TOKEN_PREFIX);
    const tokenHash = hashToken(plainToken);
    const tokenPrefix = toTokenPrefix(plainToken);
    const liveToken = `id = $1::UUID
         AND team_id = $2::UUID
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())`;

    return inTransaction(async client => {
      const token = (await client.query(
        `SELECT user_id, name FROM mcp_service_tokens WHERE ${liveToken}`,
        [tokenId, teamId],
      )).rows[0] as { user_id: string; name: string } | undefined;
      if (!token) return null;

      let userName = "";
      if (token.user_id !== actorUserId) {
        // The membership is locked before the token row, in the same order as deactivation.
        const account = await findActiveAccount(client, teamId, token.user_id);
        if (!account || account.is_privileged) {
          throw createHttpError(403, "Only your own token or the token of an active Member can be rotated");
        }
        userName = account.name;
      }

      const result = await client.query(
        `UPDATE mcp_service_tokens
         SET token_hash = $3,
             token_prefix = $4,
             on_behalf = on_behalf OR user_id <> $5::UUID,
             issued_by = CASE WHEN user_id <> $5::UUID THEN $5::UUID ELSE issued_by END,
             updated_at = NOW()
         WHERE ${liveToken}
         RETURNING id`,
        [tokenId, teamId, tokenHash, tokenPrefix, actorUserId],
      );
      if (!result.rows[0]) return null;

      const id = result.rows[0].id as string;
      return {
        rotated: { id, token: plainToken, token_prefix: tokenPrefix },
        subject: { id, user_id: token.user_id, user_name: userName, name: token.name },
      };
    });
  }

  public static async revokeToken(
    teamId: string,
    tokenId: string,
    actorUserId: string,
  ): Promise<IServiceTokenSubject | null> {
    const result = await db.query(
      `UPDATE mcp_service_tokens st
       SET revoked_at = NOW(),
           revoked_by = $3::UUID,
           updated_at = NOW()
       FROM users holder
       WHERE st.id = $1::UUID
         AND st.team_id = $2::UUID
         AND st.revoked_at IS NULL
         AND holder.id = st.user_id
       RETURNING st.id, st.user_id, st.name, holder.name AS user_name`,
      [tokenId, teamId, actorUserId],
    );
    return result.rows[0] ?? null;
  }
}
