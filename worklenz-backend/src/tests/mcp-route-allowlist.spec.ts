process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
process.env.FRONTEND_URL = "app.example.com";

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));
jest.mock("../shared/utils", () => ({ log_error: jest.fn(), isLocalServer: () => false }));
jest.mock("../shared/paddle-utils");
jest.mock("../passport/deserialize", () => ({ deserialize: jest.fn(), deserializeInTeam: jest.fn() }));
jest.mock("../mcp/rate-limit", () => ({ checkRateLimit: jest.fn() }));
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));

import db from "../config/db";
import { deserialize } from "../passport/deserialize";
import { checkRateLimit } from "../mcp/rate-limit";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { MCP_ROUTES, findMcpRoute } from "../mcp/route-allowlist";
import { SERVICE_TOKEN_PREFIX } from "../mcp/tokens";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedDb = db as jest.Mocked<typeof db>;
const mockedDeserialize = deserialize as jest.Mock;

const U = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";

type Sample = [method: string, path: string, scope: "read" | "write"];

/**
 * One concrete request for every allowlist entry. The completeness test below fails when an entry
 * is added to MCP_ROUTES without a sample here, so this table cannot silently fall behind.
 */
const SAMPLES: Sample[] = [
  // MCP transport (the only routes where a write verb needs just the read scope)
  ["POST", "/mcp", "read"],
  ["GET", "/mcp", "read"],
  ["DELETE", "/mcp", "read"],

  // projects
  ["GET", "/api/v1/projects", "read"],
  ["POST", "/api/v1/projects", "write"],
  ["GET", "/api/v1/project-statuses", "read"],
  ["GET", "/api/v1/clients", "read"],
  ["GET", `/api/v1/projects/${U}`, "read"],
  ["PUT", `/api/v1/projects/${U}`, "write"],
  ["GET", `/api/v1/projects/overview/${U}`, "read"],
  ["GET", `/api/v1/projects/members/${U}`, "read"],

  // project / team members
  ["GET", `/api/v1/project-members/${U}`, "read"],
  ["POST", "/api/v1/project-members", "write"],
  ["DELETE", `/api/v1/project-members/${U}`, "write"],
  ["GET", "/api/v1/team-members", "read"],
  ["GET", "/api/v1/team-members/list", "read"],
  ["GET", "/api/v1/team-members/all", "read"],
  ["GET", `/api/v1/team-members/project/${U}`, "read"],

  // task lists and search
  ["GET", `/api/v1/tasks/list/v2/${U}`, "read"],
  ["GET", `/api/v1/tasks/list/v3/${U}`, "read"],
  ["GET", `/api/v1/tasks/project/${U}`, "read"],
  ["GET", `/api/v1/tasks/kanban/${U}`, "read"],
  ["GET", `/api/v1/tasks/assignees/${U}`, "read"],
  ["GET", "/api/v1/tasks/search?projectId=" + U, "read"],
  ["GET", "/api/v1/home/tasks", "read"],
  ["GET", "/api/v1/tasks/quick-search", "read"],
  ["GET", `/api/v1/sub-tasks/${U}`, "read"],
  ["GET", `/api/v1/sub-tasks/names/${U}`, "read"],

  // task detail and comments
  ["GET", `/api/v1/tasks/info?task_id=${U}`, "read"],
  ["GET", `/api/v1/task-comments/${U}`, "read"],
  ["GET", `/api/v1/task-comments/resolve/${U}`, "read"],
  ["PUT", `/api/v1/task-comments/reaction/${U}`, "write"],
  ["PUT", `/api/v1/task-comments/${U}`, "write"],
  ["DELETE", `/api/v1/task-comments/${U}/${V}`, "write"],
  ["POST", "/api/v1/task-comments/attachment", "write"],
  ["GET", "/api/v1/task-comments/download?id=1", "read"],
  ["DELETE", `/api/v1/task-comments/attachment/${U}/${V}`, "write"],
  ["POST", "/api/v1/task-comments", "write"],
  ["PATCH", `/api/v1/task-comments/${U}/assign`, "write"],
  ["PATCH", `/api/v1/task-comments/${U}/resolve`, "write"],
  ["PATCH", `/api/v1/task-comments/${U}/reopen`, "write"],

  // attachments
  ["GET", `/api/v1/attachments/tasks/${U}`, "read"],
  ["GET", `/api/v1/attachments/project/${U}`, "read"],
  ["GET", "/api/v1/attachments/download?id=1", "read"],
  ["POST", "/api/v1/attachments/tasks", "write"],
  ["POST", "/api/v1/attachments/tasks/presign", "write"],
  ["POST", "/api/v1/attachments/tasks/confirm", "write"],
  ["DELETE", `/api/v1/attachments/tasks/${U}`, "write"],

  // task dependencies
  ["GET", `/api/v1/task-dependencies/${U}`, "read"],
  ["POST", "/api/v1/task-dependencies", "write"],
  ["DELETE", `/api/v1/task-dependencies/${U}`, "write"],
  ["GET", `/api/v1/tasks/dependency-status?taskId=${U}`, "read"],

  // labels
  ["GET", "/api/v1/labels", "read"],
  ["GET", `/api/v1/labels/tasks/${U}`, "read"],
  ["GET", `/api/v1/labels/project/${U}`, "read"],
  ["POST", "/api/v1/labels", "write"],
  ["PUT", `/api/v1/labels/tasks/${U}`, "write"],
  ["PUT", `/api/v1/labels/team/${U}`, "write"],
  ["DELETE", `/api/v1/labels/team/${U}`, "write"],
  ["PUT", `/api/v1/tasks/labels/${U}`, "write"],

  // webhooks management (not token management)
  ["GET", "/api/v1/webhooks", "read"],
  ["POST", "/api/v1/webhooks", "write"],
  ["GET", "/api/v1/webhooks/events", "read"],
  ["GET", `/api/v1/webhooks/${U}`, "read"],
  ["PUT", `/api/v1/webhooks/${U}`, "write"],
  ["PATCH", `/api/v1/webhooks/${U}`, "write"],
  ["DELETE", `/api/v1/webhooks/${U}`, "write"],
  ["POST", `/api/v1/webhooks/${U}/rotate-secret`, "write"],
  ["POST", `/api/v1/webhooks/${U}/ping`, "write"],
  ["GET", `/api/v1/webhooks/${U}/deliveries`, "read"],

  // phases
  ["GET", "/api/v1/task-phases", "read"],
  ["POST", "/api/v1/task-phases", "write"],
  ["PUT", `/api/v1/task-phases/${U}`, "write"],
  ["DELETE", `/api/v1/task-phases/${U}`, "write"],
  ["POST", `/api/v1/task-phases/${U}/start`, "write"],
  ["POST", `/api/v1/task-phases/${U}/complete`, "write"],

  // time, budget, notifications, todos
  ["GET", "/api/v1/task-time-log/my-summary", "read"],
  ["GET", "/api/v1/task-time-log/my-time-log-entries", "read"],
  ["GET", `/api/v1/task-time-log/task/${U}`, "read"],
  ["GET", `/api/v1/project-finance/project/${U}/tasks`, "read"],
  ["GET", "/api/v1/notifications", "read"],
  ["GET", "/api/v1/todo-list", "read"],
  ["POST", "/api/v1/todo-list", "write"],
  ["PUT", `/api/v1/todo-list/status/${U}`, "write"],
  ["POST", "/api/v1/task-time-log", "write"],

  // statuses and priorities
  ["GET", "/api/v1/statuses", "read"],
  ["GET", "/api/v1/statuses/categories", "read"],
  ["GET", "/api/v1/task-priorities", "read"],
  ["POST", "/api/v1/statuses", "write"],
  ["PUT", "/api/v1/statuses/order", "write"],
  ["PUT", `/api/v1/statuses/color/${U}`, "write"],
  ["PUT", `/api/v1/statuses/name/${U}`, "write"],
  ["PUT", `/api/v1/statuses/category/${U}`, "write"],
  ["PUT", `/api/v1/statuses/${U}`, "write"],
  ["DELETE", `/api/v1/statuses/${U}`, "write"],

  // task create / update / delete
  ["PUT", `/api/v1/tasks/status/${U}/${V}`, "write"],
  ["PUT", `/api/v1/tasks/${U}`, "write"],
  ["PUT", `/api/v1/tasks/${U}/group`, "write"],
  ["PUT", `/api/v1/tasks/duration/${U}`, "write"],
  ["POST", "/api/v1/tasks", "write"],
  ["POST", "/api/v1/tasks/quick-task", "write"],
  ["DELETE", `/api/v1/tasks/${U}`, "write"],
  ["POST", "/api/v1/tasks/convert-to-subtask", "write"],
  ["POST", "/api/v1/tasks/move-subtask", "write"],
  ...["status", "members", "assign-me", "label", "priority", "phase", "due-date", "start-date", "delete", "archive"]
    .map((action): Sample => ["PUT", `/api/v1/tasks/bulk/${action}`, "write"]),

  // checklists
  ["GET", `/api/v1/task-checklists/${U}`, "read"],
  ["POST", "/api/v1/task-checklists", "write"],
  ["PUT", "/api/v1/task-checklists/reorder", "write"],
  ["PUT", `/api/v1/task-checklists/${U}`, "write"],
  ["PATCH", `/api/v1/task-checklists/${U}`, "write"],
  ["DELETE", `/api/v1/task-checklists/${U}`, "write"],
  ["POST", `/api/v1/task-checklists/${U}/items`, "write"],
  ["PUT", `/api/v1/task-checklists/${U}/items/reorder`, "write"],
  ["PUT", `/api/v1/task-checklists/items/${U}`, "write"],
  ["PATCH", `/api/v1/task-checklists/items/${U}`, "write"],
  ["DELETE", `/api/v1/task-checklists/items/${U}`, "write"],

  // custom fields
  ["GET", `/api/v1/custom-columns?project_id=${U}`, "read"],
  ["GET", `/api/v1/custom-columns/${U}`, "read"],
  ["GET", `/api/v1/custom-columns/project/${U}/columns`, "read"],
  ["PUT", `/api/v1/tasks/${U}/custom-column`, "write"],
];

/**
 * Routes that must never be reachable with a bearer token, whatever its scopes: token management,
 * auth/profile, billing, team and organisation admin, invitations, client-portal admin, the admin
 * panel and the CSRF endpoint. Several lookalikes check that the allowlist is not matched loosely.
 */
const DENIED: Array<[method: string, path: string]> = [
  // comment read state belongs to a person's session
  ["POST", `/api/v1/task-comments/${U}/read`],
  // token management: a read-only token must not be able to mint a write token
  ["GET", "/api/v1/webhooks/tokens"],
  ["POST", "/api/v1/webhooks/tokens"],
  ["POST", `/api/v1/webhooks/tokens/${U}/rotate`],
  ["DELETE", `/api/v1/webhooks/tokens/${U}`],
  ["GET", "/api/v1/mcp/connections"],
  ["POST", `/api/v1/mcp/connections/${U}/revoke`],
  ["DELETE", `/api/v1/mcp/connections/${U}`],
  ["POST", "/api/v1/mcp/oauth/authorize"],
  ["POST", "/api/v1/mcp/oauth/token"],
  ["GET", "/mcp/connections"],
  ["POST", "/mcp/anything"],
  // auth, password, profile, CSRF
  ["POST", "/secure/login"],
  ["POST", "/secure/change-password"],
  ["GET", "/secure/logout"],
  ["GET", "/csrf-token"],
  ["GET", "/api/v1/account"],
  ["PUT", "/api/v1/account"],
  ["GET", "/api/v1/users"],
  ["PUT", `/api/v1/users/${U}`],
  ["GET", "/api/v1/settings"],
  ["PUT", "/api/v1/settings/profile"],
  // billing and plans
  ["GET", "/api/v1/billing"],
  ["POST", "/api/v1/billing/checkout"],
  ["GET", "/api/v1/subscriptions"],
  ["GET", "/api/v1/plans"],
  ["POST", "/api/v1/plan-trials"],
  // team / organisation admin and invitations
  ["GET", "/api/v1/admin-center/organization"],
  ["PUT", "/api/v1/admin-center/organization"],
  ["GET", "/api/v1/teams"],
  ["POST", "/api/v1/teams"],
  ["PUT", "/api/v1/teams"],
  ["POST", "/api/v1/team-members"],
  ["DELETE", `/api/v1/team-members/${U}`],
  ["PUT", `/api/v1/team-members/${U}`],
  ["GET", "/api/v1/team-management"],
  ["POST", "/api/v1/project-members/invite"],
  ["POST", "/api/v1/project-members/invitation-link"],
  ["PUT", "/api/v1/project-members/invitation-link/revoke"],
  ["GET", "/api/v1/job-titles"],
  // client portal admin and the admin panel
  ["GET", "/api/v1/client-portal"],
  ["POST", "/api/v1/client-portal/clients"],
  ["GET", "/api/client-portal/admin"],
  ["GET", "/api/imports"],
  // intentionally not allowlisted project routes
  ["DELETE", `/api/v1/projects/${U}`],
  ["GET", `/api/v1/statuses/${U}`],
  ["POST", "/api/v1/tasks/move-project"],
  // custom column definitions stay session-only
  ["POST", "/api/v1/custom-columns"],
  ["PUT", `/api/v1/custom-columns/${U}`],
  ["DELETE", `/api/v1/custom-columns/${U}`],
  ["GET", "/api/v1/custom-columns/a-column-key"],
  ["GET", `/api/v1/tasks/${U}/custom-column`],
  // lookalikes and wildcard probes
  ["GET", "/api/v1/anything"],
  ["GET", "/api/v1/projects/anything"],
  ["GET", "/api/v1/projects/../webhooks/tokens"],
  ["GET", `/api/v1/projects/${U}/../../billing`],
  ["GET", `/api/v1/tasks/${U}`],
  ["PATCH", `/api/v1/tasks/${U}`],
  ["GET", "/API/V1/webhooks/tokens"],
  ["GET", "//api/v1/webhooks/tokens"],
  ["GET", "/api/v2/projects"],
];

const serviceToken = (suffix: string) => `${SERVICE_TOKEN_PREFIX}${suffix}`;

const runWithScopes = async (scopes: string[], method: string, path: string) => {
  mockedDb.query
    .mockResolvedValueOnce(createQueryResult([{
      id: "st-1", user_id: "u-1", team_id: "t-1", organization_id: "o-1", scopes, client_name: "Integration",
    }]))
    .mockResolvedValue(createQueryResult([]));
  const req = createMockRequest({
    headers: { authorization: `Bearer ${serviceToken("table-driven-token")}` },
    method,
    originalUrl: path,
    path: path.split("?")[0],
  });
  const res = createMockResponse();
  const next = jest.fn();
  await mcpBearerAuth(req, res, next);
  return { req, res, next };
};

describe("MCP/PAT route allowlist", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockedDb.query.mockResolvedValue(createQueryResult([]));
    mockedDeserialize.mockImplementation((_u, done) =>
      done(null, { id: "u-1", team_id: "t-1", is_guest: false, subscription_type: "FREE" }));
    (checkRateLimit as jest.Mock).mockResolvedValue({ allowed: true });
  });

  describe("inventory", () => {
    it("has a sample request for every allowlisted route and no entry is shadowed by an earlier one", () => {
      const uncovered = MCP_ROUTES.filter((route) =>
        !SAMPLES.some(([method, path]) =>
          findMcpRoute(method, path) === route));
      expect(uncovered.map((r) => `${r.method} ${r.pattern}`)).toEqual([]);
    });

    it("resolves each sample to the scope it declares", () => {
      for (const [method, path, scope] of SAMPLES) {
        const route = findMcpRoute(method, path);
        expect({ method, path, scope: route?.scope }).toEqual({ method, path, scope });
      }
    });

    it("grants the read scope to GET and the write scope to every other verb (except the /mcp transport)", () => {
      for (const route of MCP_ROUTES) {
        const isTransport = route.pattern.source === "^\\/mcp$";
        const expected = isTransport || route.method === "GET" ? "read" : "write";
        expect({ route: `${route.method} ${route.pattern}`, scope: route.scope })
          .toEqual({ route: `${route.method} ${route.pattern}`, scope: expected });
      }
    });

    it("is anchored on both ends and never a wildcard over /api/v1", () => {
      for (const route of MCP_ROUTES) {
        expect(route.pattern.source.startsWith("^")).toBe(true);
        expect(route.pattern.source.endsWith("$")).toBe(true);
        expect(route.pattern.source).not.toMatch(/\.[*+]/);
      }
    });
  });

  describe("scope enforcement by mcpBearerAuth with a read-only service token", () => {
    it.each(SAMPLES.filter(([, , scope]) => scope === "write"))(
      "refuses %s %s with 403 insufficient_scope before loading the user",
      async (method, path) => {
        const { res, next } = await runWithScopes(["read"], method, path);
        expect(res.statusCode).toBe(403);
        expect(res.body.body.code).toBe("insufficient_scope");
        expect(next).not.toHaveBeenCalled();
        expect(mockedDeserialize).not.toHaveBeenCalled();
      },
    );

    // The /mcp transport takes the read scope even for POST/DELETE, so it is covered by the read case.
    it.each(SAMPLES.filter(([, , scope]) => scope === "read"))(
      "accepts %s %s",
      async (method, path) => {
        const { req, res, next } = await runWithScopes(["read"], method, path);
        expect(res.statusCode).toBe(200);
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.mcpAuth).toMatchObject({ isServiceToken: true, scopes: ["read"], teamId: "t-1" });
      },
    );

    it.each(SAMPLES.filter(([, , scope]) => scope === "write"))(
      "accepts %s %s once the token also has the write scope",
      async (method, path) => {
        const { res, next } = await runWithScopes(["read", "write"], method, path);
        expect(res.statusCode).toBe(200);
        expect(next).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe("deny list", () => {
    it.each(DENIED)("refuses %s %s with 403 route_not_allowed even for a read+write token", async (method, path) => {
      const { res, next } = await runWithScopes(["read", "write"], method, path);
      expect(res.statusCode).toBe(403);
      expect(res.body.body.code).toBe("route_not_allowed");
      expect(next).not.toHaveBeenCalled();
      expect(mockedDeserialize).not.toHaveBeenCalled();
    });

    it("also refuses the deny list for an OAuth connection token", async () => {
      mockedDb.query.mockResolvedValueOnce(createQueryResult([{
        id: "c-1", user_id: "u-1", team_id: "t-1", organization_id: "o-1", scopes: ["read", "write"], client_name: "Claude",
      }]));
      const req = createMockRequest({
        headers: { authorization: "Bearer wlz_at_oauthtoken" },
        method: "POST",
        originalUrl: "/api/v1/webhooks/tokens",
      });
      const res = createMockResponse();
      const next = jest.fn();
      await mcpBearerAuth(req, res, next);
      expect(res.statusCode).toBe(403);
      expect(res.body.body.code).toBe("route_not_allowed");
      expect(next).not.toHaveBeenCalled();
    });

    it("keeps every denied route out of MCP_ROUTES", () => {
      for (const [method, path] of DENIED) {
        expect({ method, path, route: findMcpRoute(method, path) }).toEqual({ method, path, route: null });
      }
    });
  });
});
