jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock("../passport/deserialize", () => ({ deserialize: jest.fn(), deserializeInTeam: jest.fn() }));
jest.mock("../shared/paddle-utils");
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));

import express from "express";
import http from "http";
import db from "../config/db";
import { deserialize } from "../passport/deserialize";
import { findMcpRoute } from "../mcp/route-allowlist";
import { SERVICE_TOKEN_PREFIX, hashToken } from "../mcp/tokens";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { PROVISIONING_API_KEY_ENV, createProvisioningRateLimiter } from "../middlewares/provisioning-master-key";
import { createProvisioningRouter } from "../routes/provisioning-router";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const KEY = "provisioning-test-key-9f3a1c7e5b2d4a60";
const PATH = "/api/v1/admin/provisioning/workspaces";

const createServer = (rateLimiter: express.RequestHandler = createProvisioningRateLimiter(1_000)) => {
  const app = express();
  app.use(express.json());
  app.use(mcpBearerAuth);
  app.use("/api/v1/admin/provisioning", createProvisioningRouter(rateLimiter));
  // Stand-in for the session-protected API behind the provisioning prefix.
  app.use((_req, res) => res.status(401).json({ done: false, message: "session required" }));
  return listen(app);
};

describe("provisioning master key middleware", () => {
  let server: http.Server;
  const originalKey = process.env[PROVISIONING_API_KEY_ENV];

  beforeEach(() => {
    process.env[PROVISIONING_API_KEY_ENV] = KEY;
  });

  afterEach(async () => {
    if (server) await closeServer(server);
    if (originalKey === undefined) delete process.env[PROVISIONING_API_KEY_ENV];
    else process.env[PROVISIONING_API_KEY_ENV] = originalKey;
  });

  it.each([undefined, "", "   "])("answers 503 on every route when the key is %p", async (value) => {
    if (value === undefined) delete process.env[PROVISIONING_API_KEY_ENV];
    else process.env[PROVISIONING_API_KEY_ENV] = value;
    server = await createServer();

    for (const [method, path] of [["POST", PATH], ["GET", PATH], ["POST", "/api/v1/admin/provisioning/users"]]) {
      const res = await requestJson(server, method, path, { headers: { authorization: `Bearer ${KEY}` } });
      expect(res.status).toBe(503);
    }
  });

  it.each([
    ["no credentials", {}],
    ["a wrong bearer key", { authorization: "Bearer wrong-key" }],
    ["a wrong X-Provisioning-Key", { "x-provisioning-key": "wrong-key" }],
    ["a prefix of the key", { authorization: `Bearer ${KEY.slice(0, -1)}` }],
    ["the key plus a suffix", { authorization: `Bearer ${KEY}x` }],
    ["a non-bearer scheme", { authorization: `Basic ${KEY}` }],
  ])("answers 401 with %s", async (_label, headers) => {
    server = await createServer();
    const res = await requestJson(server, "POST", PATH, { headers: headers as Record<string, string>, body: {} });
    expect(res.status).toBe(401);
    expect(res.raw).not.toContain(KEY);
  });

  it.each([
    ["Authorization: Bearer", { authorization: `Bearer ${KEY}` }],
    ["X-Provisioning-Key", { "x-provisioning-key": KEY }],
  ])("lets a request with the right key through (%s)", async (_label, headers) => {
    server = await createServer();
    const res = await requestJson(server, "GET", "/api/v1/admin/provisioning/nope", { headers });
    // Authenticated, so it reaches the router's own 404 instead of the session-protected fallback.
    expect(res.status).toBe(404);
  });

  it("counts failed authentication attempts against the rate limit", async () => {
    server = await createServer(createProvisioningRateLimiter(3));
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await requestJson(server, "POST", PATH, { headers: { authorization: "Bearer wrong" } })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);

    // The limit is shared with valid requests from the same IP.
    const valid = await requestJson(server, "GET", "/api/v1/admin/provisioning/nope", { headers: { authorization: `Bearer ${KEY}` } });
    expect(valid.status).toBe(429);
  });

  it("never writes the configured or the provided key to the logs", async () => {
    const wrongKey = "attacker-guess-0123456789abcdef";
    const sinks = [
      jest.spyOn(console, "log"), jest.spyOn(console, "error"), jest.spyOn(console, "warn"),
      jest.spyOn(console, "info"), jest.spyOn(process.stdout, "write"), jest.spyOn(process.stderr, "write"),
    ];
    server = await createServer();

    await requestJson(server, "POST", PATH, { headers: { authorization: `Bearer ${wrongKey}` }, body: {} });
    await requestJson(server, "POST", PATH, { headers: { "x-provisioning-key": wrongKey }, body: {} });
    await requestJson(server, "GET", "/api/v1/admin/provisioning/nope", { headers: { authorization: `Bearer ${KEY}` } });

    const output = sinks.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(" "))).join("\n");
    sinks.forEach((spy) => spy.mockRestore());
    expect(output).not.toContain(KEY);
    expect(output).not.toContain(wrongKey);
  });

  describe.each(["/users", "/tokens"])("POST %s", (suffix) => {
    const path = `/api/v1/admin/provisioning${suffix}`;

    it("answers 503 while the provisioning API is disabled", async () => {
      delete process.env[PROVISIONING_API_KEY_ENV];
      server = await createServer();

      const res = await requestJson(server, "POST", path, { headers: { authorization: `Bearer ${KEY}` }, body: {} });

      expect(res.status).toBe(503);
    });

    it("answers 401 without the master key and never reads the database", async () => {
      (db.query as jest.Mock).mockClear();
      server = await createServer();

      const missing = await requestJson(server, "POST", path, { body: {} });
      const wrong = await requestJson(server, "POST", path, { headers: { authorization: "Bearer wrong-key" }, body: {} });

      expect([missing.status, wrong.status]).toEqual([401, 401]);
      expect(db.query).not.toHaveBeenCalled();
    });

    it("reaches the handler with the master key (400 for an empty body, before any database access)", async () => {
      (db.query as jest.Mock).mockClear();
      server = await createServer();

      const res = await requestJson(server, "POST", path, { headers: { authorization: `Bearer ${KEY}` }, body: {} });

      expect(res.status).toBe(400);
      expect(res.body.done).toBe(false);
      expect(db.query).not.toHaveBeenCalled();
    });

    it("refuses a service token with 403", async () => {
      const token = `${SERVICE_TOKEN_PREFIX}abcdefghijklmnopqrstuvwxyz012345`;
      const id = "00000000-0000-0000-0000-000000000001";
      (db.query as jest.Mock).mockImplementation(async (sql: string, params: unknown[]) => ({
        rows: sql.includes("mcp_service_tokens") && params?.[0] === hashToken(token)
          ? [{ id, user_id: id, team_id: id, organization_id: id, scopes: ["read", "write"], client_name: "svc" }]
          : [],
      }));
      (deserialize as jest.Mock).mockImplementation((_user, done) => done(null, { id, team_id: id }));
      server = await createServer();

      const res = await requestJson(server, "POST", path, { headers: { authorization: `Bearer ${token}` }, body: {} });

      expect(res.status).toBe(403);
      expect(res.body.body).toEqual({ code: "route_not_allowed" });
    });
  });

  describe("MCP and service tokens", () => {
    const serviceToken = `${SERVICE_TOKEN_PREFIX}abcdefghijklmnopqrstuvwxyz012345`;

    it("keeps the provisioning prefix off the MCP route allowlist", () => {
      for (const method of ["GET", "POST", "PUT", "DELETE"]) {
        expect(findMcpRoute(method, PATH)).toBeNull();
        expect(findMcpRoute(method, "/api/v1/admin/provisioning/users")).toBeNull();
      }
    });

    it("refuses a valid service token with 403 and never reaches the router", async () => {
      const id = "00000000-0000-0000-0000-000000000001";
      (db.query as jest.Mock).mockImplementation(async (sql: string, params: unknown[]) => ({
        rows: sql.includes("mcp_service_tokens") && params?.[0] === hashToken(serviceToken)
          ? [{ id, user_id: id, team_id: id, organization_id: id, scopes: ["read", "write"], client_name: "svc" }]
          : [],
      }));
      (deserialize as jest.Mock).mockImplementation((_user, done) => done(null, { id, team_id: id }));
      server = await createServer();

      const res = await requestJson(server, "POST", PATH, { headers: { authorization: `Bearer ${serviceToken}` }, body: {} });

      expect(res.status).toBe(403);
      expect(res.body.body).toEqual({ code: "route_not_allowed" });
    });

    it("does not accept a service token as the master key", async () => {
      (db.query as jest.Mock).mockResolvedValue({ rows: [] });
      server = await createServer();

      const res = await requestJson(server, "POST", PATH, { headers: { "x-provisioning-key": serviceToken }, body: {} });

      expect(res.status).toBe(401);
    });
  });
});
