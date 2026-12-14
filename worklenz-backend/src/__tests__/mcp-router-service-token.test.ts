import express from "express";
import http from "http";

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    pool: {
      connect: jest.fn(),
    },
  },
}));

jest.mock("../passport/deserialize", () => ({
  deserialize: jest.fn(),
  deserializeInTeam: jest.fn(),
}));

jest.mock("../mcp/audit", () => ({
  recordToolCall: jest.fn().mockResolvedValue(true),
}));

import db from "../config/db";
import { deserialize } from "../passport/deserialize";
import mcpRouter from "../mcp/mcp-router";
import * as rateLimitModule from "../mcp/rate-limit";
import { checkRateLimit } from "../mcp/rate-limit";
import { SERVICE_TOKEN_PREFIX } from "../mcp/tokens";

const mockedDb = db as unknown as { query: jest.Mock; pool: { connect: jest.Mock } };
const mockedDeserialize = deserialize as jest.Mock;

describe("POST /mcp with wlz_st_ service token (P1-8)", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
    const app = express();
    app.use(express.json());
    app.get("/api/v1/projects", (_req, res) => {
      res.json({ done: true, body: { total: 0, data: [] } });
    });
    app.use("/mcp", mcpRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("checkRateLimit returns allowed=true for isServiceToken without touching mcp_rate_reservations", async () => {
    const res = await checkRateLimit({
      connectionId: "st-1",
      userId: "u-1",
      teamId: "t-1",
      organizationId: "org-1",
      scopes: ["read", "write"],
      clientName: "Emplair",
      isServiceToken: true,
    }, "write", 1);

    expect(res.allowed).toBe(true);
    expect(mockedDb.pool.connect).not.toHaveBeenCalled();
  });

  it("handles POST /mcp tools/list with wlz_st_ without 500 FK error", async () => {
    mockedDb.query
      .mockResolvedValueOnce({
        rows: [{
          id: "st-99",
          user_id: "u-1",
          team_id: "t-1",
          organization_id: "org-1",
          scopes: ["read", "write"],
          client_name: "Emplair",
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    mockedDeserialize.mockImplementation((_user: unknown, cb: (err: unknown, user: unknown) => void) => {
      cb(null, { id: "u-1", team_id: "t-1", is_guest: false, subscription_type: "SELF_HOSTED" });
    });

    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${SERVICE_TOKEN_PREFIX}live_test_token`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    });

    expect(response.status).toBe(200);
    expect(mockedDb.pool.connect).not.toHaveBeenCalled();
  });

  it("handles POST /mcp tools/call with wlz_st_ bypassing checkRateLimit and mcp_rate_reservations", async () => {
    const checkRateLimitSpy = jest.spyOn(rateLimitModule, "checkRateLimit");
    try {
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            id: "st-99",
            user_id: "u-1",
            team_id: "t-1",
            organization_id: "org-1",
            scopes: ["read", "write"],
            client_name: "Emplair",
          }],
        })
        .mockResolvedValueOnce({ rows: [] });

      mockedDeserialize.mockImplementation((_user: unknown, cb: (err: unknown, user: unknown) => void) => {
        cb(null, { id: "u-1", team_id: "t-1", is_guest: false, subscription_type: "SELF_HOSTED" });
      });

      const response = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${SERVICE_TOKEN_PREFIX}live_test_token`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "list_projects",
            arguments: {},
          },
        }),
      });

      expect(response.status).toBe(200);
      const body = await response.json() as { result?: { isError?: boolean } };
      expect(body.result?.isError).not.toBe(true);
      expect(checkRateLimitSpy).not.toHaveBeenCalled();
      expect(mockedDb.pool.connect).not.toHaveBeenCalled();
    } finally {
      checkRateLimitSpy.mockRestore();
    }
  });
});
