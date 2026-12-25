import { createHash, timingSafeEqual } from "crypto";
import { NextFunction, Request, RequestHandler, Response } from "express";
import rateLimit from "express-rate-limit";
import { ServerResponse } from "../models/server-response";
import { readBearerToken } from "../mcp/tokens";

export const PROVISIONING_API_KEY_ENV = "WORKLENZ_PROVISIONING_API_KEY";
export const PROVISIONING_RATE_LIMIT_ENV = "WORKLENZ_PROVISIONING_RATE_LIMIT_PER_MINUTE";
export const DEFAULT_PROVISIONING_RATE_LIMIT_PER_MINUTE = 30;

const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();

const configuredKey = (): string => (process.env[PROVISIONING_API_KEY_ENV] ?? "").trim();

/**
 * The primary credential is `Authorization: Bearer <key>`; `X-Provisioning-Key: <key>` is accepted as an
 * alternative for clients that cannot send a Bearer header. The Bearer header wins when both are present.
 */
export const readProvisioningKey = (req: Request): string | null => {
  const bearer = readBearerToken(req.headers.authorization);
  if (bearer) return bearer;
  const header = req.headers["x-provisioning-key"];
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

/** Compares fixed-length digests so neither the key length nor its content leaks through timing. */
export const isProvisioningKeyValid = (provided: string, expected: string): boolean =>
  timingSafeEqual(sha256(provided), sha256(expected));

const deny = (res: Response, status: number, message: string): Response =>
  res.status(status).send(new ServerResponse(false, null, message));

/**
 * Disables the whole prefix (503) while the key is not configured. Runs before everything else on the
 * prefix, including the rate limiter, so a disabled deployment answers the same way to every request.
 */
export const provisioningAvailability: RequestHandler = (_req, res, next) => {
  if (!configuredKey()) return deny(res, 503, "The provisioning API is disabled on this server.");
  return next();
};

/**
 * Authenticates the master key. Neither the provided nor the configured key is ever logged or echoed back,
 * and failures do not say which part of the credential was wrong.
 */
export const provisioningMasterKeyAuth: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const expected = configuredKey();
  if (!expected) return deny(res, 503, "The provisioning API is disabled on this server.");

  const provided = readProvisioningKey(req);
  if (!provided || !isProvisioningKeyValid(provided, expected)) {
    return deny(res, 401, "Invalid or missing provisioning key.");
  }
  return next();
};

const readRateLimit = (): number => {
  const parsed = Number.parseInt(process.env[PROVISIONING_RATE_LIMIT_ENV] ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_PROVISIONING_RATE_LIMIT_PER_MINUTE;
};

/** Per-IP limit for the provisioning prefix. Failed authentication attempts count as well. */
export const createProvisioningRateLimiter = (max: number = readRateLimit()): RequestHandler =>
  rateLimit({
    windowMs: 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.ip || "unknown",
    message: new ServerResponse(false, null, "Too many provisioning requests. Please try again later."),
  });
