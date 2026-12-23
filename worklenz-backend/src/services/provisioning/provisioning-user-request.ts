import { createHash } from "crypto";
import { isValidEmail } from "../../shared/validation-helpers";
import {
  bad,
  canonicalJson,
  parseAvatarUrl,
  parseIdempotencyKey,
  requireRecord,
  requireString,
} from "./provisioning-request";

export const PROVISIONING_ROLES = ["owner", "admin", "member"] as const;
export type ProvisioningRole = (typeof PROVISIONING_ROLES)[number];

/** Which workspace a user is provisioned into: its team id, or the idempotency key of the provisioning call that created it. */
export type WorkspaceSelector = { teamId: string } | { workspaceKey: string };

export interface IProvisioningUserRequest {
  workspace: WorkspaceSelector;
  idempotencyKey: string;
  email: string;
  name: string;
  role: ProvisioningRole;
  avatarUrl: string | null;
  isBot: boolean;
  projectIds: string[];
  allowAdditionalOwner: boolean;
}

export interface IProvisioningTokenRequest {
  teamId: string;
  userId: string;
  name: string;
  idempotencyKey: string;
}

const MAX_USER_NAME = 55;
const MAX_EMAIL = 255;
const MAX_PROJECT_IDS = 100;
const MAX_TOKEN_NAME = 255;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const parseUuid = (value: unknown, field: string): string => {
  const text = requireString(value, field, 36);
  if (!UUID_PATTERN.test(text)) throw bad(`${field} must be a UUID`);
  return text.toLowerCase();
};

const parseWorkspaceSelector = (value: unknown): WorkspaceSelector => {
  const workspace = requireRecord(value, "workspace");
  const hasTeam = workspace.team_id !== undefined && workspace.team_id !== null;
  const hasKey = workspace.idempotency_key !== undefined && workspace.idempotency_key !== null;
  if (hasTeam === hasKey) throw bad("workspace must contain exactly one of team_id or idempotency_key");
  if (hasTeam) return { teamId: parseUuid(workspace.team_id, "workspace.team_id") };
  return { workspaceKey: parseIdempotencyKey(workspace.idempotency_key) };
};

const parseBoolean = (value: unknown, field: string): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean") throw bad(`${field} must be a boolean`);
  return value;
};

const parseProjectIds = (value: unknown): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_PROJECT_IDS) {
    throw bad(`project_ids must be an array of at most ${MAX_PROJECT_IDS} UUIDs`);
  }
  // Deduplicated and sorted so that the order of the list never changes the request hash.
  return Array.from(new Set(value.map((id, index) => parseUuid(id, `project_ids[${index}]`)))).sort();
};

export const parseProvisioningUserRequest = (body: unknown): IProvisioningUserRequest => {
  const input = requireRecord(body, "Request body");

  const idempotencyKey = parseIdempotencyKey(input.idempotency_key);
  const workspace = parseWorkspaceSelector(input.workspace);

  const email = requireString(input.email, "email", MAX_EMAIL).toLowerCase();
  if (!isValidEmail(email)) throw bad("email must be a valid email address");
  const name = requireString(input.name, "name", MAX_USER_NAME);

  let role: ProvisioningRole = "member";
  if (input.role !== undefined && input.role !== null) {
    const requested = typeof input.role === "string" ? input.role.trim().toLowerCase() : "";
    if (!PROVISIONING_ROLES.includes(requested as ProvisioningRole)) {
      throw bad(`role must be one of: ${PROVISIONING_ROLES.join(", ")}`);
    }
    role = requested as ProvisioningRole;
  }

  return {
    workspace,
    idempotencyKey,
    email,
    name,
    role,
    avatarUrl: parseAvatarUrl(input.avatar_url, "avatar_url"),
    isBot: parseBoolean(input.is_bot, "is_bot"),
    projectIds: parseProjectIds(input.project_ids),
    allowAdditionalOwner: parseBoolean(input.allow_additional_owner, "allow_additional_owner"),
  };
};

export const parseProvisioningTokenRequest = (body: unknown): IProvisioningTokenRequest => {
  const input = requireRecord(body, "Request body");
  const name = requireString(input.name, "name", MAX_TOKEN_NAME);
  return {
    idempotencyKey: parseIdempotencyKey(input.idempotency_key),
    teamId: parseUuid(input.team_id, "team_id"),
    userId: parseUuid(input.user_id, "user_id"),
    name,
  };
};

const sha256 = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex");

/**
 * Hash of the normalized request, scoped by the resolved team: the same user request addressed by `team_id` or
 * by the workspace idempotency key is the same request. The idempotency key is the lookup key, not part of the hash.
 */
export const hashProvisioningUserRequest = (request: IProvisioningUserRequest, teamId: string): string => {
  const { idempotencyKey: _key, workspace: _workspace, ...payload } = request;
  return sha256({ ...payload, teamId });
};

export const hashProvisioningTokenRequest = (request: IProvisioningTokenRequest): string => {
  const { idempotencyKey: _key, ...payload } = request;
  return sha256(payload);
};
