/**
 * Wiring: POST /secure/signup and /secure/signup/check must run the lockdown guard before
 * validation and passport, and /secure/login must stay unguarded.
 */
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../controllers/auth-controller", () => ({
  __esModule: true,
  default: new Proxy({}, { get: () => () => undefined }),
}));
jest.mock("../routes/auth/google-one-tap", () => {
  const express = require("express");
  return { __esModule: true, default: express.Router() };
});
jest.mock("../services/audit-log.service", () => ({
  logAuditEvent: jest.fn(),
  resolveOrganizationIdForUserId: jest.fn(),
}));
jest.mock("../shared/apple-desktop-relay", () => ({ appleDesktopCallback: () => undefined }));

import authRouter from "../routes/auth";
import { rejectPublicSignupUnlessInvited } from "../shared/public-config";

function handlersFor(method: string, path: string): Function[] {
  const layer = (authRouter as any).stack.find(
    (l: any) => l.route?.path === path && l.route.methods[method],
  );
  return layer.route.stack.map((s: any) => s.handle);
}

describe("auth router signup lockdown wiring", () => {
  it.each(["/signup", "/signup/check"])("guards POST %s first", path => {
    expect(handlersFor("post", path)[0]).toBe(rejectPublicSignupUnlessInvited);
  });

  it("does not guard login", () => {
    expect(handlersFor("post", "/login")).not.toContain(rejectPublicSignupUnlessInvited);
  });
});
