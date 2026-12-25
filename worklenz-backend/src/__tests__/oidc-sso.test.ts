/**
 * OIDC SSO: lazy discovery strategy, /secure/oidc routes and the public config.
 * A real in-process mock IdP (src/test-support/mock-oidc-idp.ts) plays the provider; db is mocked.
 */
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../shared/email-templates", () => ({ sendWelcomeEmail: jest.fn() }));
jest.mock("../shared/signup-email-domain-policy", () => ({
  isSignupEmailDomainBlocked: jest.fn(),
  getBlockedSignupEmailMessage: jest.fn(() => "blocked"),
}));
jest.mock("../controllers/clients-controller", () => ({ __esModule: true, default: { addSubscriber: jest.fn() } }));
jest.mock("../controllers/slack-controller", () => ({ __esModule: true, default: { oauthCallback: jest.fn() } }));
jest.mock("../controllers/digest-preferences-controller", () => ({ __esModule: true, default: { unsubscribe: jest.fn() } }));

import express from "express";
import session from "express-session";
import fs from "fs";
import http from "http";
import path from "path";
import passport from "passport";
import { AddressInfo } from "net";

import db from "../config/db";
import { sendWelcomeEmail } from "../shared/email-templates";
import { isSignupEmailDomainBlocked } from "../shared/signup-email-domain-policy";
import { serialize } from "../passport/serialize";
import { createOidcClientProvider, createOidcStrategy, OIDC_STRATEGY_NAME } from "../passport/passport-strategies/passport-oidc";
import { createOidcCallbackHandler, createOidcStartHandler } from "../routes/auth/oidc-routes";
import public_router from "../routes/public";
import publicConfigRouter from "../routes/public-config-router";
import { getPublicConfig, isPublicSignupDisabled } from "../shared/public-config";
import { buildOidcContext, resolveReturnTo, sanitizeReturnTo } from "../shared/oidc-context";
import { MockOidcIdp } from "../test-support/mock-oidc-idp";

jest.setTimeout(30_000);

const query = db.query as jest.Mock;

const FRONTEND = "http://frontend.test";
const SUCCESS_REDIRECT = `${FRONTEND}/auth/authenticating`;
const FAILURE_REDIRECT = `${FRONTEND}/auth/login`;
const TEAM_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";

const OIDC_ENV_KEYS = [
  "OIDC_ISSUER_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_CALLBACK_URL", "OIDC_SCOPES", "OIDC_PROVIDER_LABEL",
  "WORKLENZ_DISABLE_PUBLIC_SIGNUP", "LOGIN_SUCCESS_REDIRECT", "LOGIN_FAILURE_REDIRECT",
];
const savedEnv: Record<string, string | undefined> = {};

interface IResponse { status: number; headers: http.IncomingHttpHeaders; body: string }

/** Minimal HTTP client with a cookie jar that never follows redirects. A fresh connection per request avoids
 * ECONNRESET from reusing a keep-alive socket the server has already closed after a slow step. */
class Client {
  cookies: Record<string, string> = {};
  constructor(private readonly origin: string) {}

  get sessionCookie(): string | undefined {
    return this.cookies["connect.sid"];
  }

  request(target: string): Promise<IResponse> {
    const url = new URL(target, this.origin);
    const cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    return new Promise((resolve, reject) => {
      const req = http.request(url, { method: "GET", agent: false, headers: cookie ? { cookie, connection: "close" } : { connection: "close" } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          for (const line of res.headers["set-cookie"] || []) {
            const [pair] = line.split(";");
            const index = pair.indexOf("=");
            this.cookies[pair.slice(0, index)] = pair.slice(index + 1);
          }
          resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") });
        });
      });
      req.on("error", reject);
      req.end();
    });
  }
}

let idp: MockOidcIdp;
let appServer: http.Server;
let appOrigin: string;
let store: session.MemoryStore;
let strategyDeps: { now: () => number };
let clock: number;

const buildApp = () => {
  const app = express();
  store = new session.MemoryStore();
  app.use(session({ secret: "test-secret", resave: false, saveUninitialized: true, store }));
  app.use(passport.initialize());
  app.use(passport.session());
  app.get("/secure/oidc", createOidcStartHandler());
  app.get("/secure/oidc/callback", createOidcCallbackHandler({ onLoginSuccess: loginSuccess }));
  app.get("/whoami", (req, res) => res.json({ user: (req as any).user || null }));
  app.use("/api/v1/public", publicConfigRouter);
  app.use("/public", public_router);
  return app;
};

const loginSuccess = jest.fn();

const configureEnv = (overrides: Record<string, string | undefined> = {}) => {
  const env: Record<string, string | undefined> = {
    OIDC_ISSUER_URL: idp.issuer,
    OIDC_CLIENT_ID: MockOidcIdp.clientId,
    OIDC_CLIENT_SECRET: MockOidcIdp.clientSecret,
    OIDC_CALLBACK_URL: `${appOrigin}/secure/oidc/callback`,
    LOGIN_SUCCESS_REDIRECT: SUCCESS_REDIRECT,
    LOGIN_FAILURE_REDIRECT: FAILURE_REDIRECT,
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

const registerStrategy = (provider = createOidcClientProvider({ failureBackoffMs: 0 })) => {
  (passport as any).unuse(OIDC_STRATEGY_NAME);
  passport.use(OIDC_STRATEGY_NAME, createOidcStrategy({ provider }) as any);
};

/** Default DB behaviour: one existing user, no deleted accounts, registration returns a new user. */
const mockDb = (opts: { existingUser?: boolean; deletedUser?: boolean } = {}) => {
  const { existingUser = true, deletedUser = false } = opts;
  query.mockImplementation(async (sql: string) => {
    if (sql.includes("is_deleted = FALSE")) {
      return existingUser
        ? { rowCount: 1, rows: [{ id: "user-1", google_id: null, name: "Person", email: "person@example.com", active_team: "old-team" }] }
        : { rowCount: 0, rows: [] };
    }
    if (sql.includes("is_deleted = TRUE")) {
      return deletedUser ? { rowCount: 1, rows: [{ id: "deleted-1" }] } : { rowCount: 0, rows: [] };
    }
    if (sql.includes("set_active_team")) return { rowCount: 1, rows: [] };
    if (sql.includes("register_google_user")) return { rowCount: 1, rows: [{ user: { id: "new-user", email: "person@example.com" } }] };
    throw new Error(`unexpected SQL in test: ${sql}`);
  });
};

const sqlCalls = (needle: string) => query.mock.calls.filter(([sql]) => String(sql).includes(needle));

/** Runs start -> IdP authorize -> callback. `mutateCallback` may alter the callback URL (e.g. the state). */
const runLogin = async (client: Client, startQuery = "", mutateCallback?: (url: URL) => void) => {
  const start = await client.request(`/secure/oidc${startQuery}`);
  expect(start.status).toBe(302);
  const sessionBeforeLogin = client.sessionCookie as string;
  const authorizeUrl = new URL(start.headers.location as string);
  const authorize = await new Client(idp.issuer).request(authorizeUrl.toString());
  const callbackUrl = new URL(authorize.headers.location as string);
  mutateCallback?.(callbackUrl);
  const callback = await client.request(callbackUrl.toString());
  return { start, authorizeUrl, callback, sessionBeforeLogin };
};

const expectFailure = (res: IResponse, code: string) => {
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe(`${FAILURE_REDIRECT}?error=${code}`);
};

beforeAll(async () => {
  for (const key of OIDC_ENV_KEYS) savedEnv[key] = process.env[key];
  idp = new MockOidcIdp();
  await idp.start();
  appServer = buildApp().listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => appServer.once("listening", resolve));
  appOrigin = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
  passport.serializeUser(serialize);
  passport.deserializeUser((user: any, done) => done(null, user));
});

afterAll(async () => {
  await idp.stop();
  await new Promise<void>((resolve) => appServer.close(() => resolve()));
  for (const key of OIDC_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

beforeEach(() => {
  idp.reset();
  query.mockReset();
  loginSuccess.mockReset();
  (sendWelcomeEmail as jest.Mock).mockReset();
  (isSignupEmailDomainBlocked as jest.Mock).mockReset().mockResolvedValue(false);
  configureEnv({ WORKLENZ_DISABLE_PUBLIC_SIGNUP: undefined, OIDC_SCOPES: undefined, OIDC_PROVIDER_LABEL: undefined });
  mockDb();
  registerStrategy();
  clock = 1_000_000;
  strategyDeps = { now: () => clock };
});

describe("login flow", () => {
  it("completes Authorization Code + PKCE + state + nonce for an existing user and regenerates the session", async () => {
    const client = new Client(appOrigin);
    const { start, authorizeUrl, callback, sessionBeforeLogin } = await runLogin(client, `?team=${TEAM_ID}&teamMember=${MEMBER_ID}`);
    expect(sessionBeforeLogin).toBeDefined();

    expect(authorizeUrl.origin).toBe(idp.issuer);
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(authorizeUrl.searchParams.get("state")).toMatch(/^[\w-]{20,}$/);
    expect(authorizeUrl.searchParams.get("nonce")).toMatch(/^[\w-]{20,}$/);
    expect(authorizeUrl.searchParams.get("response_type")).toBe("code");
    expect(authorizeUrl.searchParams.get("scope")).toBe("openid profile email");
    expect(authorizeUrl.searchParams.get("client_id")).toBe(MockOidcIdp.clientId);
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(`${appOrigin}/secure/oidc/callback`);
    expect(start.headers.location).not.toContain("client_secret");

    // the IdP verified code_verifier against the challenge, and the id_token nonce/state round-tripped
    expect(idp.tokenRequests).toEqual([{ ok: true }]);
    expect(idp.authorizeRequests[0].query.state).toBe(authorizeUrl.searchParams.get("state"));

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe(SUCCESS_REDIRECT);
    expect(loginSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: "user-1" }));

    // Passport 0.7 regenerated the session id on login; the pre-login session is gone
    const sessionAfterLogin = client.sessionCookie as string;
    expect(sessionAfterLogin).toBeDefined();
    expect(sessionAfterLogin).not.toBe(sessionBeforeLogin);
    const oldId = decodeURIComponent(sessionBeforeLogin).slice(2).split(".")[0];
    const oldSession = await new Promise((resolve) => store.get(oldId, (_e, s) => resolve(s)));
    expect(oldSession).toBeFalsy();

    const whoami = JSON.parse((await client.request("/whoami")).body);
    expect(whoami.user).toEqual({ id: "user-1" });
  });

  it("applies a lone invitation team to an existing user", async () => {
    const { callback } = await runLogin(new Client(appOrigin), `?team=${TEAM_ID}`);
    expect(callback.headers.location).toBe(SUCCESS_REDIRECT);
    expect(sqlCalls("set_active_team")[0][1]).toEqual(["user-1", TEAM_ID]);
  });

  it("applies the invitation team as the active team of an existing user and clears it from the session", async () => {
    const client = new Client(appOrigin);
    const { callback } = await runLogin(client, `?team=${TEAM_ID}&teamMember=${MEMBER_ID}&teamName=Acme&project=p1`);

    expect(callback.headers.location).toBe(SUCCESS_REDIRECT);
    const [, params] = sqlCalls("set_active_team")[0];
    expect(params).toEqual(["user-1", TEAM_ID]);

    const sessions: any[] = await new Promise((resolve) => store.all!((_e, all) => resolve(Object.values(all || {}))));
    for (const stored of sessions) {
      expect(stored.oidc_ctx).toBeUndefined();
      expect(stored.oidc).toBeUndefined();
    }
  });

  it("never puts invitation parameters or returnTo into the authorize URL or its state", async () => {
    const client = new Client(appOrigin);
    const start = await client.request(`/secure/oidc?team=${TEAM_ID}&teamMember=${MEMBER_ID}&teamName=Acme&project=p1&returnTo=/projects/1`);
    const url = new URL(start.headers.location as string);
    const full = decodeURIComponent(start.headers.location as string);

    for (const key of ["team", "teamMember", "teamName", "project", "returnTo"]) expect(url.searchParams.has(key)).toBe(false);
    for (const secret of [TEAM_ID, MEMBER_ID, "Acme", "/projects/1"]) {
      expect(full).not.toContain(secret);
      expect(Buffer.from(url.searchParams.get("state") as string, "base64url").toString("utf8")).not.toContain(secret);
    }
  });

  it("uses OIDC_SCOPES when set and always requests openid", async () => {
    configureEnv({ OIDC_SCOPES: "profile email groups" });
    const start = await new Client(appOrigin).request("/secure/oidc");
    expect(new URL(start.headers.location as string).searchParams.get("scope")).toBe("profile email groups openid");
  });

  it("ignores a stray state/code on the login link instead of treating it as a callback", async () => {
    const start = await new Client(appOrigin).request("/secure/oidc?state=abc&code=def");
    expect(start.status).toBe(302);
    const url = new URL(start.headers.location as string);
    expect(url.origin).toBe(idp.issuer);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).not.toBe("abc");
  });

  it("rejects an unverified email (false or missing) without touching the database", async () => {
    for (const claims of [{ email_verified: false }, { email_verified: undefined }, { email_verified: "true" }]) {
      idp.issueOptions = { claims };
      query.mockClear();
      const client = new Client(appOrigin);
      const { callback } = await runLogin(client);
      expectFailure(callback, "oidc_unverified_email");
      expect(query).not.toHaveBeenCalled();
      expect(loginSuccess).not.toHaveBeenCalled();
      expect(JSON.parse((await client.request("/whoami")).body).user).toBeNull();
    }
  });

  describe("claims only available from /userinfo (e.g. Zitadel default)", () => {
    it("takes email and email_verified from /userinfo when the id_token has only sub", async () => {
      idp.issueOptions = { claims: { email: undefined, email_verified: undefined } };
      idp.userinfoClaims = { email: "person@example.com", email_verified: true };
      const client = new Client(appOrigin);
      const { callback } = await runLogin(client);
      expect(callback.headers.location).toBe(SUCCESS_REDIRECT);
      expect(idp.userinfoRequests).toBe(1);
      expect(sqlCalls("is_deleted = FALSE")[0][1]).toEqual(["person@example.com"]);
      expect(JSON.parse((await client.request("/whoami")).body).user).toEqual({ id: "user-1" });
    });

    it("does not call /userinfo when the id_token already carries the claims", async () => {
      await runLogin(new Client(appOrigin));
      expect(idp.userinfoRequests).toBe(0);
    });

    it("still requires email_verified === true from /userinfo", async () => {
      for (const email_verified of [false, "true", undefined]) {
        idp.issueOptions = { claims: { email: undefined, email_verified: undefined } };
        idp.userinfoClaims = { email: "person@example.com", email_verified };
        query.mockClear();
        expectFailure((await runLogin(new Client(appOrigin))).callback, "oidc_unverified_email");
        expect(query).not.toHaveBeenCalled();
      }
    });

    it("rejects a /userinfo response whose sub differs from the id_token sub", async () => {
      idp.issueOptions = { claims: { email: undefined, email_verified: undefined } };
      idp.userinfoClaims = { sub: "someone-else", email: "victim@example.com", email_verified: true };
      expectFailure((await runLogin(new Client(appOrigin))).callback, "oidc_failed");
      expect(query).not.toHaveBeenCalled();
    });

    it("rejects an id_token email that disagrees with the verified /userinfo email", async () => {
      idp.issueOptions = { claims: { email: "attacker@example.com", email_verified: undefined } };
      idp.userinfoClaims = { email: "person@example.com", email_verified: true };
      expectFailure((await runLogin(new Client(appOrigin))).callback, "oidc_failed");
      expect(query).not.toHaveBeenCalled();
    });

    it("fails cleanly when /userinfo errors", async () => {
      idp.issueOptions = { claims: { email: undefined, email_verified: undefined } };
      idp.userinfoClaims = null;
      expectFailure((await runLogin(new Client(appOrigin))).callback, "oidc_failed");
      expect(query).not.toHaveBeenCalled();
    });
  });

  it("rejects a verified token that carries no email", async () => {
    idp.issueOptions = { claims: { email: undefined } };
    const { callback } = await runLogin(new Client(appOrigin));
    expectFailure(callback, "oidc_missing_email");
  });

  it("rejects a wrong state", async () => {
    const client = new Client(appOrigin);
    const { callback } = await runLogin(client, "", (url) => url.searchParams.set("state", "forged-state"));
    expectFailure(callback, "oidc_state_mismatch");
    expect(JSON.parse((await client.request("/whoami")).body).user).toBeNull();
  });

  it("rejects a callback without the login session (state missing)", async () => {
    const start = await new Client(appOrigin).request("/secure/oidc");
    const authorize = await new Client(idp.issuer).request(start.headers.location as string);
    const callback = await new Client(appOrigin).request(authorize.headers.location as string); // other browser, no cookie
    expectFailure(callback, "oidc_state_mismatch");
  });

  it("does not start a new login when the callback is hit without response parameters", async () => {
    const callback = await new Client(appOrigin).request("/secure/oidc/callback");
    expectFailure(callback, "oidc_failed");
  });

  it("rejects an id_token with the wrong nonce", async () => {
    idp.issueOptions = { nonce: "attacker-nonce" };
    const { callback } = await runLogin(new Client(appOrigin));
    expectFailure(callback, "oidc_failed");
    expect(loginSuccess).not.toHaveBeenCalled();
  });

  it.each([
    ["a tampered payload", { tamperPayload: true }],
    ["a signature from an unknown key", { signWithUnknownKey: true }],
    ["the wrong issuer", { claims: { iss: "http://evil.example" } }],
    ["the wrong audience", { claims: { aud: "another-client" } }],
  ])("rejects an id_token with %s", async (_name, issueOptions) => {
    idp.issueOptions = issueOptions as any;
    const client = new Client(appOrigin);
    const { callback } = await runLogin(client);
    expectFailure(callback, "oidc_failed");
    expect(query).not.toHaveBeenCalled();
    expect(JSON.parse((await client.request("/whoami")).body).user).toBeNull();
  });

  it("maps an IdP error response to a stable error code", async () => {
    idp.authorizeError = "access_denied";
    const { callback } = await runLogin(new Client(appOrigin));
    expectFailure(callback, "oidc_access_denied");
  });

  it("blocks deleted accounts and blocked email domains for new users", async () => {
    mockDb({ existingUser: false, deletedUser: true });
    expectFailure((await runLogin(new Client(appOrigin))).callback, "oidc_account_unavailable");
    expect(sqlCalls("register_google_user")).toHaveLength(0);

    mockDb({ existingUser: false });
    (isSignupEmailDomainBlocked as jest.Mock).mockResolvedValue(true);
    expectFailure((await runLogin(new Client(appOrigin))).callback, "oidc_signup_blocked");
    expect(sqlCalls("register_google_user")).toHaveLength(0);
  });
});

describe("registration of unknown users", () => {
  beforeEach(() => mockDb({ existingUser: false }));

  it("rejects an unknown user when public signup is disabled and creates nothing", async () => {
    configureEnv({ WORKLENZ_DISABLE_PUBLIC_SIGNUP: "true" });
    const client = new Client(appOrigin);
    const { callback } = await runLogin(client);
    expectFailure(callback, "oidc_signup_disabled");
    expect(sqlCalls("register_google_user")).toHaveLength(0);
    expect(JSON.parse((await client.request("/whoami")).body).user).toBeNull();
  });

  it("does not let an invitation bypass WORKLENZ_DISABLE_PUBLIC_SIGNUP", async () => {
    configureEnv({ WORKLENZ_DISABLE_PUBLIC_SIGNUP: "true" });
    const { callback } = await runLogin(new Client(appOrigin), `?team=${TEAM_ID}&teamMember=${MEMBER_ID}`);
    expectFailure(callback, "oidc_signup_disabled");
    expect(sqlCalls("register_google_user")).toHaveLength(0);
  });

  it("creates the user with a NULL google id when signup is allowed", async () => {
    const client = new Client(appOrigin);
    const { callback } = await runLogin(client);
    expect(callback.headers.location).toBe(SUCCESS_REDIRECT);

    const [registerCall] = sqlCalls("register_google_user");
    const body = JSON.parse(registerCall[1][0]);
    expect(body).toMatchObject({ id: null, email: "person@example.com", displayName: "Test Person" });
    expect(body.team).toBeNull();
    expect(body.member_id).toBeNull();
    expect(sendWelcomeEmail).toHaveBeenCalledWith("person@example.com", "Test Person");
    expect(JSON.parse((await client.request("/whoami")).body).user).toEqual({ id: "new-user" });
  });

  it("does not send a lone team id to registration (it needs the member id too)", async () => {
    await runLogin(new Client(appOrigin), `?team=${TEAM_ID}`);
    const body = JSON.parse(sqlCalls("register_google_user")[0][1][0]);
    expect(body.team).toBeNull();
    expect(body.member_id).toBeNull();
  });

  it("registers an invited user with the invitation team and member id", async () => {
    const { callback } = await runLogin(new Client(appOrigin), `?team=${TEAM_ID}&teamMember=${MEMBER_ID}`);
    expect(callback.headers.location).toBe(SUCCESS_REDIRECT);
    const body = JSON.parse(sqlCalls("register_google_user")[0][1][0]);
    expect(body).toMatchObject({ id: null, team: TEAM_ID, member_id: MEMBER_ID });
  });

  it("reports an invalid invitation claim as a stable error", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("register_google_user")) throw new Error("ERROR_INVALID_JOINING_EMAIL");
      return { rowCount: 0, rows: [] };
    });
    const { callback } = await runLogin(new Client(appOrigin), `?team=${TEAM_ID}&teamMember=${MEMBER_ID}`);
    expectFailure(callback, "oidc_invalid_invitation");
  });
});

describe("returnTo", () => {
  it.each(["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)", "/ok\r\nLocation: https://evil.com", "evil.com/path"])(
    "falls back to LOGIN_SUCCESS_REDIRECT for %j",
    async (returnTo) => {
      const { callback } = await runLogin(new Client(appOrigin), `?returnTo=${encodeURIComponent(returnTo)}`);
      expect(callback.status).toBe(302);
      expect(callback.headers.location).toBe(SUCCESS_REDIRECT);
    }
  );

  it("sends the user to a valid returnTo on the frontend origin", async () => {
    const { callback } = await runLogin(new Client(appOrigin), `?returnTo=${encodeURIComponent("/app/projects/42?tab=tasks#top")}`);
    expect(callback.headers.location).toBe(`${FRONTEND}/app/projects/42?tab=tasks#top`);
  });

  it("validates and resolves paths (unit)", () => {
    expect(sanitizeReturnTo("/a/b?c=d")).toBe("/a/b?c=d");
    expect(sanitizeReturnTo("/")).toBe("/");
    for (const bad of ["", "a", "//x", "/\\x", "https://x", "javascript:1", "/a\u0000b", "/a\tb", ["/a"], { a: 1 }, 5, null, undefined, `/${"a".repeat(3000)}`]) {
      expect(sanitizeReturnTo(bad)).toBeNull();
    }
    expect(resolveReturnTo("/x", "https://app.example.com/auth/authenticating")).toBe("https://app.example.com/x");
    expect(resolveReturnTo("//evil.com", "https://app.example.com/auth/authenticating")).toBe("https://app.example.com/auth/authenticating");
    expect(resolveReturnTo("/x", undefined)).toBe("/x");
    expect(resolveReturnTo("bad", undefined)).toBe("/");
  });

  it("treats invitation query values as untrusted (unit)", () => {
    const ctx = buildOidcContext({ team: [TEAM_ID], teamMember: { a: 1 }, teamName: "x".repeat(500), project: "p\u0000" } as any);
    expect(ctx).toEqual({ team: null, teamMember: null, teamName: null, project: null, returnTo: null });
    expect(buildOidcContext({ team: TEAM_ID }).team).toBe(TEAM_ID); // enough for set_active_team
    expect(buildOidcContext({ team: "not-a-uuid", teamMember: MEMBER_ID }).team).toBeNull();
    expect(buildOidcContext({ team: TEAM_ID, teamMember: MEMBER_ID })).toMatchObject({ team: TEAM_ID, teamMember: MEMBER_ID });
  });
});

describe("unreachable issuer", () => {
  it("does not throw at import or registration, fails cleanly, and recovers once the IdP is up", async () => {
    const downIdp = new MockOidcIdp();
    const port = await downIdp.reservePort();
    configureEnv({ OIDC_ISSUER_URL: `http://127.0.0.1:${port}` });

    // importing the app wiring and registering the strategy must not touch the network
    let registered: Array<[string, unknown]> = [];
    expect(() => {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const configurePassport = require("../passport").default;
        configurePassport({
          use: (...args: any[]) => registered.push([args[0], args[1]]),
          serializeUser: jest.fn(),
          deserializeUser: jest.fn(),
        });
      });
    }).not.toThrow();
    expect(registered.map(([name]) => name)).toContain("oidc");

    registerStrategy(createOidcClientProvider({ failureBackoffMs: 5_000, now: () => clock }));

    const first = await new Client(appOrigin).request("/secure/oidc");
    expectFailure(first, "oidc_unavailable");
    expect(first.headers.location).not.toMatch(/127\.0\.0\.1|ECONNREFUSED/);

    await downIdp.start();
    try {
      // within the backoff window the failure is not retried against the network
      expectFailure(await new Client(appOrigin).request("/secure/oidc"), "oidc_unavailable");
      expect(downIdp.authorizeRequests).toHaveLength(0);

      // after the backoff a later request succeeds; the earlier failure was not cached as a result
      clock += 5_001;
      const retry = await new Client(appOrigin).request("/secure/oidc");
      expect(retry.status).toBe(302);
      expect(new URL(retry.headers.location as string).origin).toBe(downIdp.issuer);
    } finally {
      await downIdp.stop();
    }
  });

  it("reuses the discovered client within its TTL and discovers again afterwards", async () => {
    const discover = jest.fn(async () => ({ id: Math.random() } as any));
    const config = { issuerUrl: "https://idp.test", clientId: "c", clientSecret: "s", callbackUrl: "https://app.test/cb", scopes: "openid", providerLabel: "SSO" };
    const provider = createOidcClientProvider({ ttlMs: 1_000, now: () => clock, discover, getConfig: () => config });

    const a = await provider.getClient();
    expect(await provider.getClient()).toBe(a);
    expect(discover).toHaveBeenCalledTimes(1);
    clock += 1_001;
    expect(await provider.getClient()).not.toBe(a);
    expect(discover).toHaveBeenCalledTimes(2);
  });

  it("tolerates a trailing slash on OIDC_ISSUER_URL", async () => {
    configureEnv({ OIDC_ISSUER_URL: `${idp.issuer}/` });
    const res = await new Client(appOrigin).request("/secure/oidc");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.location as string).origin).toBe(idp.issuer);
  });

  it("rejects a discovery document whose issuer differs from OIDC_ISSUER_URL", async () => {
    idp.discoveryIssuer = "https://some-other-issuer.example";
    expectFailure(await new Client(appOrigin).request("/secure/oidc"), "oidc_unavailable");
  });
});

describe("OIDC not configured", () => {
  const unsetOidc = () => configureEnv({ OIDC_ISSUER_URL: undefined, OIDC_CLIENT_ID: undefined, OIDC_CLIENT_SECRET: undefined, OIDC_CALLBACK_URL: undefined });

  it("does not register the strategy", () => {
    unsetOidc();
    const use = jest.fn();
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      require("../passport").default({ use, serializeUser: jest.fn(), deserializeUser: jest.fn() });
    });
    expect(use.mock.calls.map(([name]) => name)).not.toContain("oidc");
  });

  it.each(["OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_CALLBACK_URL", "OIDC_ISSUER_URL"])("is disabled when only %s is missing", async (missing) => {
    configureEnv({ [missing]: undefined });
    expect(getPublicConfig().oidc_enabled).toBe(false);
    expect((await new Client(appOrigin).request("/secure/oidc")).status).toBe(404);
  });

  it("does not serve /secure/oidc routes and reports oidc_enabled: false", async () => {
    unsetOidc();
    const client = new Client(appOrigin);
    expect((await client.request("/secure/oidc")).status).toBe(404);
    expect((await client.request("/secure/oidc/callback?code=x&state=y")).status).toBe(404);
    expect(query).not.toHaveBeenCalled();

    const config = await client.request("/public/config");
    expect(config.status).toBe(200);
    expect(JSON.parse(config.body)).toEqual({
      disable_public_signup: false, disable_team_creation: false, oidc_enabled: false, oidc_provider_label: "SSO", simplified_ui: false,
    });
  });
});

describe("public config", () => {
  it("reports the provider label when OIDC is enabled, without secrets", async () => {
    configureEnv({ OIDC_PROVIDER_LABEL: "Zitadel" });
    const res = await new Client(appOrigin).request("/public/config");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(res.body)).toEqual({
      disable_public_signup: false, disable_team_creation: false, oidc_enabled: true, oidc_provider_label: "Zitadel", simplified_ui: false,
    });
    expect(res.body).not.toContain(MockOidcIdp.clientSecret);
  });

  it("defaults the label to SSO", () => {
    expect(getPublicConfig()).toMatchObject({ oidc_enabled: true, oidc_provider_label: "SSO" });
  });

  it("extends the #56 wrapped config at /api/v1/public/config additively", async () => {
    configureEnv({ OIDC_PROVIDER_LABEL: "Zitadel", WORKLENZ_DISABLE_PUBLIC_SIGNUP: "true" });
    const res = await new Client(appOrigin).request("/api/v1/public/config");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      done: true,
      body: { disable_public_signup: true, disable_team_creation: false, oidc_enabled: true, oidc_provider_label: "Zitadel", simplified_ui: false },
    });
  });

  it("is mounted before the authenticated /api/v1 router in app.ts, and /public stays mounted", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "app.ts"), "utf8");
    const configMount = source.indexOf('app.use("/api/v1/public", publicConfigRouter)');
    const authenticatedMount = source.indexOf('app.use("/api/v1", isLoggedIn, apiRouter)');
    expect(configMount).toBeGreaterThan(-1);
    expect(authenticatedMount).toBeGreaterThan(configMount);
    // Only /config is public under /api/v1; the other public_router routes stay behind isLoggedIn there, as on main.
    expect(source).not.toContain('app.use("/api/v1/public", public_router)');
    expect(source).toContain('app.use("/public", public_router)');
  });

  it("uses the shared signup flag helper from public-config ('true' or '1')", () => {
    for (const [value, expected] of [["true", true], ["1", true], ["false", false], [undefined, false]] as const) {
      if (value === undefined) delete process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP;
      else process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = value;
      expect(isPublicSignupDisabled()).toBe(expected);
    }
  });
});
