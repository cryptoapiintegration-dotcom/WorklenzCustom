import crypto from "crypto";

const SIGNATURE_PREFIX = "sha256=";

/**
 * Вычисляет HMAC-SHA256 подпись тела исходящего вебхука в формате `sha256=<hex>`.
 */
export function signWebhookPayload(rawBody: string | Buffer, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return `${SIGNATURE_PREFIX}${digest}`;
}

/**
 * Проверяет подпись вебхука в constant-time режиме.
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string | undefined,
): boolean {
  if (!signatureHeader || !secret || !signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return false;
  }

  const providedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) {
    return false;
  }

  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const providedBuf = Buffer.from(providedHex.toLowerCase(), "utf8");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
