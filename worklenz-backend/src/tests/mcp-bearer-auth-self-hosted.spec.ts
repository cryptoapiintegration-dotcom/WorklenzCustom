/**
 * mcp_hosted is a Business feature, but a self-hosted installation is licensed at deployment level
 * (legacy-plan-sources.ts gives every organization the bundled self_hosted/Business source), so a
 * free-plan user must pass mcpBearerAuth there. Cloud mode must still require Business.
 * The sibling mcp-bearer-auth.spec.ts forces `cloud` at the top of its file, hence this separate
 * file; the deployment mode is set per test because it is read on every call.
 */
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn(), isLocalServer: () => false }));
jest.mock("../shared/paddle-utils");
jest.mock("../passport/deserialize", () => ({ deserialize: jest.fn(), deserializeInTeam: jest.fn() }));
jest.mock("../mcp/rate-limit", () => ({ checkRateLimit: jest.fn().mockResolvedValue({ allowed: true }) }));
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));

import db from "../config/db";
import { deserialize } from "../passport/deserialize";
import { mcpBearerAuth } from "../middlewares/mcp-bearer-auth";
import { ACCESS_TOKEN_PREFIX, SERVICE_TOKEN_PREFIX } from "../mcp/tokens";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedDb = db as jest.Mocked<typeof db>;
const mockedDeserialize = deserialize as jest.Mock;

const freeUser = { id: "u-1", team_id: "t-1", is_guest: false, subscription_type: "FREE" };
const businessUser = { id: "u-1", team_id: "t-1", is_guest: false, subscription_type: "PADDLE", plan_name: "Business Plan" };

const run = async (tokenPrefix: string, user: Record<string, unknown>) => {
  mockedDb.query
    .mockResolvedValueOnce(createQueryResult([{
      id: "tok-1", user_id: "u-1", team_id: "t-1", organization_id: "o-1", scopes: ["read", "write"], client_name: "Integration",
    }]))
    .mockResolvedValue(createQueryResult([]));
  mockedDeserialize.mockImplementation((_u, done) => done(null, user));
  const req = createMockRequest({
    headers: { authorization: `Bearer ${tokenPrefix}abc123` },
    method: "POST",
    originalUrl: "/api/v1/tasks",
    path: "/api/v1/tasks",
  });
  const res = createMockResponse();
  const next = jest.fn();
  await mcpBearerAuth(req, res, next);
  return { req, res, next };
};

describe("mcpBearerAuth and the mcp_hosted feature by deployment mode", () => {
  const previousMode = process.env.WORKLENZ_DEPLOYMENT_MODE;

  beforeEach(() => {
    jest.resetAllMocks();
    (jest.requireMock("../mcp/rate-limit").checkRateLimit as jest.Mock).mockResolvedValue({ allowed: true });
    (jest.requireMock("../mcp/audit").recordToolCall as jest.Mock).mockResolvedValue(true);
  });

  afterAll(() => {
    if (previousMode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
    else process.env.WORKLENZ_DEPLOYMENT_MODE = previousMode;
  });

  describe("self_hosted", () => {
    it.each([
      ["explicit self_hosted", "self_hosted"],
      ["unset (the default mode)", undefined],
    ])("accepts a free-plan user with a service token when the mode is %s", async (_label, mode) => {
      if (mode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
      else process.env.WORKLENZ_DEPLOYMENT_MODE = mode;

      const { req, res, next } = await run(SERVICE_TOKEN_PREFIX, freeUser);

      expect(res.statusCode).toBe(200);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.user).toMatchObject({ id: "u-1", team_id: "t-1" });
      expect(req.mcpAuth).toMatchObject({ isServiceToken: true, teamId: "t-1" });
    });

    it("accepts a free-plan user with an OAuth access token too", async () => {
      process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
      const { res, next } = await run(ACCESS_TOKEN_PREFIX, freeUser);
      expect(res.statusCode).toBe(200);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("still refuses guests", async () => {
      process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
      const { res, next } = await run(SERVICE_TOKEN_PREFIX, { ...freeUser, is_guest: true });
      expect(res.statusCode).toBe(403);
      expect(res.body.body.code).toBe("guest_not_allowed");
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("cloud", () => {
    beforeEach(() => {
      process.env.WORKLENZ_DEPLOYMENT_MODE = "cloud";
    });

    it("refuses a free-plan user with 403 plan_required", async () => {
      const { res, next } = await run(SERVICE_TOKEN_PREFIX, freeUser);
      expect(res.statusCode).toBe(403);
      expect(res.body.body.code).toBe("plan_required");
      expect(next).not.toHaveBeenCalled();
    });

    it("refuses a free-plan user with an OAuth access token", async () => {
      const { res, next } = await run(ACCESS_TOKEN_PREFIX, freeUser);
      expect(res.statusCode).toBe(403);
      expect(res.body.body.code).toBe("plan_required");
      expect(next).not.toHaveBeenCalled();
    });

    it("accepts a Business subscriber", async () => {
      const { res, next } = await run(SERVICE_TOKEN_PREFIX, businessUser);
      expect(res.statusCode).toBe(200);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });
});
