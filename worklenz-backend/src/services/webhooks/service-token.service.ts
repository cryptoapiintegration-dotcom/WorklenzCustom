import createHttpError from "http-errors";
import db from "../../config/db";
import { MCP_SCOPES } from "../../mcp/config";
import { SERVICE_TOKEN_PREFIX, generateToken, hashToken } from "../../mcp/tokens";
import { McpScope } from "../../mcp/types";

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

export interface IServiceTokenCreatedDto extends IServiceTokenDto {
  token: string;
}

export interface ICreateServiceTokenInput {
  teamId: string;
  organizationId: string;
  userId: string;
  name: string;
  scopes?: unknown;
  expiresAt?: string | null;
  /** Runs the insert on this connection (e.g. inside a transaction) instead of the shared pool. */
  client?: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };
}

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

export class ServiceTokenService {
  public static async listTokens(teamId: string): Promise<IServiceTokenDto[]> {
    const result = await db.query(
      `SELECT id,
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
              updated_at
       FROM mcp_service_tokens
       WHERE team_id = $1::UUID
         AND revoked_at IS NULL
       ORDER BY created_at DESC`,
      [teamId],
    );
    return result.rows;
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
         expires_at
       )
       VALUES ($1::UUID, $2::UUID, $3::UUID, $4, $5, $6, $7::TEXT[], $8::TIMESTAMPTZ)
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
      ],
    );

    return {
      ...result.rows[0],
      token: plainToken,
    };
  }

  public static async rotateToken(
    teamId: string,
    tokenId: string,
  ): Promise<{ id: string; token: string; token_prefix: string } | null> {
    const plainToken = generateToken(SERVICE_TOKEN_PREFIX);
    const tokenHash = hashToken(plainToken);
    const tokenPrefix = toTokenPrefix(plainToken);

    const result = await db.query(
      `UPDATE mcp_service_tokens
       SET token_hash = $3,
           token_prefix = $4,
           updated_at = NOW()
       WHERE id = $1::UUID
         AND team_id = $2::UUID
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())
       RETURNING id`,
      [tokenId, teamId, tokenHash, tokenPrefix],
    );

    if (!result.rows[0]) {
      return null;
    }

    return {
      id: result.rows[0].id,
      token: plainToken,
      token_prefix: tokenPrefix,
    };
  }

  public static async revokeToken(
    teamId: string,
    tokenId: string,
    actorUserId: string,
  ): Promise<boolean> {
    const result = await db.query(
      `UPDATE mcp_service_tokens
       SET revoked_at = NOW(),
           revoked_by = $3::UUID,
           updated_at = NOW()
       WHERE id = $1::UUID
         AND team_id = $2::UUID
         AND revoked_at IS NULL
       RETURNING id`,
      [tokenId, teamId, actorUserId],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
