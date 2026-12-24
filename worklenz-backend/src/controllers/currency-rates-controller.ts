import https from "https";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";

/**
 * Exchange Rate Provider: currency-api (fawazahmed0)
 * Completely free, no API key, no rate limits.
 * Updates daily. Hosted on Cloudflare Pages.
 */

interface RatesCache {
  base: string;
  rates: Record<string, number>;
  date: string;
  fetchedAt: number;
}

// Cache for 1 hour — the API updates once daily so this is more than fresh enough
const CACHE_TTL_MS = 60 * 60 * 1000;
const cache: Map<string, RatesCache> = new Map();

// ISO 4217-style currency code — 3 uppercase letters. Anything else is rejected
// before it can reach the outbound fetch URL or become a cache key.
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

function evictExpiredCacheEntries(): void {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.fetchedAt >= CACHE_TTL_MS) {
      cache.delete(key);
    }
  }
}

// Upper bound for a single outbound request so an unreachable host cannot hang the API call
const FETCH_TIMEOUT_MS = 5000;

/** Raised when the currency provider is not configured or cannot be used; mapped to a clear 503. */
export class CurrencyRatesUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CurrencyRatesUnavailableError";
  }
}

function fetchFromUrl(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = https
      .get(url, { timeout: FETCH_TIMEOUT_MS }, (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => resolve(data));
      })
      .on("error", (err) => reject(err));
    request.on("timeout", () => {
      request.destroy(new Error(`Request timed out after ${FETCH_TIMEOUT_MS}ms`));
    });
  });
}

async function fetchRates(base: string): Promise<{ rates: Record<string, number>; date: string }> {
  const lowerBase = base.toLowerCase();

  const primaryBase  = process.env.CURRENCY_API_PRIMARY_URL;
  const fallbackBase = process.env.CURRENCY_API_FALLBACK_URL;

  if (!primaryBase) {
    throw new CurrencyRatesUnavailableError(
      "Currency rates API is not configured. Set CURRENCY_API_PRIMARY_URL (and optionally CURRENCY_API_FALLBACK_URL) in the backend environment."
    );
  }

  const primary  = `${primaryBase}/${lowerBase}.json`;
  const fallback = fallbackBase ? `${fallbackBase}/${lowerBase}.json` : null;

  let rawJson: string;
  try {
    rawJson = await fetchFromUrl(primary);
  } catch {
    // Primary failed — try mirror if configured
    if (!fallback) {
      throw new CurrencyRatesUnavailableError(
        "Currency rates API is unreachable and no fallback URL is configured (CURRENCY_API_FALLBACK_URL)."
      );
    }
    try {
      rawJson = await fetchFromUrl(fallback);
    } catch {
      throw new CurrencyRatesUnavailableError(
        "Currency rates API is unreachable: both the primary and the fallback providers failed."
      );
    }
  }

  let json: Record<string, unknown> & { date?: string };
  try {
    json = JSON.parse(rawJson);
  } catch {
    throw new CurrencyRatesUnavailableError("Currency rates API returned an invalid response.");
  }

  // Response shape: { date: "2026-07-27", "usd": { "eur": 0.877, ... } }
  const rates = json?.[lowerBase] as Record<string, number> | undefined;
  if (!rates || typeof rates !== "object") {
    throw new CurrencyRatesUnavailableError(
      `Currency rates API returned an unexpected response for base currency: ${base}`
    );
  }

  // Normalise all keys to uppercase to match our currency codes (USD, EUR, etc.)
  const normalisedRates: Record<string, number> = {};
  for (const [code, rate] of Object.entries(rates)) {
    normalisedRates[code.toUpperCase()] = rate as number;
  }

  return { rates: normalisedRates, date: json.date ?? "" };
}

export default class CurrencyRatesController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async getRates(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const base = ((req.query.base as string) || "USD").toUpperCase();

    if (!CURRENCY_CODE_PATTERN.test(base)) {
      return res.status(400).send(
        new ServerResponse(false, null, `Invalid currency code: ${base}`)
      );
    }

    evictExpiredCacheEntries();

    // Serve from cache if still fresh
    const cached = cache.get(base);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return res.status(200).send(
        new ServerResponse(true, {
          base,
          rates: cached.rates,
          date: cached.date,
          cached: true,
          fetched_at: new Date(cached.fetchedAt).toISOString(),
        })
      );
    }

    let fetched: { rates: Record<string, number>; date: string };
    try {
      fetched = await fetchRates(base);
    } catch (error) {
      if (error instanceof CurrencyRatesUnavailableError) {
        return res.status(503).send(new ServerResponse(false, null, error.message));
      }
      throw error;
    }
    const { rates, date } = fetched;

    cache.set(base, { base, rates, date, fetchedAt: Date.now() });

    return res.status(200).send(
      new ServerResponse(true, {
        base,
        rates,
        date,
        cached: false,
        fetched_at: new Date().toISOString(),
      })
    );
  }
}
