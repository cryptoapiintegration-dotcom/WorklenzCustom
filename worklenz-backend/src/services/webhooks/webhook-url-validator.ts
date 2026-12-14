import dns from "dns";
import http from "http";
import https from "https";
import { isIP } from "net";
import createHttpError from "http-errors";
import {
  assertSafeExternalHost,
  isPrivateIPv4,
  isPrivateIPv6,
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
  rawUrl: unknown,
  allowLocalUrls = isWebhookLocalUrlsAllowed(),
): IValidatedWebhookTarget {
  if (rawUrl === undefined || rawUrl === null) {
    throw createHttpError(400, "Webhook URL is required");
  }
  if (typeof rawUrl !== "string") {
    throw createHttpError(400, "Webhook URL must be a string");
  }
  const trimmed = rawUrl.trim();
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

/**
 * Асинхронная проверка URL вебхука с DNS-резолвом (для сохранения подписки).
 */
export async function validateWebhookUrlAsync(
  rawUrl: unknown,
  allowLocalUrls = isWebhookLocalUrlsAllowed(),
): Promise<IValidatedWebhookTarget> {
  const target = validateWebhookUrl(rawUrl, allowLocalUrls);
  if (allowLocalUrls) {
    return target;
  }

  const parsed = new URL(target.normalizedUrl);
  const bareHost = parsed.hostname.replace(/\.+$/, "").replace(/^\[|\]$/g, "");
  if (isIP(bareHost) !== 0) {
    return target;
  }

  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw createHttpError(400, "Could not resolve webhook hostname");
  }

  if (!addresses.length || addresses.some(({ address }) =>
    isIP(address) === 6 ? isPrivateIPv6(address) : isPrivateIPv4(address))) {
    throw createHttpError(400, "Webhook URL resolves to a disallowed address");
  }

  return target;
}
