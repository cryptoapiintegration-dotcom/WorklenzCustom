jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn() },
}));

import db from "../config/db";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import TasksController from "../controllers/tasks-controller";
import { buildTaskSearchQuery } from "../shared/task-search-query-builder";
import { parseUpdatedAfter, UPDATED_AFTER_ERROR_MESSAGE } from "../shared/updated-after";

const mockedDb = db as unknown as { query: jest.Mock; connect: jest.Mock };

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

const makeRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.send = (body: unknown) => {
    res.body = body;
    return res;
  };
  return res;
};

describe("parseUpdatedAfter", () => {
  it("reports an absent parameter", () => {
    expect(parseUpdatedAfter(undefined)).toEqual({ present: false });
  });

  it.each([
    ["2026-05-01T12:30:45Z", "2026-05-01T12:30:45.000000Z"],
    ["2026-05-01T12:30:45.5Z", "2026-05-01T12:30:45.500000Z"],
    ["2026-05-01T12:30:45.123456Z", "2026-05-01T12:30:45.123456Z"],
    ["2026-05-01T12:30:45.123456789Z", "2026-05-01T12:30:45.123456Z"],
    ["2026-05-01T14:30:45+02:00", "2026-05-01T12:30:45.000000Z"],
    ["2026-05-01T05:00:45.250000-07:30", "2026-05-01T12:30:45.250000Z"],
    ["2026-05-01T00:30:00+01:00", "2026-04-30T23:30:00.000000Z"],
    ["2024-02-29T00:00:00Z", "2024-02-29T00:00:00.000000Z"],
  ])("normalizes %s to UTC (%s)", (input, expected) => {
    expect(parseUpdatedAfter(input)).toEqual({ present: true, valid: true, value: expected });
  });

  it.each([
    ["empty string", ""],
    ["whitespace", " "],
    ["date only", "2026-05-01"],
    ["no designator", "2026-05-01T12:30:45"],
    ["space separator", "2026-05-01 12:30:45Z"],
    ["lowercase designator", "2026-05-01T12:30:45z"],
    ["offset without colon", "2026-05-01T12:30:45+0200"],
    ["hour-only offset", "2026-05-01T12:30:45+02"],
    ["epoch seconds", "1767268245"],
    ["epoch milliseconds", "1767268245000"],
    ["month 13", "2026-13-01T00:00:00Z"],
    ["day 30 of February", "2026-02-30T00:00:00Z"],
    ["non-leap Feb 29", "2026-02-29T00:00:00Z"],
    ["hour 24", "2026-05-01T24:00:00Z"],
    ["leap second", "2026-05-01T12:30:60Z"],
    ["minute 60", "2026-05-01T12:60:00Z"],
    ["offset hour 24", "2026-05-01T12:00:00+24:00"],
    ["offset minute 60", "2026-05-01T12:00:00+01:60"],
    ["year 0000", "0000-05-01T12:00:00Z"],
    ["trailing text", "2026-05-01T12:30:45Z; DROP TABLE tasks"],
    ["leading text", "x2026-05-01T12:30:45Z"],
    ["array", ["2026-05-01T12:30:45Z"]],
    ["two values", ["2026-05-01T12:30:45Z", "2026-05-02T12:30:45Z"]],
    ["object", { gte: "2026-05-01T12:30:45Z" }],
    ["number", 1767268245],
    ["null", null],
  ])("rejects %s", (_name, input) => {
    expect(parseUpdatedAfter(input)).toEqual({ present: true, valid: false, message: UPDATED_AFTER_ERROR_MESSAGE });
  });
});

describe("TasksControllerV2.getQuery with updated_after", () => {
  const getQuery = (options: Record<string, unknown>) =>
    (TasksControllerV2 as any).getQuery(USER_ID, { group: "status", ...options }, PROJECT_ID) as {
      query: string;
      params: unknown[];
    };

  it("does not change the query when updated_after is absent", () => {
    const { query, params } = getQuery({});
    expect(query).not.toContain("updated_at >=");
    expect(query).not.toContain("t.updated_at ASC, t.id ASC");
    expect(query).toContain("ROW_NUMBER() OVER (ORDER BY status_sort_order ASC, t.sort_order, t.created_at)");
    expect(params).toEqual([USER_ID, PROJECT_ID]);
  });

  it("binds the normalized cursor as a parameter and forces (updated_at, id) ordering", () => {
    const { query, params } = getQuery({ updated_after: "2026-05-01T14:30:45.123456+02:00" });
    expect(params).toEqual([USER_ID, PROJECT_ID, "2026-05-01T12:30:45.123456Z"]);
    expect(query).toContain("t.updated_at >= $3::timestamptz");
    expect(query).not.toContain("2026-05-01");
    expect(query).toContain("ROW_NUMBER() OVER (ORDER BY t.updated_at ASC, t.id ASC, t.sort_order, t.created_at)");
  });

  it("ignores a requested sort field and order while the cursor is present", () => {
    const { query } = getQuery({ updated_after: "2026-05-01T00:00:00Z", field: "name", order: "desc" });
    expect(query).toContain("ORDER BY t.updated_at ASC, t.id ASC, t.sort_order");
    expect(query).not.toContain("t.name DESC");
  });

  it("keeps later bound parameters (search) aligned after the cursor parameter", () => {
    const { query, params } = getQuery({ updated_after: "2026-05-01T00:00:00Z", search: "abc" });
    expect(params).toEqual([USER_ID, PROJECT_ID, "2026-05-01T00:00:00.000000Z", "%abc%"]);
    expect(query).toContain("t.updated_at >= $3::timestamptz");
    expect(query).toContain("t.name ILIKE $4");
  });

  it("rejects an invalid value instead of interpolating it", () => {
    expect(() => getQuery({ updated_after: "2026-05-01'; DROP TABLE tasks;--" })).toThrow(/updated_after/);
  });
});

describe("updated_after validation in the handlers", () => {
  beforeEach(() => {
    mockedDb.query.mockReset();
  });

  const request = (updatedAfter: unknown) =>
    ({
      user: { id: USER_ID, team_id: "team", owner: true, is_admin: true },
      params: { id: PROJECT_ID },
      query: { updated_after: updatedAfter, projectId: PROJECT_ID, taskId: PROJECT_ID, searchQuery: "x" },
    }) as any;

  const handlers: Array<[string, (req: any, res: any) => Promise<unknown>]> = [
    ["getList", (req, res) => TasksControllerV2.getList(req, res)],
    ["getTasksOnly", (req, res) => TasksControllerV2.getTasksOnly(req, res)],
    ["getTasksV3", (req, res) => TasksControllerV2.getTasksV3(req, res)],
    ["searchTasks", (req, res) => TasksControllerV2.searchTasks(req, res)],
    ["quickSearch", (req, res) => TasksController.quickSearch(req, res)],
  ];

  describe.each(handlers)("%s", (_name, handler) => {
    it.each([
      ["empty", ""],
      ["date-only", "2026-05-01"],
      ["epoch", "1767268245"],
      ["array", ["2026-05-01T00:00:00Z", "2026-05-02T00:00:00Z"]],
      ["object", { a: "b" }],
      ["garbage", "yesterday"],
    ])("returns 400 for %s and runs no query", async (_label, value) => {
      const res = makeRes();
      await handler(request(value), res);
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatchObject({ done: false, message: UPDATED_AFTER_ERROR_MESSAGE });
      expect(mockedDb.query).not.toHaveBeenCalled();
    });
  });
});

describe("search endpoints with updated_after", () => {
  it("builds the dependency/search query unchanged without the cursor", () => {
    const { query, params } = buildTaskSearchQuery("abc", PROJECT_ID, "task-1", { clause: "", params: [] });
    expect(query).not.toContain("updated_at");
    expect(params).toEqual(["%abc%", PROJECT_ID, "task-1"]);
  });

  it("filters, orders and returns updated_at with the cursor, after the scope parameters", () => {
    const { query, params } = buildTaskSearchQuery(
      "abc",
      PROJECT_ID,
      "task-1",
      { clause: "t.id IN ($4)", params: ["member-1"] },
      "2026-05-01T12:30:45.123456Z"
    );
    expect(params).toEqual(["%abc%", PROJECT_ID, "task-1", "member-1", "2026-05-01T12:30:45.123456Z"]);
    expect(query).toContain("AND t.updated_at >= $5::timestamptz");
    expect(query).toContain("ORDER BY t.updated_at ASC, t.id ASC");
    expect(query).toContain("t.updated_at");
  });

  describe("quickSearch", () => {
    beforeEach(() => {
      mockedDb.query.mockReset();
      mockedDb.query.mockResolvedValue({ rows: [], rowCount: 0 });
    });

    const run = async (query: Record<string, unknown>) => {
      const res = makeRes();
      await TasksController.quickSearch(
        { user: { id: USER_ID, team_id: "team", owner: true, is_admin: true }, query } as any,
        res
      );
      expect(res.statusCode).toBe(200);
      return mockedDb.query.mock.calls[0] as [string, unknown[]];
    };

    it("keeps the default order (updated_at DESC) without the cursor", async () => {
      const [sql, params] = await run({ search: "abc" });
      expect(sql).toContain("ORDER BY t.updated_at DESC");
      expect(sql).not.toContain("updated_at >=");
      expect(params).not.toContain("2026-05-01T12:30:45.000000Z");
    });

    it("applies the cursor as a bound parameter and orders by (updated_at, id) ascending", async () => {
      const [sql, params] = await run({ search: "abc", updated_after: "2026-05-01T12:30:45Z", size: "10" });
      expect(sql).toMatch(/t\.updated_at >= \$\d+::timestamptz/);
      expect(sql).toContain("ORDER BY t.updated_at ASC, t.id ASC");
      expect(sql).not.toContain("2026-05-01");
      expect(params).toContain("2026-05-01T12:30:45.000000Z");
      // LIMIT/OFFSET placeholders still point at the size/offset values.
      const limitMatch = /LIMIT \$(\d+) OFFSET \$(\d+)/.exec(sql);
      expect(limitMatch).not.toBeNull();
      expect(params[Number(limitMatch![1]) - 1]).toBe(10);
      expect(params[Number(limitMatch![2]) - 1]).toBe(0);
    });
  });
});
