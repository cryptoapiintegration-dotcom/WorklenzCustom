import axios, { AxiosRequestConfig } from "axios";

const DEFAULT_RATE_LIMIT_RETRIES = 5;
const MAX_RETRY_AFTER_MS = 60_000;

export function parseRetryAfterMs(headerValue: unknown): number | null {
  if (headerValue === undefined || headerValue === null) return null;
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.min(Math.round(raw * 1000), MAX_RETRY_AFTER_MS);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS);
  }

  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = Math.max(0, dateMs - Date.now());
    return Math.min(delta, MAX_RETRY_AFTER_MS);
  }
  return null;
}

export async function getWithRetries<T>(
  config: AxiosRequestConfig,
  retries = 2,
  backoffMs = 500,
  rateLimitRetries = DEFAULT_RATE_LIMIT_RETRIES
): Promise<T> {
  let attempt = 0;
  let rateLimitAttempt = 0;
  while (true) {
    try {
      const { data } = await axios(config);
      return data as T;
    } catch (err: any) {
      const status = err?.response?.status;
      if (status === 429) {
        if (rateLimitAttempt >= rateLimitRetries) {
          throw err;
        }
        const headers = err?.response?.headers || {};
        const retryAfterHeader =
          headers["retry-after"] ?? headers["Retry-After"];
        const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
        const delay =
          retryAfterMs !== null
            ? retryAfterMs
            : backoffMs * Math.pow(2, rateLimitAttempt);
        await new Promise((res) => setTimeout(res, delay));
        rateLimitAttempt += 1;
        continue;
      }

      if (attempt >= retries || (status && status < 500)) {
        throw err;
      }
      const delay = backoffMs * Math.pow(2, attempt);
      await new Promise((res) => setTimeout(res, delay));
      attempt += 1;
    }
  }
}
