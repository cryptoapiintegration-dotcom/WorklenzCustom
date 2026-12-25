import crypto from "crypto";
import createHttpError from "http-errors";
import db from "../../config/db";
import { EncryptionService } from "../encryption.service";
import {
  IEnqueueWebhookEventInput,
  IWebhookActor,
  IWebhookPayload,
  isValidWebhookEvent,
  WEBHOOK_EVENTS,
} from "./webhook-events";
import { validateWebhookUrlAsync } from "./webhook-url-validator";
import { deliverWebhookRequest, sanitizePgText } from "./webhook-delivery-worker";

export interface IWebhookDto {
  id: string;
  team_id: string;
  organization_id: string;
  project_id: string | null;
  project_name?: string | null;
  name: string;
  url: string;
  events: string[];
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface IWebhookCreatedDto extends IWebhookDto {
  secret: string;
}

export interface IWebhookDeliveryDto {
  id: string;
  webhook_id: string;
  event_id: string;
  event_type: string;
  payload: IWebhookPayload;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  next_attempt_at: string;
  response_status: number | null;
  response_body_excerpt: string | null;
  error_message: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ICreateWebhookInput {
  teamId: string;
  organizationId: string;
  createdBy: string;
  name: string;
  url: string;
  events: string[];
  projectId?: string | null;
  isActive?: boolean;
  secret?: string;
  /** Result of an earlier `validateWebhookUrlAsync(url)`; skips the DNS-based check, e.g. when it ran before a transaction. */
  validatedTarget?: { normalizedUrl: string };
  /** Runs the insert on this connection, e.g. inside a caller's transaction. Defaults to the shared pool. */
  client?: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };
}

export interface IUpdateWebhookInput {
  teamId: string;
  webhookId: string;
  name?: string;
  url?: string;
  events?: string[];
  projectId?: string | null;
  isActive?: boolean;
}

function stripNulFromJson<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(/\0/g, "") as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => stripNulFromJson(item)) as unknown as T;
  }
  if (value instanceof Date) {
    return value;
  }
  if (value !== null && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      cleaned[k.replace(/\0/g, "")] = stripNulFromJson(v);
    }
    return cleaned as T;
  }
  return value;
}

export function normalizeWebhookEvents(events: unknown): string[] {
  if (!Array.isArray(events) || events.length === 0) {
    throw createHttpError(400, "At least one webhook event is required");
  }

  if (events.some(e => typeof e !== "string")) {
    throw createHttpError(400, "All webhook events must be strings");
  }

  const unique = Array.from(
    new Set(
      (events as string[])
        .map(e => e.trim())
        .filter(Boolean),
    ),
  );

  if (unique.length === 0) {
    throw createHttpError(400, "At least one valid webhook event is required");
  }

  const invalid = unique.filter(e => !isValidWebhookEvent(e));
  if (invalid.length > 0) {
    throw createHttpError(400, `Unsupported webhook events: ${invalid.join(", ")}`);
  }

  return unique;
}

async function assertProjectBelongsToTeam(projectId: string, teamId: string): Promise<void> {
  const result = await db.query(
    `SELECT id FROM projects WHERE id = $1::UUID AND team_id = $2::UUID LIMIT 1`,
    [projectId, teamId],
  );
  if (!result.rows[0]) {
    throw createHttpError(404, "Project not found in this workspace");
  }
}

export class WebhookService {
  /**
   * Ставит событие в outbox-очередь для всех активных подписок команды (и проекта, если задан).
   */
  public static async enqueueEvent(input: IEnqueueWebhookEventInput): Promise<string[]> {
    const payload: IWebhookPayload = stripNulFromJson({
      event_id: crypto.randomUUID(),
      event_type: input.eventType,
      timestamp: new Date().toISOString(),
      team_id: input.teamId,
      project_id: input.projectId ?? null,
      actor: input.actor ?? null,
      data: input.data,
      changes: input.changes ?? null,
    });

    const result = await db.query(
      `INSERT INTO webhook_deliveries (
         webhook_id,
         event_id,
         event_type,
         payload,
         status,
         attempts,
         next_attempt_at
       )
       SELECT w.id,
              $1::UUID,
              $2,
              $3::JSONB,
              'pending',
              0,
              NOW()
       FROM webhooks w
       WHERE w.team_id = $4::UUID
         AND w.is_active = TRUE
         AND (
           ($5::UUID IS NULL AND w.project_id IS NULL)
           OR ($5::UUID IS NOT NULL AND (w.project_id IS NULL OR w.project_id = $5::UUID))
         )
         AND $2 = ANY(w.events)
       RETURNING id`,
      [
        payload.event_id,
        payload.event_type,
        JSON.stringify(payload),
        input.teamId,
        input.projectId ?? null,
      ],
    );

    return result.rows.map((row: { id: string }) => row.id);
  }

  public static async listWebhooks(teamId: string, projectId?: string | null): Promise<IWebhookDto[]> {
    const params: Array<string> = [teamId];
    let projectFilter = "";
    if (projectId) {
      params.push(projectId);
      projectFilter = "AND w.project_id = $2::UUID";
    }

    const result = await db.query(
      `SELECT w.id,
              w.team_id,
              w.organization_id,
              w.project_id,
              p.name AS project_name,
              w.name,
              w.url,
              w.events,
              w.is_active,
              w.created_by,
              w.created_at,
              w.updated_at
       FROM webhooks w
       LEFT JOIN projects p ON p.id = w.project_id
       WHERE w.team_id = $1::UUID
         ${projectFilter}
       ORDER BY w.created_at DESC`,
      params,
    );
    return result.rows;
  }

  public static async getWebhookById(teamId: string, webhookId: string): Promise<IWebhookDto | null> {
    const result = await db.query(
      `SELECT w.id,
              w.team_id,
              w.organization_id,
              w.project_id,
              p.name AS project_name,
              w.name,
              w.url,
              w.events,
              w.is_active,
              w.created_by,
              w.created_at,
              w.updated_at
       FROM webhooks w
       LEFT JOIN projects p ON p.id = w.project_id
       WHERE w.id = $1::UUID
         AND w.team_id = $2::UUID
       LIMIT 1`,
      [webhookId, teamId],
    );
    return result.rows[0] || null;
  }

  public static async createWebhook(input: ICreateWebhookInput): Promise<IWebhookCreatedDto> {
    if (typeof input.name !== "string") {
      throw createHttpError(400, "Webhook name is required and must be a string");
    }
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length > 255) {
      throw createHttpError(400, "Webhook name is required and must be at most 255 characters");
    }

    const target = input.validatedTarget ?? await validateWebhookUrlAsync(input.url);
    const events = normalizeWebhookEvents(input.events);

    if (input.isActive !== undefined && typeof input.isActive !== "boolean") {
      throw createHttpError(400, "is_active must be a boolean");
    }

    if (input.secret !== undefined && input.secret !== null && typeof input.secret !== "string") {
      throw createHttpError(400, "Webhook secret must be a string");
    }

    const trimmedSecret = typeof input.secret === "string" ? input.secret.trim() : "";
    if (trimmedSecret.length > 0 && (trimmedSecret.length < 16 || trimmedSecret.length > 256)) {
      throw createHttpError(400, "Webhook secret must be between 16 and 256 characters");
    }

    if (input.projectId) {
      await assertProjectBelongsToTeam(input.projectId, input.teamId);
    }

    const plainSecret = trimmedSecret.length > 0
      ? trimmedSecret
      : EncryptionService.generateToken(32);
    const secretEncrypted = EncryptionService.encrypt(plainSecret);

    const result = await (input.client ?? db).query(
      `INSERT INTO webhooks (
         team_id,
         organization_id,
         project_id,
         name,
         url,
         secret_encrypted,
         events,
         is_active,
         created_by
       )
       VALUES ($1::UUID, $2::UUID, $3::UUID, $4, $5, $6, $7::TEXT[], $8, $9::UUID)
       RETURNING id,
                 team_id,
                 organization_id,
                 project_id,
                 name,
                 url,
                 events,
                 is_active,
                 created_by,
                 created_at,
                 updated_at`,
      [
        input.teamId,
        input.organizationId,
        input.projectId ?? null,
        trimmedName,
        target.normalizedUrl,
        secretEncrypted,
        events,
        input.isActive ?? true,
        input.createdBy,
      ],
    );

    return {
      ...result.rows[0],
      secret: plainSecret,
    };
  }

  public static async updateWebhook(input: IUpdateWebhookInput): Promise<IWebhookDto | null> {
    if (input.name !== undefined && typeof input.name !== "string") {
      throw createHttpError(400, "Webhook name must be a string");
    }
    if (input.isActive !== undefined && typeof input.isActive !== "boolean") {
      throw createHttpError(400, "is_active must be a boolean");
    }

    const validatedUrl = input.url !== undefined
      ? (await validateWebhookUrlAsync(input.url)).normalizedUrl
      : undefined;
    const validatedEvents = input.events !== undefined
      ? normalizeWebhookEvents(input.events)
      : undefined;

    const existing = await this.getWebhookById(input.teamId, input.webhookId);
    if (!existing) {
      return null;
    }

    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    if (!nextName || nextName.length > 255) {
      throw createHttpError(400, "Webhook name is required and must be at most 255 characters");
    }

    const nextUrl = validatedUrl ?? existing.url;
    const nextEvents = validatedEvents ?? existing.events;

    const nextProjectId = input.projectId !== undefined ? input.projectId : existing.project_id;
    if (nextProjectId) {
      await assertProjectBelongsToTeam(nextProjectId, input.teamId);
    }

    const nextIsActive = input.isActive !== undefined ? input.isActive : existing.is_active;

    const result = await db.query(
      `UPDATE webhooks
       SET name = $3,
           url = $4,
           events = $5::TEXT[],
           project_id = $6::UUID,
           is_active = $7,
           updated_at = NOW()
       WHERE id = $1::UUID
         AND team_id = $2::UUID
       RETURNING id,
                 team_id,
                 organization_id,
                 project_id,
                 name,
                 url,
                 events,
                 is_active,
                 created_by,
                 created_at,
                 updated_at`,
      [input.webhookId, input.teamId, nextName, nextUrl, nextEvents, nextProjectId, nextIsActive],
    );

    return result.rows[0] || null;
  }

  public static async deleteWebhook(teamId: string, webhookId: string): Promise<boolean> {
    const result = await db.query(
      `DELETE FROM webhooks WHERE id = $1::UUID AND team_id = $2::UUID RETURNING id`,
      [webhookId, teamId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public static async rotateSecret(teamId: string, webhookId: string): Promise<{ id: string; secret: string } | null> {
    const plainSecret = EncryptionService.generateToken(32);
    const secretEncrypted = EncryptionService.encrypt(plainSecret);

    const result = await db.query(
      `UPDATE webhooks
       SET secret_encrypted = $3,
           updated_at = NOW()
       WHERE id = $1::UUID
         AND team_id = $2::UUID
       RETURNING id`,
      [webhookId, teamId, secretEncrypted],
    );

    if (!result.rows[0]) {
      return null;
    }

    return {
      id: result.rows[0].id,
      secret: plainSecret,
    };
  }

  public static async listDeliveries(
    teamId: string,
    webhookId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ total: number; data: IWebhookDeliveryDto[] } | null> {
    const webhook = await this.getWebhookById(teamId, webhookId);
    if (!webhook) {
      return null;
    }

    const safeLimit = Math.min(Math.max(1, limit), 100);
    const safeOffset = Math.max(0, offset);

    const [countRes, rowsRes] = await Promise.all([
      db.query(
        `SELECT COUNT(*)::INTEGER AS total FROM webhook_deliveries WHERE webhook_id = $1::UUID`,
        [webhookId],
      ),
      db.query(
        `SELECT id,
                webhook_id,
                event_id,
                event_type,
                payload,
                status,
                attempts,
                next_attempt_at,
                response_status,
                response_body_excerpt,
                error_message,
                delivered_at,
                created_at,
                updated_at
         FROM webhook_deliveries
         WHERE webhook_id = $1::UUID
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [webhookId, safeLimit, safeOffset],
      ),
    ]);

    return {
      total: countRes.rows[0]?.total ?? 0,
      data: rowsRes.rows,
    };
  }

  /**
   * Отправляет тестовое ping-событие напрямую и сохраняет результат в истории доставок.
   */
  public static async sendPing(
    teamId: string,
    webhookId: string,
    actor: IWebhookActor | null,
  ): Promise<IWebhookDeliveryDto | null> {
    const webhookRes = await db.query(
      `SELECT id, team_id, project_id, url, secret_encrypted
       FROM webhooks
       WHERE id = $1::UUID AND team_id = $2::UUID
       LIMIT 1`,
      [webhookId, teamId],
    );
    const [webhook] = webhookRes.rows;
    if (!webhook) {
      return null;
    }

    const eventId = crypto.randomUUID();
    const payload: IWebhookPayload = stripNulFromJson({
      event_id: eventId,
      event_type: WEBHOOK_EVENTS.WEBHOOK_PING,
      timestamp: new Date().toISOString(),
      team_id: teamId,
      project_id: webhook.project_id ?? null,
      actor,
      data: {
        webhook_id: webhook.id,
        zen: "Worklenz webhook ping",
      },
      changes: null,
    });

    const insertRes = await db.query(
      `INSERT INTO webhook_deliveries (
         webhook_id,
         event_id,
         event_type,
         payload,
         status,
         attempts,
         next_attempt_at
       )
       VALUES ($1::UUID, $2::UUID, $3, $4::JSONB, 'processing', 1, NOW())
       RETURNING id`,
      [webhook.id, eventId, WEBHOOK_EVENTS.WEBHOOK_PING, JSON.stringify(payload)],
    );
    const deliveryId: string = insertRes.rows[0].id;

    const attempt = await deliverWebhookRequest({
      deliveryId,
      eventType: WEBHOOK_EVENTS.WEBHOOK_PING,
      payload,
      url: webhook.url,
      secretEncrypted: webhook.secret_encrypted,
    });

    const updateRes = await db.query(
      `UPDATE webhook_deliveries
       SET status = $2,
           response_status = $3,
           response_body_excerpt = $4,
           error_message = $5,
           delivered_at = CASE WHEN $2 = 'delivered' THEN NOW() ELSE NULL END,
           updated_at = NOW()
       WHERE id = $1::UUID
       RETURNING id,
                 webhook_id,
                 event_id,
                 event_type,
                 payload,
                 status,
                 attempts,
                 next_attempt_at,
                 response_status,
                 response_body_excerpt,
                 error_message,
                 delivered_at,
                 created_at,
                 updated_at`,
      [
        deliveryId,
        attempt.success ? "delivered" : "failed",
        attempt.responseStatus,
        sanitizePgText(attempt.responseBodyExcerpt),
        sanitizePgText(attempt.errorMessage),
      ],
    );

    return updateRes.rows[0];
  }
}
