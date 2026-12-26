import { Request } from "express";
import { Client, Issuer, Strategy as OpenIdStrategy, StrategyVerifyCallbackReq, TokenSet, custom, errors, generators } from "openid-client";
import db from "../../config/db";
import { sendWelcomeEmail } from "../../shared/email-templates";
import { getOidcConfig, IOidcConfig } from "../../shared/oidc-config";
import { takeOidcContext } from "../../shared/oidc-context";
import { isPublicSignupDisabled } from "../../shared/public-config";
import { getBlockedSignupEmailMessage, isSignupEmailDomainBlocked } from "../../shared/signup-email-domain-policy";
import { log_error } from "../../shared/utils";

export const OIDC_STRATEGY_NAME = "oidc";

/** Session key owned by openid-client (state, nonce, PKCE code_verifier). */
const OPENID_CLIENT_SESSION_KEY = "oidc";

export const OIDC_ERROR = {
  UNAVAILABLE: "oidc_unavailable",
  FAILED: "oidc_failed",
  STATE_MISMATCH: "oidc_state_mismatch",
  ACCESS_DENIED: "oidc_access_denied",
  UNVERIFIED_EMAIL: "oidc_unverified_email",
  MISSING_EMAIL: "oidc_missing_email",
  SIGNUP_DISABLED: "oidc_signup_disabled",
  SIGNUP_BLOCKED: "oidc_signup_blocked",
  ACCOUNT_UNAVAILABLE: "oidc_account_unavailable",
  INVALID_INVITATION: "oidc_invalid_invitation",
} as const;

const DEFAULT_CLIENT_TTL_MS = 60 * 60 * 1000;
const DEFAULT_DISCOVERY_BACKOFF_MS = 5 * 1000;
const HTTP_TIMEOUT_MS = 10 * 1000;
const CLOCK_TOLERANCE_SECONDS = 5;

export class OidcUnavailableError extends Error {
  constructor(message = "OIDC provider is unavailable") {
    super(message);
    this.name = "OidcUnavailableError";
  }
}

export interface IOidcClientProvider {
  getClient(): Promise<Client>;
}

export interface IOidcClientProviderOptions {
  /** How long a discovered client is reused. */
  ttlMs?: number;
  /** After a failed discovery, further requests fail fast for this long instead of hitting the IdP again. */
  failureBackoffMs?: number;
  now?: () => number;
  discover?: (config: IOidcConfig) => Promise<Client>;
  getConfig?: () => IOidcConfig | null;
}

const stripTrailingSlashes = (value: string): string => value.replace(/\/+$/, "");

const discoverClient = async (config: IOidcConfig): Promise<Client> => {
  custom.setHttpOptionsDefaults({ timeout: HTTP_TIMEOUT_MS });
  const issuer = await Issuer.discover(config.issuerUrl);
  // OIDC Discovery: the issuer in the metadata must be the URL it was fetched from.
  if (stripTrailingSlashes(issuer.metadata.issuer) !== stripTrailingSlashes(config.issuerUrl)) {
    throw new Error("OIDC discovery issuer does not match OIDC_ISSUER_URL");
  }
  const client = new issuer.Client({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uris: [config.callbackUrl],
    response_types: ["code"],
  });
  client[custom.clock_tolerance] = CLOCK_TOLERANCE_SECONDS;
  return client;
};

/**
 * Lazily discovers the issuer on the first request (never at import or startup) and caches the
 * resulting client. A failed discovery is logged and is never cached as a result: callers get an
 * OidcUnavailableError, and discovery is retried once the short backoff has passed.
 */
export const createOidcClientProvider = (options: IOidcClientProviderOptions = {}): IOidcClientProvider => {
  const ttlMs = options.ttlMs ?? DEFAULT_CLIENT_TTL_MS;
  const failureBackoffMs = options.failureBackoffMs ?? DEFAULT_DISCOVERY_BACKOFF_MS;
  const now = options.now ?? Date.now;
  const discover = options.discover ?? discoverClient;
  const getConfig = options.getConfig ?? getOidcConfig;

  let cached: { client: Client; expiresAt: number; cacheKey: string } | null = null;
  let inFlight: Promise<Client> | null = null;
  let lastFailureAt: number | null = null;

  return {
    async getClient(): Promise<Client> {
      const config = getConfig();
      if (!config) throw new OidcUnavailableError("OIDC is not configured");

      const cacheKey = [config.issuerUrl, config.clientId, config.clientSecret, config.callbackUrl].join("\n");
      if (cached && cached.cacheKey === cacheKey && cached.expiresAt > now()) return cached.client;
      if (inFlight) return inFlight;
      if (lastFailureAt !== null && now() - lastFailureAt < failureBackoffMs) {
        throw new OidcUnavailableError("OIDC discovery failed recently");
      }

      inFlight = (async () => {
        try {
          const client = await discover(config);
          cached = { client, expiresAt: now() + ttlMs, cacheKey };
          lastFailureAt = null;
          return client;
        } catch (error: any) {
          lastFailureAt = now();
          // Message only: never log the error object, it may carry response bodies.
          log_error(`[OIDC] discovery failed: ${error?.message || String(error)}`);
          throw new OidcUnavailableError();
        } finally {
          inFlight = null;
        }
      })();
      return inFlight;
    },
  };
};

const defaultClientProvider = createOidcClientProvider();

/** Maps a library/verify error to a stable, non-revealing error code. */
export const classifyOidcError = (error: any): string => {
  if (error instanceof OidcUnavailableError) return OIDC_ERROR.UNAVAILABLE;
  if (error instanceof errors.OPError) {
    return error.error === "access_denied" ? OIDC_ERROR.ACCESS_DENIED : OIDC_ERROR.FAILED;
  }
  const message = String(error?.message || "");
  if (error instanceof errors.RPError) {
    return /\bstate\b/i.test(message) ? OIDC_ERROR.STATE_MISMATCH : OIDC_ERROR.FAILED;
  }
  if (message.startsWith("did not find expected authorization request details in session")) {
    return OIDC_ERROR.STATE_MISMATCH;
  }
  return OIDC_ERROR.FAILED;
};

const buildDisplayName = (claims: Record<string, any>, email: string): string => {
  const candidates = [claims.name, claims.preferred_username];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return email.split("@")[0] || email;
};

type OidcDone = (error: any, user?: any, info?: any) => void;

/**
 * Passport verify step. Runs after openid-client validated state, nonce, PKCE and the id_token.
 * It runs before req.logIn (which regenerates the session), so the invitation context is read here.
 */
export async function handleOidcLogin(req: Request, tokenset: TokenSet, done: OidcDone, client?: Client) {
  const context = takeOidcContext(req.session as unknown as Record<string, any>);
  try {
    const claims = tokenset.claims() as Record<string, any>;
    let email: unknown = claims.email;
    let emailVerified: unknown = claims.email_verified;

    // Some IdPs (Zitadel by default) leave email claims out of the id_token. Ask /userinfo only then.
    const hasEmail = typeof email === "string" && email.trim() !== "";
    if ((!hasEmail || emailVerified === undefined) && client?.issuer.userinfo_endpoint && tokenset.access_token) {
      const userinfo = (await client.userinfo(tokenset)) as Record<string, any>;
      if (typeof userinfo.sub !== "string" || userinfo.sub !== claims.sub) {
        return done(null, false, { code: OIDC_ERROR.FAILED });
      }
      if (emailVerified === undefined) {
        // the email and its verification flag must describe the same address
        if (hasEmail && typeof userinfo.email === "string" && userinfo.email.trim().toLowerCase() !== (email as string).trim().toLowerCase()) {
          return done(null, false, { code: OIDC_ERROR.FAILED });
        }
        emailVerified = userinfo.email_verified;
      }
      if (!hasEmail) email = userinfo.email;
      for (const key of ["name", "preferred_username", "picture"]) {
        if (claims[key] === undefined && userinfo[key] !== undefined) claims[key] = userinfo[key];
      }
    }

    if (emailVerified !== true) {
      return done(null, false, { code: OIDC_ERROR.UNVERIFIED_EMAIL });
    }
    const normalizedEmail = typeof email === "string" ? email.trim() : "";
    if (!normalizedEmail) {
      return done(null, false, { code: OIDC_ERROR.MISSING_EMAIL });
    }

    const existing = await db.query(
      `SELECT id, google_id, name, email, active_team
       FROM users
       WHERE LOWER(email) = LOWER(TRIM($1))
         AND is_deleted = FALSE;`,
      [normalizedEmail]
    );

    if (existing.rowCount) {
      const [user] = existing.rows;
      try {
        await db.query("SELECT set_active_team($1, $2);", [user.id || null, context.team || null]);
      } catch (error) {
        log_error(error, user);
      }
      return done(null, user, { returnTo: context.returnTo });
    }

    // Suspended accounts must only be restored through a support-led review.
    const deleted = await db.query(
      "SELECT id, email FROM users WHERE LOWER(email) = LOWER(TRIM($1)) AND is_deleted = TRUE;",
      [normalizedEmail]
    );
    if (deleted.rowCount) {
      return done(null, false, { code: OIDC_ERROR.ACCOUNT_UNAVAILABLE });
    }

    // Invitations do not bypass the flag.
    if (isPublicSignupDisabled()) {
      return done(null, false, { code: OIDC_ERROR.SIGNUP_DISABLED });
    }

    if (await isSignupEmailDomainBlocked(normalizedEmail)) {
      return done(null, false, { code: OIDC_ERROR.SIGNUP_BLOCKED, message: getBlockedSignupEmailMessage(req.headers["accept-language"]) });
    }

    const displayName = buildDisplayName(claims, normalizedEmail);
    const body: Record<string, unknown> = {
      id: null, // keeps users.google_id NULL
      displayName,
      email: normalizedEmail,
      // An invitation claim needs both ids; a lone one would make registration fail.
      team: context.team && context.teamMember ? context.team : null,
      member_id: context.team && context.teamMember ? context.teamMember : null,
    };
    if (typeof claims.picture === "string") body.picture = claims.picture;

    const registered = await db.query("SELECT register_google_user($1) AS user;", [JSON.stringify(body)]);
    const [data] = registered.rows;

    sendWelcomeEmail(data.user.email, displayName);
    return done(null, data.user, { returnTo: context.returnTo });
  } catch (error: any) {
    const message = String(error?.message || "");
    if (message.includes("ERROR_SIGNUP_EMAIL_DOMAIN_BLOCKED")) {
      return done(null, false, { code: OIDC_ERROR.SIGNUP_BLOCKED });
    }
    if (message.includes("ERROR_INVALID_JOINING_EMAIL")) {
      return done(null, false, { code: OIDC_ERROR.INVALID_INVITATION });
    }
    log_error(error);
    return done(error);
  }
}

export type OidcPhase = "start" | "callback";

export interface IOidcStrategyOptions {
  provider?: IOidcClientProvider;
  getConfig?: () => IOidcConfig | null;
  verify?: (req: Request, tokenset: TokenSet, done: OidcDone, client?: Client) => void | Promise<void>;
}

/**
 * Passport strategy that wraps openid-client's Strategy but obtains the Client lazily, on the first
 * authentication request, because constructing openid-client's Strategy needs an already discovered
 * client and the app must start (and import) without the IdP being reachable.
 *
 * authenticate() options: `{ phase: "start" | "callback" }`.
 */
export class OidcLazyStrategy {
  readonly name = OIDC_STRATEGY_NAME;

  private readonly provider: IOidcClientProvider;
  private readonly getConfig: () => IOidcConfig | null;
  private readonly verify: NonNullable<IOidcStrategyOptions["verify"]>;

  // Per-request hooks that Passport assigns on the strategy instance it creates for each request.
  success!: (user: any, info?: any) => void;
  fail!: (challenge?: any, status?: number) => void;
  redirect!: (url: string, status?: number) => void;
  error!: (err: Error) => void;

  constructor(options: IOidcStrategyOptions = {}) {
    this.provider = options.provider ?? defaultClientProvider;
    this.getConfig = options.getConfig ?? getOidcConfig;
    this.verify = options.verify ?? handleOidcLogin;
  }

  authenticate(req: Request, options?: { phase?: OidcPhase }): void {
    void this.run(req, options?.phase === "callback" ? "callback" : "start").catch((error) => {
      this.fail({ code: classifyOidcError(error) });
    });
  }

  private async run(req: Request, phase: OidcPhase): Promise<void> {
    const config = this.getConfig();
    if (!config) throw new OidcUnavailableError("OIDC is not configured");

    let client: Client;
    try {
      client = await this.provider.getClient();
    } catch (error) {
      this.fail({ code: classifyOidcError(error) });
      return;
    }

    const scopes = new Set(config.scopes.split(/\s+/).filter(Boolean));
    scopes.add("openid");

    const verify: StrategyVerifyCallbackReq<any> = (request, tokenset, done) => {
      void Promise.resolve(this.verify(request as unknown as Request, tokenset, done, client)).catch((error) => done(error));
    };

    const inner = new OpenIdStrategy(
      {
        client,
        params: { scope: [...scopes].join(" "), redirect_uri: config.callbackUrl, response_type: "code" },
        passReqToCallback: true,
        usePKCE: "S256",
        sessionKey: OPENID_CLIENT_SESSION_KEY,
      },
      verify
    );

    const strategy = inner as any;
    strategy.success = (user: any, info?: any) => this.success(user, info);
    strategy.redirect = (url: string, status?: number) => this.redirect(url, status);
    strategy.pass = () => this.fail({ code: OIDC_ERROR.FAILED });
    strategy.fail = (challenge?: any) => this.fail({ code: challenge?.code ?? classifyOidcError(challenge) });
    strategy.error = (error: Error) => {
      if (!(error instanceof OidcUnavailableError)) {
        // Class and message only: never the whole error, it may contain token material.
        log_error(`[OIDC] authentication error: ${error?.name}: ${error?.message}`);
      }
      this.fail({ code: classifyOidcError(error) });
    };

    if (phase === "start") {
      // The library treats any request carrying authorization-response parameters as the callback, so
      // hand it a request without a query string: a stray ?state= on the login link must not skip PKCE.
      const startRequest = Object.create(req, { url: { value: "/" }, method: { value: "GET" } });
      strategy.authenticate(startRequest, { nonce: generators.nonce() });
      return;
    }

    const callbackParams = Object.keys(client.callbackParams(req as any));
    if (!callbackParams.length || (callbackParams.length === 1 && callbackParams[0] === "iss")) {
      // Without response parameters openid-client would start a brand new login instead of finishing one.
      this.fail({ code: OIDC_ERROR.FAILED });
      return;
    }
    strategy.authenticate(req, {});
  }
}

/** Creates the strategy that src/passport/index.ts registers (only when OIDC is configured). */
export const createOidcStrategy = (options?: IOidcStrategyOptions): OidcLazyStrategy => new OidcLazyStrategy(options);
