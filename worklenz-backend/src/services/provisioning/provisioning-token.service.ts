import createHttpError from "http-errors";
import db from "../../config/db";
import { ServiceTokenService } from "../webhooks/service-token.service";
import { IProvisioningTokenRequest, hashProvisioningTokenRequest } from "./provisioning-user-request";

export interface IProvisionedToken {
  id: string;
  team_id: string;
  organization_id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface IProvisionedTokenResult {
  token: IProvisionedToken;
  /** The plaintext `wlz_st_...` secret. Present only in the response that created the token. */
  plaintext_token?: string;
  created: boolean;
}

interface IQueryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

interface IIdempotencyRow {
  request_hash: string;
  token_id: string | null;
}

const gone = () => createHttpError(410, "The token created for this idempotency_key no longer exists");

const findIdempotencyRow = async (
  queryable: IQueryable,
  teamId: string,
  key: string,
): Promise<IIdempotencyRow | undefined> => {
  const result = await queryable.query(
    "SELECT request_hash, token_id FROM provisioning_tokens WHERE team_id = $1 AND idempotency_key = $2",
    [teamId, key],
  );
  return result.rows[0] as IIdempotencyRow | undefined;
};

const replay = async (teamId: string, row: IIdempotencyRow, requestHash: string): Promise<IProvisionedTokenResult> => {
  if (row.request_hash !== requestHash) {
    throw createHttpError(409, "idempotency_key was already used with a different request payload");
  }
  if (!row.token_id) throw gone();
  const result = await db.query(
    `SELECT id, team_id, organization_id, user_id, name, token_prefix, scopes,
            last_used_at, expires_at, revoked_at, created_at, updated_at
     FROM mcp_service_tokens
     WHERE id = $1 AND team_id = $2`,
    [row.token_id, teamId],
  );
  if (!result.rows[0]) throw gone();
  return { token: result.rows[0], created: false };
};

export class ProvisioningTokenService {
  /**
   * Mints a non-expiring read/write personal access token (`wlz_st_...`) for an active, non-guest member.
   *
   * The plaintext is returned once, in the response that creates the token; only its hash is stored. A replay with
   * the same (team_id, idempotency_key) returns the token metadata without the secret and creates nothing.
   */
  public static async createToken(request: IProvisioningTokenRequest): Promise<IProvisionedTokenResult> {
    const team = (await db.query("SELECT id, organization_id FROM teams WHERE id = $1", [request.teamId])).rows[0] as
      | { id: string; organization_id: string | null }
      | undefined;
    if (!team) throw createHttpError(404, "Workspace not found");
    if (!team.organization_id) throw createHttpError(409, "The workspace has no organization");

    const requestHash = hashProvisioningTokenRequest(request);
    const known = await findIdempotencyRow(db, team.id, request.idempotencyKey);
    if (known) return replay(team.id, known, requestHash);

    const client = await db.connect();
    let existing: IIdempotencyRow | undefined;

    try {
      await client.query("BEGIN");

      const inserted = await client.query(
        `INSERT INTO provisioning_tokens (team_id, idempotency_key, request_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (team_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [team.id, request.idempotencyKey, requestHash],
      );

      if (inserted.rows[0]) {
        // FOR SHARE keeps the membership from being deactivated or removed until this transaction ends.
        const member = await client.query(
          `SELECT 1
           FROM team_members tm
           JOIN users u ON u.id = tm.user_id
           WHERE tm.team_id = $1 AND tm.user_id = $2 AND tm.active IS TRUE AND tm.is_guest IS NOT TRUE
             AND u.is_deleted IS NOT TRUE
           FOR SHARE OF tm`,
          [team.id, request.userId],
        );
        if (!member.rows[0]) {
          throw createHttpError(400, "user_id must be an active, non-guest member of team_id");
        }

        const { token: plaintext, ...metadata } = await ServiceTokenService.createToken({
          teamId: team.id,
          organizationId: team.organization_id,
          userId: request.userId,
          name: request.name,
          scopes: ["read", "write"],
          expiresAt: null,
          client,
        });
        await client.query("UPDATE provisioning_tokens SET token_id = $2 WHERE id = $1", [
          inserted.rows[0].id,
          metadata.id,
        ]);
        await client.query("COMMIT");
        return { token: metadata, plaintext_token: plaintext, created: true };
      }

      existing = await findIdempotencyRow(client, team.id, request.idempotencyKey);
      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    if (!existing) throw createHttpError(409, "Concurrent request with the same idempotency_key; retry");
    return replay(team.id, existing, requestHash);
  }
}
