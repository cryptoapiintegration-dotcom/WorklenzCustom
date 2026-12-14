import axios from "axios";
import db from "../../config/db";
import { log_error } from "../../shared/utils";
import { EncryptionService } from "../encryption.service";
import { signWebhookPayload } from "./webhook-signature";
import { validateWebhookUrl } from "./webhook-url-validator";
import { IWebhookPayload, WEBHOOK_EVENTS } from "./webhook-events";

export const WEBHOOK_MAX_ATTEMPTS = 5;
export const WEBHOOK_STALE_PROCESSING_MINUTES = 10;
export const WEBHOOK_HTTP_TIMEOUT_MS = 10_000;
export const WEBHOOK_MAX_RESPONSE_BYTES = 64 * 1024;
export const WEBHOOK_MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024;
const MAX_EXCERPT_LENGTH = 1000;

export interface IWebhookDeliveryAttemptResult {
  success: boolean;
  responseStatus: number | null;
  responseBodyExcerpt: string | null;
  errorMessage: string | null;
}

export interface IClaimedWebhookDelivery {
  id: string;
  webhook_id: string;
  event_id: string;
  event_type: string;
  payload: IWebhookPayload;
  attempts: number;
  url: string;
  secret_encrypted: string;
  is_active: boolean;
}

export function sanitizePgText(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  return value.replace(/\0/g, "");
}

function truncateExcerpt(raw: unknown): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const text = (typeof raw === "string" ? raw : JSON.stringify(raw)).replace(/\0/g, "");
  if (!text) {
    return null;
  }
  return text.length > MAX_EXCERPT_LENGTH ? text.slice(0, MAX_EXCERPT_LENGTH) : text;
}

/**
 * Выполняет один HTTP POST запрос доставки вебхука с HMAC-подписью и SSRF-проверкой.
 */
export async function deliverWebhookRequest(params: {
  deliveryId: string;
  eventType: string;
  payload: IWebhookPayload;
  url: string;
  secretEncrypted: string;
}): Promise<IWebhookDeliveryAttemptResult> {
  try {
    const target = validateWebhookUrl(params.url);
    const secret = EncryptionService.decrypt(params.secretEncrypted);
    const rawBody = JSON.stringify(params.payload);
    const signature = signWebhookPayload(rawBody, secret);

    const response = await axios.post(target.normalizedUrl, rawBody, {
      timeout: WEBHOOK_HTTP_TIMEOUT_MS,
      signal: AbortSignal.timeout(WEBHOOK_HTTP_TIMEOUT_MS),
      maxRedirects: 0,
      proxy: false,
      responseType: "text",
      transformResponse: [(d: unknown) => d],
      maxContentLength: WEBHOOK_MAX_RESPONSE_BYTES,
      maxBodyLength: WEBHOOK_MAX_REQUEST_BODY_BYTES,
      httpAgent: target.httpAgent,
      httpsAgent: target.httpsAgent,
      validateStatus: () => true,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Worklenz-Webhooks/1.0",
        "X-Worklenz-Signature-256": signature,
        "X-Worklenz-Event": params.eventType,
        "X-Worklenz-Delivery-Id": params.deliveryId,
        "X-Worklenz-Timestamp": params.payload.timestamp,
      },
    });

    const responseBodyExcerpt = truncateExcerpt(response.data);
    if (response.status >= 200 && response.status < 300) {
      return {
        success: true,
        responseStatus: response.status,
        responseBodyExcerpt,
        errorMessage: null,
      };
    }

    return {
      success: false,
      responseStatus: response.status,
      responseBodyExcerpt,
      errorMessage: `Webhook endpoint responded with HTTP ${response.status}`,
    };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const cleanMessage = sanitizePgText(rawMessage) ?? "";
    return {
      success: false,
      responseStatus: null,
      responseBodyExcerpt: null,
      errorMessage: cleanMessage.slice(0, MAX_EXCERPT_LENGTH),
    };
  }
}

export class WebhookDeliveryWorker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private staleRecoveryTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopping = false;
  private readonly intervalMs = 2000;
  private readonly staleRecoveryIntervalMs = 60_000;

  public start(): void {
    if (this.timer) return;
    this.stopping = false;
    void this.recoverStale();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.staleRecoveryTimer = setInterval(() => {
      if (!this.stopping) {
        void this.recoverStale();
      }
    }, this.staleRecoveryIntervalMs);
  }

  public stop(): void {
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.staleRecoveryTimer) {
      clearInterval(this.staleRecoveryTimer);
      this.staleRecoveryTimer = null;
    }
  }

  public async recoverStale(): Promise<void> {
    try {
      await db.query(
        `UPDATE webhook_deliveries
         SET status = CASE
               WHEN attempts >= $2 OR event_type = $3 THEN 'failed'
               ELSE 'pending'
             END,
             error_message = CASE
               WHEN (attempts >= $2 OR event_type = $3) AND error_message IS NULL
                 THEN 'Delivery timed out while processing'
               ELSE error_message
             END,
             updated_at = NOW()
         WHERE status = 'processing'
           AND updated_at < NOW() - ($1 || ' minutes')::INTERVAL`,
        [WEBHOOK_STALE_PROCESSING_MINUTES, WEBHOOK_MAX_ATTEMPTS, WEBHOOK_EVENTS.WEBHOOK_PING],
      );
    } catch (error) {
      log_error(error);
    }
  }

  public async claim(): Promise<IClaimedWebhookDelivery | null> {
    const result = await db.query(
      `WITH next_delivery AS (
         SELECT id
         FROM webhook_deliveries
         WHERE status = 'pending'
           AND next_attempt_at <= NOW()
         ORDER BY next_attempt_at ASC, created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE webhook_deliveries d
       SET status = 'processing',
           attempts = d.attempts + 1,
           updated_at = NOW()
       FROM next_delivery, webhooks w
       WHERE d.id = next_delivery.id
         AND w.id = d.webhook_id
       RETURNING d.id,
                 d.webhook_id,
                 d.event_id,
                 d.event_type,
                 d.payload,
                 d.attempts,
                 w.url,
                 w.secret_encrypted,
                 w.is_active`,
    );
    return result.rows[0] || null;
  }

  public async processDelivery(delivery: IClaimedWebhookDelivery): Promise<void> {
    if (!delivery.is_active && delivery.event_type !== WEBHOOK_EVENTS.WEBHOOK_PING) {
      await db.query(
        `UPDATE webhook_deliveries
         SET status = 'failed',
             error_message = 'Webhook subscription is inactive',
             updated_at = NOW()
         WHERE id = $1`,
        [delivery.id],
      );
      return;
    }

    const attempt = await deliverWebhookRequest({
      deliveryId: delivery.id,
      eventType: delivery.event_type,
      payload: delivery.payload,
      url: delivery.url,
      secretEncrypted: delivery.secret_encrypted,
    });

    const cleanExcerpt = sanitizePgText(attempt.responseBodyExcerpt);
    const cleanError = sanitizePgText(attempt.errorMessage);

    if (attempt.success) {
      await db.query(
        `UPDATE webhook_deliveries
         SET status = 'delivered',
             response_status = $2,
             response_body_excerpt = $3,
             error_message = NULL,
             delivered_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [delivery.id, attempt.responseStatus, cleanExcerpt],
      );
      return;
    }

    const isFinal = delivery.attempts >= WEBHOOK_MAX_ATTEMPTS;
    const backoffSeconds = String(30 * 2 ** (delivery.attempts - 1));
    await db.query(
      `UPDATE webhook_deliveries
       SET status = $2,
           response_status = $3,
           response_body_excerpt = $4,
           error_message = $5,
           next_attempt_at = NOW() + ($6 || ' seconds')::INTERVAL,
           updated_at = NOW()
       WHERE id = $1`,
      [
        delivery.id,
        isFinal ? "failed" : "pending",
        attempt.responseStatus,
        cleanExcerpt,
        cleanError,
        backoffSeconds,
      ],
    );
  }

  public async tick(): Promise<void> {
    if (this.running || this.stopping) return;
    this.running = true;
    try {
      for (let i = 0; i < 20; i++) {
        if (this.stopping) break;
        const delivery = await this.claim();
        if (!delivery) break;
        try {
          await this.processDelivery(delivery);
        } catch (itemError) {
          log_error(itemError);
          try {
            const isFinal = delivery.attempts >= WEBHOOK_MAX_ATTEMPTS
              || delivery.event_type === WEBHOOK_EVENTS.WEBHOOK_PING;
            const backoffSeconds = String(30 * 2 ** Math.max(0, delivery.attempts - 1));
            const rawErr = itemError instanceof Error ? itemError.message : String(itemError);
            const safeErr = (sanitizePgText(rawErr) ?? "Delivery processing failed").slice(0, MAX_EXCERPT_LENGTH);
            await db.query(
              `UPDATE webhook_deliveries
               SET status = $2,
                   error_message = $3,
                   next_attempt_at = NOW() + ($4 || ' seconds')::INTERVAL,
                   updated_at = NOW()
               WHERE id = $1`,
              [delivery.id, isFinal ? "failed" : "pending", safeErr, backoffSeconds],
            );
          } catch (fallbackError) {
            log_error(fallbackError);
          }
        }
      }
    } catch (error) {
      log_error(error);
    } finally {
      this.running = false;
    }
  }
}

export default new WebhookDeliveryWorker();
