jest.mock("../config/db", () => {
  const query = jest.fn();
  // Transaction statements are not under test: only the data queries consume the mocked results.
  const connect = jest.fn(async () => ({
    query: async (sql: string, params?: unknown[]) =>
      /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? { rows: [] } : query(sql, params),
    release: jest.fn(),
  }));
  return { __esModule: true, default: { query, connect } };
});

jest.mock("../passport/deserialize", () => ({
  deserialize: jest.fn(),
  deserializeInTeam: jest.fn(),
}));

jest.mock("../mcp/rate-limit", () => ({
  checkRateLimit: jest.fn(),
}));

jest.mock("../mcp/audit", () => ({
  recordToolCall: jest.fn().mockResolvedValue(true),
}));

import db from "../config/db";
import { deserialize } from "../passport/deserialize";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { checkRateLimit } from "../mcp/rate-limit";
import { recordToolCall } from "../mcp/audit";
import { isMcpEnabled } from "../mcp/config";
import { revokeConnectionsForTeamMember, revokeConnectionsForUserInTeam } from "../mcp/connections";
import { findMcpRoute } from "../mcp/route-allowlist";
import { SERVICE_TOKEN_PREFIX, hashToken } from "../mcp/tokens";
import { ServiceTokenService } from "../services/webhooks/service-token.service";
import WebhooksController from "../controllers/webhooks-controller";
import { canUseFeature } from "../shared/entitlements/gates";

const mockedDb = db as unknown as { query: jest.Mock };
const mockedDeserialize = deserialize as jest.Mock;
const mockedRateLimit = checkRateLimit as jest.Mock;
const mockedRecordToolCall = recordToolCall as jest.Mock;

function makeRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null,
    setHeader: jest.fn((k: string, v: string) => { res.headers[k] = v; }),
    status: jest.fn().mockImplementation((code: number) => {
      res.statusCode = code;
      return res;
    }),
    send: jest.fn().mockImplementation((payload: unknown) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
}

describe("Service tokens, self-hosted mcp_hosted & mcpBearerAuth", () => {
  const prevMode = process.env.WORKLENZ_DEPLOYMENT_MODE;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
  });

  afterAll(() => {
    if (prevMode === undefined) {
      delete process.env.WORKLENZ_DEPLOYMENT_MODE;
    } else {
      process.env.WORKLENZ_DEPLOYMENT_MODE = prevMode;
    }
  });

  it("allows mcp_hosted in self_hosted deployment mode", () => {
    const user = { id: "u-1", team_id: "t-1", subscription_type: "SELF_HOSTED" } as any;
    expect(canUseFeature(user, "mcp_hosted")).toBe(true);
  });

  it("creates, rotates and revokes service tokens via ServiceTokenService", async () => {
    mockedDb.query.mockResolvedValueOnce({
      rows: [{
        id: "st-1",
        team_id: "t-1",
        organization_id: "org-1",
        user_id: "u-1",
        name: "Emplair Connector",
        token_prefix: "wlz_st_abcdefg",
        scopes: ["read", "write"],
        last_used_at: null,
        expires_at: null,
        revoked_at: null,
        created_at: "2026-12-14T10:00:00Z",
        updated_at: "2026-12-14T10:00:00Z",
      }],
    });

    const created = await ServiceTokenService.createToken({
      teamId: "t-1",
      organizationId: "org-1",
      userId: "u-1",
      name: "Emplair Connector",
    });

    expect(created.token.startsWith(SERVICE_TOKEN_PREFIX)).toBe(true);
    const insertArgs = mockedDb.query.mock.calls[0][1];
    expect(insertArgs[5]).toBe(hashToken(created.token));

    mockedDb.query
      .mockResolvedValueOnce({ rows: [{ user_id: "u-1", name: "Emplair Connector" }] })
      .mockResolvedValueOnce({ rows: [{ id: "st-1" }] });
    const result = await ServiceTokenService.rotateToken("t-1", "st-1", "u-1");
    expect(result?.rotated.token.startsWith(SERVICE_TOKEN_PREFIX)).toBe(true);
    expect(result?.rotated.token).not.toBe(created.token);

    mockedDb.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "st-1" }] });
    const revoked = await ServiceTokenService.revokeToken("t-1", "st-1", "u-1");
    expect(revoked).toEqual({ id: "st-1" });
  });

  it("exposes token endpoints on WebhooksController with validation", async () => {
    const res = makeRes();
    await WebhooksController.createToken(
      { user: { id: "u-1", team_id: "t-1", organization_id: "org-1" }, body: { name: "" } } as any,
      res,
    );
    expect(res.statusCode).toBe(400);

    mockedDb.query.mockResolvedValueOnce({ rows: [] });
    const res404 = makeRes();
    await WebhooksController.rotateToken(
      { user: { id: "u-1", team_id: "t-1" }, params: { id: "00000000-0000-0000-0000-000000000001" } } as any,
      res404,
    );
    expect(res404.statusCode).toBe(404);
  });

  it("authenticates wlz_st_ service token in self_hosted mode without mcp_connections rate-limit FK", async () => {
    const plainToken = `${SERVICE_TOKEN_PREFIX}testtoken1234567890`;
    mockedDb.query
      .mockResolvedValueOnce({
        rows: [{
          id: "st-10",
          user_id: "u-1",
          team_id: "t-1",
          organization_id: "org-1",
          scopes: ["read", "write"],
          client_name: "Emplair",
        }],
      })
      .mockResolvedValueOnce({ rows: [] }); // last_used_at update

    mockedDeserialize.mockImplementation((_user: unknown, cb: (err: unknown, user: unknown) => void) => {
      cb(null, { id: "u-1", team_id: "t-1", is_guest: false, subscription_type: "SELF_HOSTED" });
    });

    const req: any = {
      method: "PUT",
      path: "/api/v1/task-comments/11111111-1111-1111-1111-111111111111",
      originalUrl: "/api/v1/task-comments/11111111-1111-1111-1111-111111111111",
      headers: { authorization: `Bearer ${plainToken}` },
    };
    const res = makeRes();
    const next = jest.fn();

    await mcpBearerAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.mcpAuth).toEqual({
      connectionId: "st-10",
      userId: "u-1",
      teamId: "t-1",
      organizationId: "org-1",
      scopes: ["read", "write"],
      clientName: "Emplair",
      isServiceToken: true,
    });
    expect(mockedRateLimit).not.toHaveBeenCalled();
    expect(mockedDb.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE mcp_service_tokens SET last_used_at"),
      ["st-10"],
    );
  });

  it("rejects revoked or expired service token with 401", async () => {
    mockedDb.query.mockResolvedValueOnce({ rows: [] });

    const req: any = {
      method: "GET",
      originalUrl: "/api/v1/projects",
      headers: { authorization: `Bearer ${SERVICE_TOKEN_PREFIX}revoked` },
    };
    const res = makeRes();
    const next = jest.fn();

    await mcpBearerAuth(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("expands route-allowlist for comments, attachments, webhooks, dependencies while keeping token management session-only", () => {
    const uuid = "11111111-1111-1111-1111-111111111111";
    expect(findMcpRoute("PUT", `/api/v1/task-comments/${uuid}`)?.scope).toBe("write");
    expect(findMcpRoute("DELETE", `/api/v1/task-comments/${uuid}/${uuid}`)?.scope).toBe("write");
    expect(findMcpRoute("POST", "/api/v1/attachments/tasks")?.scope).toBe("write");
    expect(findMcpRoute("POST", "/api/v1/attachments/tasks/presign")?.scope).toBe("write");
    expect(findMcpRoute("POST", "/api/v1/attachments/tasks/confirm")?.scope).toBe("write");
    expect(findMcpRoute("DELETE", `/api/v1/attachments/tasks/${uuid}`)?.scope).toBe("write");
    expect(findMcpRoute("GET", "/api/v1/attachments/download?id=123")?.scope).toBe("read");
    expect(findMcpRoute("GET", "/api/v1/webhooks")?.scope).toBe("read");
    expect(findMcpRoute("POST", "/api/v1/webhooks")?.scope).toBe("write");
    expect(findMcpRoute("POST", `/api/v1/webhooks/${uuid}/ping`)?.scope).toBe("write");
    expect(findMcpRoute("GET", `/api/v1/webhooks/${uuid}/deliveries`)?.scope).toBe("read");
    expect(findMcpRoute("POST", "/api/v1/task-dependencies")?.scope).toBe("write");
    expect(findMcpRoute("DELETE", `/api/v1/task-dependencies/${uuid}`)?.scope).toBe("write");
    expect(findMcpRoute("GET", "/api/v1/webhooks/tokens")).toBeNull();
    expect(findMcpRoute("POST", "/api/v1/webhooks/tokens")).toBeNull();
  });

  it("audits direct API calls with wlz_st_ via recordToolCall and skips rate-limit", async () => {
    const plainToken = `${SERVICE_TOKEN_PREFIX}audit1234567890`;
    mockedDb.query
      .mockResolvedValueOnce({
        rows: [{
          id: "st-20",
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

    const listeners: Record<string, () => void> = {};
    const res: any = {
      ...makeRes(),
      writableFinished: true,
      statusCode: 200,
      on: jest.fn((event: string, fn: () => void) => { listeners[event] = fn; }),
    };
    const req: any = {
      method: "GET",
      path: "/api/v1/projects",
      originalUrl: "/api/v1/projects",
      headers: { authorization: `Bearer ${plainToken}` },
    };
    const next = jest.fn();

    await mcpBearerAuth(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockedRateLimit).not.toHaveBeenCalled();
    listeners.finish?.();
    expect(mockedRecordToolCall).toHaveBeenCalledWith(expect.objectContaining({
      tool: "api:GET /api/v1/projects",
      scope: "read",
      result: "success",
    }));
  });

  it("allows wlz_st_ even when ENABLE_MCP=false and revokes service tokens with member removal", async () => {
    const prevEnableMcp = process.env.ENABLE_MCP;
    try {
      process.env.ENABLE_MCP = "false";
      expect(isMcpEnabled()).toBe(false);

      const plainToken = `${SERVICE_TOKEN_PREFIX}mcpdisabled123456`;
      mockedDb.query
        .mockResolvedValueOnce({
          rows: [{
            id: "st-disabled",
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

      const req: any = {
        method: "GET",
        path: "/api/v1/projects",
        originalUrl: "/api/v1/projects",
        headers: { authorization: `Bearer ${plainToken}` },
      };
      const res = makeRes();
      const next = jest.fn();

      await mcpBearerAuth(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.mcpAuth?.isServiceToken).toBe(true);

      mockedDb.query.mockResolvedValue({ rows: [] });
      await revokeConnectionsForTeamMember("tm-1", "actor-1");
      await revokeConnectionsForUserInTeam("u-1", "t-1", "actor-1");

      const queries = mockedDb.query.mock.calls.map(c => String(c[0]));
      expect(queries.some(q => q.includes("UPDATE mcp_service_tokens st"))).toBe(true);
      expect(queries.some(q => q.includes("UPDATE mcp_service_tokens\n"))).toBe(true);

      // rotateToken SQL includes expiry check
      mockedDb.query.mockResolvedValueOnce({ rows: [] });
      const expiredRotate = await ServiceTokenService.rotateToken("t-1", "st-expired", "u-1");
      expect(expiredRotate).toBeNull();
      expect(String(mockedDb.query.mock.calls.at(-1)?.[0])).toContain("expires_at > NOW()");
    } finally {
      if (prevEnableMcp === undefined) {
        delete process.env.ENABLE_MCP;
      } else {
        process.env.ENABLE_MCP = prevEnableMcp;
      }
    }
  });

  it("revokes an expired service token without filtering by expires_at > NOW()", async () => {
    mockedDb.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: "st-expired" }] });

    const revoked = await ServiceTokenService.revokeToken("t-1", "st-expired", "u-1");

    expect(revoked).toEqual({ id: "st-expired" });
    const sql = String(mockedDb.query.mock.calls.at(-1)?.[0]);
    expect(sql).toContain("UPDATE mcp_service_tokens");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).not.toContain("expires_at > NOW()");
  });
});
