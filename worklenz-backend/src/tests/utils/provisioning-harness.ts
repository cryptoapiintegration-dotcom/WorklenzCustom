/**
 * Shared harness of the database-backed tests that drive the real API with bearer service tokens. The suite mocks
 * `config/db` itself (jest.mock is hoisted per test file); everything imported here then uses that pool.
 */
import { randomUUID } from "crypto";
import express, { NextFunction, Request, Response } from "express";
import http from "http";
import { mcpBearerAuth } from "../../middlewares/mcp-bearer-auth";
import { createProvisioningRateLimiter } from "../../middlewares/provisioning-master-key";
import apiRouter from "../../routes/apis";
import { createProvisioningRouter } from "../../routes/provisioning-router";
import { requestJson } from "./http-request";

export const PROVISIONING_TEST_KEY = "provisioning-e2e-test-key-8d2f6b1a7c3e";
export const PROVISIONING_BASE = "/api/v1/admin/provisioning";
export const masterAuth = { authorization: `Bearer ${PROVISIONING_TEST_KEY}` };
export const bearer = (pat: string) => ({ authorization: `Bearer ${pat}` });

/**
 * Mirrors the order in app.ts: mcpBearerAuth, then the provisioning router (before any session middleware), then the
 * session-protected API behind a minimal isLoggedIn. There is no session middleware at all, so a request can only
 * be authenticated by a bearer token: a call without one proves that no cookie or e-mail step is involved.
 */
export const createTokenApiApp = () => {
  const app = express();
  app.use(express.json());
  app.use(mcpBearerAuth);
  app.use(PROVISIONING_BASE, createProvisioningRouter(createProvisioningRateLimiter(10_000)));
  app.use("/api/v1", (req: Request, res: Response, next: NextFunction) => {
    if (!(req as any).user) return res.status(401).send({ done: false });
    return next();
  }, apiRouter);
  return app;
};

export interface IProvisionedUser {
  userId: string;
  pat: string;
}

export interface IProvisioned {
  teamId: string;
  projectId: string;
  admin: IProvisionedUser;
  member: IProvisionedUser;
}

/** A new workspace with one project, an admin and a bot member, each with a service token. */
export const provisionWorkspace = async (server: http.Server): Promise<IProvisioned> => {
  const suffix = randomUUID();
  const workspace = await requestJson(server, "POST", `${PROVISIONING_BASE}/workspaces`, {
    headers: masterAuth,
    body: {
      idempotency_key: `ws-${suffix}`,
      name: `E2E ${suffix.slice(0, 8)}`,
      owner: { email: `owner.${suffix}@example.com`, name: "Olga Owner" },
      project: { name: "Onboarding" },
    },
  });
  expect(workspace.status).toBe(201);
  const teamId = workspace.body.body.workspace.team_id as string;
  const projectId = workspace.body.body.project.id as string;

  const addUser = async (label: string, role: string, isBot: boolean): Promise<IProvisionedUser> => {
    const res = await requestJson(server, "POST", `${PROVISIONING_BASE}/users`, {
      headers: masterAuth,
      body: {
        workspace: { idempotency_key: `ws-${suffix}` },
        idempotency_key: `user-${label}-${suffix}`,
        email: `${label}.${suffix}@example.com`,
        name: `${label} user`,
        role,
        is_bot: isBot,
        project_ids: [projectId],
      },
    });
    expect(res.status).toBe(201);
    const userId = res.body.body.user.id as string;

    const token = await requestJson(server, "POST", `${PROVISIONING_BASE}/tokens`, {
      headers: masterAuth,
      body: { team_id: teamId, user_id: userId, name: `${label} PAT`, idempotency_key: `token-${label}-${suffix}` },
    });
    expect(token.status).toBe(201);
    const pat = token.body.body.plaintext_token as string;
    expect(pat).toMatch(/^wlz_st_/);
    return { userId, pat };
  };

  return { teamId, projectId, admin: await addUser("admin", "admin", false), member: await addUser("bot", "member", true) };
};
