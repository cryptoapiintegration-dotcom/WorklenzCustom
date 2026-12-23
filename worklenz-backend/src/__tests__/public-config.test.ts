import express from "express";
import http from "http";
import { AddressInfo } from "net";

import { isSimplifiedUiEnabled } from "../shared/simplified-ui";
import {
  getPublicConfig,
  hasInvitationSignupFields,
  isPublicSignupDisabled,
  isTeamCreationDisabled,
  rejectPublicSignupUnlessInvited,
  rejectTeamCreationWhenDisabled,
  SIGNUP_DISABLED_CODE,
  TEAM_CREATION_DISABLED_CODE,
} from "../shared/public-config";
import publicConfigRouter from "../routes/public-config-router";

const originalSignup = process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP;
const originalTeams = process.env.WORKLENZ_DISABLE_TEAM_CREATION;
const originalSimplifiedUi = process.env.WORKLENZ_SIMPLIFIED_UI;

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith("OIDC_")) delete process.env[key];
  delete process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP;
  delete process.env.WORKLENZ_DISABLE_TEAM_CREATION;
  delete process.env.WORKLENZ_SIMPLIFIED_UI;
});

afterAll(() => {
  restore("WORKLENZ_DISABLE_PUBLIC_SIGNUP", originalSignup);
  restore("WORKLENZ_DISABLE_TEAM_CREATION", originalTeams);
  restore("WORKLENZ_SIMPLIFIED_UI", originalSimplifiedUi);
});

async function request(
  app: express.Express,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

// OIDC is unconfigured in this file, so the additive OIDC keys report disabled with the default label.
const OIDC_OFF = { oidc_enabled: false, oidc_provider_label: "SSO" };

describe("public-config flags", () => {
  it("defaults both flags to false when unset", () => {
    expect(getPublicConfig()).toEqual({ disable_public_signup: false, disable_team_creation: false, simplified_ui: false, ...OIDC_OFF });
  });

  it.each([
    ["true", true],
    ["TRUE", true],
    [" 1 ", true],
    ["1", true],
    ["false", false],
    ["0", false],
    ["", false],
    ["yes", false],
  ])("parses %p as %p", (value, expected) => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = value;
    process.env.WORKLENZ_DISABLE_TEAM_CREATION = value;
    expect(isPublicSignupDisabled()).toBe(expected);
    expect(isTeamCreationDisabled()).toBe(expected);
  });

  it("toggles each flag independently", () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    expect(getPublicConfig()).toEqual({ disable_public_signup: true, disable_team_creation: false, simplified_ui: false, ...OIDC_OFF });
    delete process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP;
    process.env.WORKLENZ_DISABLE_TEAM_CREATION = "1";
    expect(getPublicConfig()).toEqual({ disable_public_signup: false, disable_team_creation: true, simplified_ui: false, ...OIDC_OFF });
  });
});

describe("isSimplifiedUiEnabled", () => {
  it.each([undefined, "", "false", "TRUE", "True", "1", "yes", " true "])("treats %p as disabled", value => {
    if (value !== undefined) process.env.WORKLENZ_SIMPLIFIED_UI = value;
    expect(isSimplifiedUiEnabled()).toBe(false);
  });

  it("is enabled only for the exact string 'true'", () => {
    process.env.WORKLENZ_SIMPLIFIED_UI = "true";
    expect(isSimplifiedUiEnabled()).toBe(true);
  });
});

describe("GET /api/v1/public/config", () => {
  // Same shape as app.ts: public router mounted before a session-guarded /api/v1 router.
  const buildApp = () => {
    const app = express();
    app.use("/api/v1/public", publicConfigRouter);
    app.use("/api/v1", (_req, res) => res.status(401).json({ done: false }));
    return app;
  };

  it("is reachable without login and returns false/false by default", async () => {
    const res = await request(buildApp(), "GET", "/api/v1/public/config");
    expect(res.status).toBe(200);
    expect(res.json.done).toBe(true);
    expect(res.json.body).toEqual({ disable_public_signup: false, disable_team_creation: false, simplified_ui: false, ...OIDC_OFF });
  });

  it("reflects env values and exposes nothing else", async () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    process.env.WORKLENZ_DISABLE_TEAM_CREATION = "1";
    const res = await request(buildApp(), "GET", "/api/v1/public/config");
    expect(res.status).toBe(200);
    expect(res.json.body).toEqual({ disable_public_signup: true, disable_team_creation: true, simplified_ui: false, ...OIDC_OFF });
  });

  it.each([undefined, "", "false", "TRUE", "True", "1", "yes", " true "])(
    "reports simplified_ui=false for WORKLENZ_SIMPLIFIED_UI=%p and leaves the other fields unchanged",
    async value => {
      if (value !== undefined) process.env.WORKLENZ_SIMPLIFIED_UI = value;
      const res = await request(buildApp(), "GET", "/api/v1/public/config");
      expect(res.status).toBe(200);
      expect(res.json.body).toEqual({ disable_public_signup: false, disable_team_creation: false, simplified_ui: false, ...OIDC_OFF });
    },
  );

  it("reports simplified_ui=true only for the exact string 'true', without authentication", async () => {
    process.env.WORKLENZ_SIMPLIFIED_UI = "true";
    const res = await request(buildApp(), "GET", "/api/v1/public/config");
    expect(res.status).toBe(200);
    expect(res.json.done).toBe(true);
    expect(res.json.body).toEqual({ disable_public_signup: false, disable_team_creation: false, simplified_ui: true, ...OIDC_OFF });
  });

  it("keeps the lockdown flags independent of simplified_ui", async () => {
    process.env.WORKLENZ_SIMPLIFIED_UI = "true";
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    const res = await request(buildApp(), "GET", "/api/v1/public/config");
    expect(res.json.body).toEqual({ disable_public_signup: true, disable_team_creation: false, simplified_ui: true, ...OIDC_OFF });
  });

  it("is GET-only", async () => {
    const res = await request(buildApp(), "POST", "/api/v1/public/config", {});
    expect(res.status).toBe(401); // falls through to the guarded router
  });
});

describe("signup guard", () => {
  const signupApp = () => {
    const app = express();
    app.use(express.json());
    app.post("/secure/signup", rejectPublicSignupUnlessInvited, (_req, res) => res.json({ reached: true }));
    app.post("/secure/signup/check", rejectPublicSignupUnlessInvited, (_req, res) => res.json({ reached: true }));
    return app;
  };
  const invited = { team_id: "t1", team_member_id: "m1", invitation_token: "tok" };

  it("passes everything through when the flag is off", async () => {
    const res = await request(signupApp(), "POST", "/secure/signup", { email: "a@b.c" });
    expect(res.status).toBe(200);
    expect(res.json.reached).toBe(true);
  });

  it.each(["/secure/signup", "/secure/signup/check"])("returns 403 on %s when public signup is disabled", async path => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    const res = await request(signupApp(), "POST", path, { email: "a@b.c", team_name: "x" });
    expect(res.status).toBe(403);
    expect(res.json.done).toBe(false);
    expect(res.json.body).toEqual({ code: SIGNUP_DISABLED_CODE });
    expect(res.json.message).toMatch(/disabled/i);
  });

  it("still allows invitation signup when public signup is disabled", async () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "1";
    const res = await request(signupApp(), "POST", "/secure/signup", { email: "a@b.c", ...invited });
    expect(res.status).toBe(200);
    expect(res.json.reached).toBe(true);
  });

  it("lets the exact payload the web client sends for an invited user through /signup/check and /signup", async () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    // Mirrors SignupPage: name/email/password plus the invitation fields from the invitation link.
    const clientPayload = { name: "N", email: "a@b.c", password: "Passw0rd!x", ...invited };
    for (const path of ["/secure/signup/check", "/secure/signup"]) {
      const res = await request(signupApp(), "POST", path, clientPayload);
      expect(res.status).toBe(200);
    }
  });

  it("rejects the payload an uninvited client sends (no invitation fields) on /signup/check", async () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    const res = await request(signupApp(), "POST", "/secure/signup/check", { name: "N", email: "a@b.c", password: "Passw0rd!x" });
    expect(res.status).toBe(403);
  });

  it.each([
    [{ team_id: "t1", team_member_id: "m1" }],
    [{ team_id: "t1", invitation_token: "tok" }],
    [{ team_member_id: "m1", invitation_token: "tok" }],
    [{ team_id: "", team_member_id: "m1", invitation_token: "tok" }],
    [{ team_id: 1, team_member_id: "m1", invitation_token: "tok" }],
    [undefined],
  ])("does not treat %p as an invitation", body => {
    expect(hasInvitationSignupFields(body)).toBe(false);
  });
});

describe("team creation guard", () => {
  const teamsApp = () => {
    const app = express();
    app.use(express.json());
    app.post("/api/v1/teams", rejectTeamCreationWhenDisabled, (_req, res) => res.json({ created: true }));
    app.put("/api/v1/teams/activate", (_req, res) => res.json({ activated: true }));
    return app;
  };

  it("creates teams when the flag is off", async () => {
    const res = await request(teamsApp(), "POST", "/api/v1/teams", { name: "x" });
    expect(res.status).toBe(200);
    expect(res.json.created).toBe(true);
  });

  it("returns 403 when team creation is disabled and does not reach the controller", async () => {
    process.env.WORKLENZ_DISABLE_TEAM_CREATION = "true";
    const res = await request(teamsApp(), "POST", "/api/v1/teams", { name: "x" });
    expect(res.status).toBe(403);
    expect(res.json.created).toBeUndefined();
    expect(res.json.body).toEqual({ code: TEAM_CREATION_DISABLED_CODE });
  });

  it("is independent of the signup flag", async () => {
    process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP = "true";
    const res = await request(teamsApp(), "POST", "/api/v1/teams", { name: "x" });
    expect(res.status).toBe(200);
  });
});
