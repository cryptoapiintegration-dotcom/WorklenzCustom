import http from "http";
import https from "https";
import createHttpError from "http-errors";
import {
  assertSafeExternalHost,
  publicHttpAgent,
  publicHttpsAgent,
} from "../../shared/ssrf-guard";

export interface IValidatedWebhookTarget {
  normalizedUrl: string;
  httpAgent?: http.Agent;
  httpsAgent?: https.Agent;
}

export function isWebhookLocalUrlsAllowed(): boolean {
  return process.env.WEBHOOK_ALLOW_LOCAL_URLS === "true";
}

/**
 * Проверяет URL исходящего вебхука на корректность схемы и отсутствие SSRF-угроз.
 * При WEBHOOK_ALLOW_LOCAL_URLS=true разрешает локальные и приватные адреса для локальной среды.
 */
export function validateWebhookUrl(
  rawUrl: string | undefined | null,
  allowLocalUrls = isWebhookLocalUrlsAllowed(),
): IValidatedWebhookTarget {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) {
    throw createHttpError(400, "Webhook URL is required");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw createHttpError(400, "Invalid webhook URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw createHttpError(400, "Webhook URL must use http or https");
  }

  if (parsed.username || parsed.password) {
    throw createHttpError(400, "Webhook URL must not contain credentials");
  }

  if (!parsed.hostname) {
    throw createHttpError(400, "Webhook URL must contain a valid hostname");
  }

  if (!allowLocalUrls) {
    assertSafeExternalHost(parsed.toString());
    return {
      normalizedUrl: parsed.toString(),
      httpAgent: publicHttpAgent,
      httpsAgent: publicHttpsAgent,
    };
  }

  return {
    normalizedUrl: parsed.toString(),
  };
}
