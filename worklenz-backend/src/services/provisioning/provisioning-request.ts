import { createHash } from "crypto";
import createHttpError from "http-errors";
import { isValidEmail } from "../../shared/validation-helpers";

export const STATUS_CATEGORIES = ["todo", "doing", "done", "cancelled"] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

/** Column of sys_task_status_categories that marks each category. */
export const STATUS_CATEGORY_FLAGS: Record<StatusCategory, "is_todo" | "is_doing" | "is_done" | "is_cancelled"> = {
  todo: "is_todo",
  doing: "is_doing",
  done: "is_done",
  cancelled: "is_cancelled",
};

export interface IProvisioningStatus {
  name: string;
  category: StatusCategory;
  color_code: string | null;
  is_closed: boolean;
}

export interface IProvisioningRequest {
  idempotencyKey: string;
  name: string;
  owner: { email: string; name: string; avatarUrl: string | null };
  project: { name: string; key: string | null; statuses: IProvisioningStatus[] | null };
  /** `events: null` means "all supported events", expanded at creation so that new event types never change the request hash. */
  webhook: { url: string; name: string; events: string[] | null } | null;
}

// Limits come from the database: teams.name and users.name are 55 characters, projects.name is 100,
// task_statuses.name is 50 and users.email is 255.
const MAX_WORKSPACE_NAME = 55;
const MAX_OWNER_NAME = 55;
const MAX_EMAIL = 255;
const MAX_PROJECT_NAME = 100;
const MAX_STATUS_NAME = 50;
const MAX_STATUSES = 50;
const MAX_URL = 2048;
const MAX_WEBHOOK_NAME = 255;
const PROJECT_KEY_PATTERN = /^[A-Z0-9]{1,5}$/;
const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const DEFAULT_WEBHOOK_NAME = "Provisioned workspace webhook";

export const bad = (message: string) => createHttpError(400, message);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const requireRecord = (value: unknown, field: string): Record<string, unknown> => {
  if (!isRecord(value)) throw bad(`${field} must be an object`);
  return value;
};

export const requireString = (value: unknown, field: string, max: number): string => {
  if (typeof value !== "string") throw bad(`${field} is required and must be a string`);
  const trimmed = value.trim();
  if (!trimmed) throw bad(`${field} must not be empty`);
  if (trimmed.length > max) throw bad(`${field} must be at most ${max} characters`);
  if (trimmed.includes("\0")) throw bad(`${field} contains invalid characters`);
  return trimmed;
};

export const optionalString = (value: unknown, field: string, max: number): string | null =>
  value === undefined || value === null ? null : requireString(value, field, max);

const parseStatuses = (value: unknown): IProvisioningStatus[] | null => {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_STATUSES) {
    throw bad(`project.statuses must be an array of 1 to ${MAX_STATUSES} items`);
  }

  const seen = new Set<string>();
  const statuses = value.map((raw, index): IProvisioningStatus => {
    const field = `project.statuses[${index}]`;
    const item = requireRecord(raw, field);
    const name = requireString(item.name, `${field}.name`, MAX_STATUS_NAME);
    if (!STATUS_CATEGORIES.includes(item.category as StatusCategory)) {
      throw bad(`${field}.category must be one of: ${STATUS_CATEGORIES.join(", ")}`);
    }
    const category = item.category as StatusCategory;

    const colorCode = optionalString(item.color_code, `${field}.color_code`, 7);
    if (colorCode !== null && !COLOR_PATTERN.test(colorCode)) {
      throw bad(`${field}.color_code must be a hex color such as #3b82f6`);
    }

    if (item.is_closed !== undefined && typeof item.is_closed !== "boolean") {
      throw bad(`${field}.is_closed must be a boolean`);
    }
    const isClosed = item.is_closed === true;
    if (isClosed && category !== "done") {
      throw bad(`${field}.is_closed is only allowed for the "done" category`);
    }

    const lowered = name.toLowerCase();
    if (seen.has(lowered)) throw bad(`Duplicate status name: ${name}`);
    seen.add(lowered);

    return { name, category, color_code: colorCode, is_closed: isClosed };
  });

  for (const required of ["todo", "done"] as const) {
    if (!statuses.some((status) => status.category === required)) {
      throw bad(`project.statuses must contain at least one status in the "${required}" category`);
    }
  }
  return statuses;
};

const parseWebhook = (value: unknown): IProvisioningRequest["webhook"] => {
  if (value === undefined || value === null) return null;
  const webhook = requireRecord(value, "webhook");
  const url = requireString(webhook.url, "webhook.url", MAX_URL);
  const name = optionalString(webhook.name, "webhook.name", MAX_WEBHOOK_NAME) ?? DEFAULT_WEBHOOK_NAME;

  let events: string[] | null = null;
  if (webhook.events !== undefined && webhook.events !== null) {
    if (!Array.isArray(webhook.events) || webhook.events.some((event) => typeof event !== "string")) {
      throw bad("webhook.events must be an array of strings");
    }
    // Unknown events are rejected by WebhookService.createWebhook; sorting keeps the request hash order-independent.
    events = Array.from(new Set((webhook.events as string[]).map((event) => event.trim()))).sort();
  }
  return { url, name, events };
};

export const parseAvatarUrl = (value: unknown, field = "owner.avatar_url"): string | null => {
  const avatarUrl = optionalString(value, field, MAX_URL);
  if (avatarUrl === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(avatarUrl);
  } catch {
    throw bad(`${field} must be an absolute http(s) URL`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw bad(`${field} must be an absolute http(s) URL`);
  }
  return avatarUrl;
};

export const parseIdempotencyKey = (value: unknown): string => {
  const key = requireString(value, "idempotency_key", 128);
  if (key.length < 8) throw bad("idempotency_key must be at least 8 characters");
  return key;
};

export const parseProvisioningRequest = (body: unknown): IProvisioningRequest => {
  const input = requireRecord(body, "Request body");

  const idempotencyKey = parseIdempotencyKey(input.idempotency_key);

  const name = requireString(input.name, "name", MAX_WORKSPACE_NAME);

  const owner = requireRecord(input.owner, "owner");
  const email = requireString(owner.email, "owner.email", MAX_EMAIL).toLowerCase();
  if (!isValidEmail(email)) throw bad("owner.email must be a valid email address");
  const ownerName = requireString(owner.name, "owner.name", MAX_OWNER_NAME);
  const avatarUrl = parseAvatarUrl(owner.avatar_url);

  const project = requireRecord(input.project, "project");
  const projectName = requireString(project.name, "project.name", MAX_PROJECT_NAME);
  // An omitted key is generated at creation time (it can be random), so it must not take part in the request hash.
  const providedKey = optionalString(project.key, "project.key", 5)?.toUpperCase() ?? null;
  if (providedKey !== null && !PROJECT_KEY_PATTERN.test(providedKey)) {
    throw bad("project.key must be 1 to 5 letters or digits");
  }

  return {
    idempotencyKey,
    name,
    owner: { email, name: ownerName, avatarUrl },
    project: { name: projectName, key: providedKey, statuses: parseStatuses(project.statuses) },
    webhook: parseWebhook(input.webhook),
  };
};

/** Stable serialization: object keys are sorted so that key order in the JSON body never changes the hash. */
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

/** Hash of the normalized request. The idempotency key itself is the lookup key, not part of the hash. */
export const hashProvisioningRequest = (request: IProvisioningRequest): string => {
  const { idempotencyKey: _ignored, ...payload } = request;
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
};
