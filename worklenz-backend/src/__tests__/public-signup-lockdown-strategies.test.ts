/**
 * With WORKLENZ_DISABLE_PUBLIC_SIGNUP on, brand-new account creation through the local, Google and
 * Apple strategies must fail with the lockdown code and never call the register_* DB functions,
 * while existing-user login and verified invitation signup keep working.
 */
const mockQuery = jest.fn();

jest.mock("../config/db", () => ({ __esModule: true, default: { query: (...args: unknown[]) => mockQuery(...args) } }));
jest.mock("../shared/email-templates", () => ({ sendWelcomeEmail: jest.fn() }));
jest.mock("../shared/signup-email-domain-policy", () => ({
  isSignupEmailDomainBlocked: async () => false,
  getBlockedSignupEmailMessage: () => "blocked",
}));
jest.mock("../shared/utils", () => ({ log_error: jest.fn(), sanitizePlainText: (v: string) => v }));
jest.mock("../shared/registration-invitation-token", () => ({
  verifyRegistrationInvitationToken: (token: string) => token === "valid-token",
}));
jest.mock("../passport/passport-strategies/verify-apple-web-token", () => ({
  verifyAppleWebToken: async () => ({ sub: "apple-sub", email: "new@example.com", email_verified: true }),
}));
jest.mock("bcrypt", () => ({ __esModule: true, default: { genSaltSync: () => "salt", hashSync: () => "hash" } }));
jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock("jwks-rsa", () => ({ __esModule: true, default: () => ({ getSigningKey: async () => ({ getPublicKey: () => "k" }) }) }));
jest.mock("jsonwebtoken", () => ({
  __esModule: true,
  default: {
    decode: () => ({ header: { kid: "kid" } }),
    verify: () => ({ sub: "apple-sub", email: "new@example.com", email_verified: true, aud: "apple-client" }),
  },
}));

import axios from "axios";
import { SIGNUP_DISABLED_CODE } from "../shared/public-config";

const originalEnv = { ...process.env };
const registerCalls = () => mockQuery.mock.calls.filter(([sql]) => /register_(google_|apple_)?user/.test(String(sql)));

beforeEach(() => {
  mockQuery.mockReset();
  process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
  process.env.GOOGLE_CLIENT_ID = "google-client";
  process.env.GOOGLE_CLIENT_SECRET = "secret";
  process.env.GOOGLE_CALLBACK_URL = "http://localhost/cb";
  process.env.APPLE_CLIENT_ID = "apple-client";
});

afterAll(() => {
  process.env = originalEnv;
});

const flashReq = (extra: Record<string, unknown> = {}) =>
  ({
    body: {},
    query: {},
    headers: {},
    session: {},
    flash: (_key: string, message: string) => message,
    ...extra,
  }) as any;

describe("Google web strategy", () => {
  const loadStrategy = () => require("../passport/passport-strategies/passport-google").default as any;
  const profile = { id: "g1", emails: [{ value: "new@example.com" }], photos: [], displayName: "N", _json: { email_verified: true } };

  it("rejects new users without registering", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }).mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const done = jest.fn();
    loadStrategy()._verify(flashReq(), "a", "r", { ...profile }, done);
    await new Promise(r => setImmediate(r));
    expect(done).toHaveBeenCalledWith(null, false, expect.objectContaining({ code: SIGNUP_DISABLED_CODE }));
    expect(registerCalls()).toHaveLength(0);
  });

  it("still logs in existing users", async () => {
    const user = { id: "u1", google_id: "g1", name: "N", email: "new@example.com", active_team: null };
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [user] });
    const done = jest.fn();
    loadStrategy()._verify(flashReq(), "a", "r", { ...profile }, done);
    await new Promise(r => setImmediate(r));
    expect(done).toHaveBeenCalledWith(null, user);
  });

  it("registers new users when the flag is off", async () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "false";
    mockQuery
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({ rows: [{ user: { id: "u2", email: "new@example.com" } }] });
    const done = jest.fn();
    loadStrategy()._verify(flashReq(), "a", "r", { ...profile }, done);
    await new Promise(r => setImmediate(r));
    expect(registerCalls()).toHaveLength(1);
    expect(done).toHaveBeenCalledWith(null, { id: "u2", email: "new@example.com" }, expect.anything());
  });
});

describe("Google mobile strategy", () => {
  const loadStrategy = () => require("../passport/passport-strategies/passport-google-mobile").default as any;
  const tokenInfo = {
    aud: "google-client", iss: "accounts.google.com", exp: Math.floor(Date.now() / 1000) + 600,
    sub: "g1", email: "new@example.com", email_verified: true, name: "N",
  };

  it("rejects new-user sign-up with the lockdown code and does not register", async () => {
    (axios.get as jest.Mock).mockResolvedValue({ data: tokenInfo });
    mockQuery.mockResolvedValue({ rowCount: 0, rows: [] });
    const done = jest.fn();
    await loadStrategy()._verify(flashReq({ body: { idToken: "t", isSignUp: true, team_name: "T" } }), done);
    expect(done).toHaveBeenCalledWith(null, false, expect.objectContaining({ code: SIGNUP_DISABLED_CODE }));
    expect(registerCalls()).toHaveLength(0);
  });

  it("keeps existing-user login working", async () => {
    const user = { id: "u1", google_id: "g1", name: "N", email: "new@example.com" };
    (axios.get as jest.Mock).mockResolvedValue({ data: tokenInfo });
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [user] });
    const done = jest.fn();
    await loadStrategy()._verify(flashReq({ body: { idToken: "t", isSignUp: false } }), done);
    expect(done).toHaveBeenCalledWith(null, user, expect.anything());
  });
});

describe("Apple web strategy", () => {
  const load = () => require("../passport/passport-strategies/passport-apple-web");

  it("rejects new users without registering", async () => {
    mockQuery.mockResolvedValue({ rowCount: 0, rows: [] });
    const done = jest.fn();
    await load().handleAppleWebAuth(flashReq(), "a", "r", "idtoken", {}, done);
    expect(done).toHaveBeenCalledWith(null, false, expect.objectContaining({ code: SIGNUP_DISABLED_CODE }));
    expect(registerCalls()).toHaveLength(0);
  });

  it("keeps existing-user login working", async () => {
    const user = { id: "u1", apple_id: "apple-sub", google_id: null, name: "N", email: "new@example.com" };
    mockQuery.mockImplementation(async (sql: string) =>
      /password IS NOT NULL/.test(sql) ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [user] });
    const done = jest.fn();
    await load().handleAppleWebAuth(flashReq(), "a", "r", "idtoken", {}, done);
    expect(done).toHaveBeenCalledWith(null, user, expect.anything());
  });
});

describe("Apple mobile strategy", () => {
  const loadStrategy = () => require("../passport/passport-strategies/passport-apple-mobile").default as any;

  it("rejects new-user sign-up with the lockdown code and does not register", async () => {
    mockQuery.mockResolvedValue({ rowCount: 0, rows: [] });
    const done = jest.fn();
    await loadStrategy()._verify(flashReq({ body: { idToken: "t", isSignUp: true, team_name: "T" } }), done);
    expect(done).toHaveBeenCalledWith(null, false, expect.objectContaining({ code: SIGNUP_DISABLED_CODE }));
    expect(registerCalls()).toHaveLength(0);
  });
});

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

describe("Local signup strategy", () => {
  const loadStrategy = () => require("../passport/passport-strategies/passport-local-signup").default as any;
  const body = { name: "N", team_name: "T", timezone: "UTC" };

  it("rejects a plain signup without registering", async () => {
    mockQuery.mockResolvedValue({ rowCount: 0, rows: [] });
    const done = jest.fn();
    await loadStrategy()._verify(flashReq({ body }), "new@example.com", "Passw0rd!x", done);
    await settle();
    expect(done).toHaveBeenCalledWith(null, null, expect.stringMatching(/disabled/i));
    expect(registerCalls()).toHaveLength(0);
  });

  it("allows a verified invitation signup", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (/email_invitations/.test(sql)) return { rowCount: 1, rows: [{ id: "inv1" }] };
      if (/register_user/.test(sql)) return { rowCount: 1, rows: [{ user: { id: "u9" } }] };
      return { rowCount: 0, rows: [] };
    });
    const done = jest.fn();
    await loadStrategy()._verify(
      flashReq({ body: { ...body, team_id: "t1", team_member_id: "m1", invitation_token: "valid-token" } }),
      "new@example.com", "Passw0rd!x", done,
    );
    await settle();
    expect(registerCalls()).toHaveLength(1);
    expect(done).toHaveBeenCalledWith(null, { id: "u9" }, expect.anything());
  });

  it("rejects an invitation with an invalid token", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      /email_invitations/.test(sql) ? { rowCount: 1, rows: [{ id: "inv1" }] } : { rowCount: 0, rows: [] });
    const done = jest.fn();
    await loadStrategy()._verify(
      flashReq({ body: { ...body, team_id: "t1", team_member_id: "m1", invitation_token: "bad" } }),
      "new@example.com", "Passw0rd!x", done,
    );
    await settle();
    expect(registerCalls()).toHaveLength(0);
    expect(done).toHaveBeenCalledWith(null, null, expect.stringMatching(/invitation/i));
  });
});
