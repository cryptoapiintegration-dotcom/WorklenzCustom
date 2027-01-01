jest.mock("../services/notifications/task-event-notifications.service");
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock("../redis/client", () => ({
  redisClient: { isOpen: false, get: jest.fn(), setEx: jest.fn(), del: jest.fn() },
}));

import db from "../config/db";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedDb = db as unknown as { query: jest.Mock };

const TASK = "11111111-1111-4111-8111-111111111111";
const PARENT = "22222222-2222-4222-8222-222222222222";
const STATUS = "33333333-3333-4333-8333-333333333333";

const convert = async (body: Record<string, unknown>) => {
  const req = createMockRequest({ user: { id: "u-1", team_id: "t-1" }, body });
  const res = createMockResponse();
  await TasksControllerV2.convertToSubtask(req, res);
  return { req, res };
};

const updatesIssued = () =>
  mockedDb.query.mock.calls.filter(([sql]) => /^\s*UPDATE tasks/i.test(String(sql)));

describe("TasksControllerV2.convertToSubtask parent scoping (reachable with a bearer token)", () => {
  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    mockedDb.query.mockReset();
    mockedDb.query.mockResolvedValue(createQueryResult([]));
  });

  it("refuses a parent that lives in another project (and so possibly another workspace)", async () => {
    mockedDb.query.mockResolvedValueOnce(createQueryResult([{ project_id: "p-a", parent_project_id: "p-b" }]));
    const { res } = await convert({ id: TASK, project_id: "p-a", parent_task_id: PARENT, group_by: "status", to_group_id: STATUS });
    expect(res.statusCode).toBe(400);
    expect(updatesIssued()).toHaveLength(0);
  });

  it("refuses a parent that does not exist", async () => {
    mockedDb.query.mockResolvedValueOnce(createQueryResult([]));
    const { res } = await convert({ id: TASK, project_id: "p-a", parent_task_id: PARENT, group_by: "status", to_group_id: STATUS });
    expect(res.statusCode).toBe(400);
    expect(updatesIssued()).toHaveLength(0);
  });

  it("refuses malformed identifiers without touching the database", async () => {
    const { res } = await convert({ id: TASK, project_id: "p-a", parent_task_id: "not-a-uuid", group_by: "status" });
    expect(res.statusCode).toBe(400);
    expect(mockedDb.query).not.toHaveBeenCalled();
  });

  it("converts when the parent is in the same project and takes the project from the task, not the body", async () => {
    mockedDb.query
      .mockResolvedValueOnce(createQueryResult([{ project_id: "p-a", parent_project_id: "p-a" }]))
      .mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }]));
    const { req } = await convert({ id: TASK, project_id: "p-forged", parent_task_id: PARENT, group_by: "status", to_group_id: STATUS });
    const [update] = updatesIssued();
    expect(update).toBeDefined();
    expect(update[1]).toEqual([TASK, "p-a", PARENT, STATUS]);
    expect(req.body.project_id).toBe("p-a");
  });

  it("derives the project from the task even when no parent is given", async () => {
    mockedDb.query
      .mockResolvedValueOnce(createQueryResult([{ project_id: "p-a", parent_project_id: null }]))
      .mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }]));
    const { req } = await convert({ id: TASK, project_id: "p-forged", group_by: "status", to_group_id: STATUS });
    expect(req.body.project_id).toBe("p-a");
    expect(updatesIssued()[0][1]).toEqual([TASK, "p-a", undefined, STATUS]);
  });

  it("refuses a task that does not exist even without a parent", async () => {
    mockedDb.query.mockResolvedValueOnce(createQueryResult([]));
    const { res } = await convert({ id: TASK, project_id: "p-a", group_by: "status", to_group_id: STATUS });
    expect(res.statusCode).toBe(400);
    expect(updatesIssued()).toHaveLength(0);
  });

  it.each(["status", "phase", "priority"])("refuses a %s target group that is not in the task's project", async (groupBy) => {
    mockedDb.query
      .mockResolvedValueOnce(createQueryResult([{ project_id: "p-a", parent_project_id: "p-a" }]))
      .mockResolvedValueOnce(createQueryResult([]));
    const { res } = await convert({ id: TASK, parent_task_id: PARENT, group_by: groupBy, to_group_id: STATUS });
    expect(res.statusCode).toBe(400);
    expect(updatesIssued()).toHaveLength(0);
    const [groupSql, groupParams] = mockedDb.query.mock.calls[1];
    expect(String(groupSql)).toMatch(/project_id = \$2|task_priorities/);
    expect(groupParams[0]).toBe(STATUS);
  });

  it("refuses a malformed target group without querying it", async () => {
    mockedDb.query.mockResolvedValueOnce(createQueryResult([{ project_id: "p-a", parent_project_id: "p-a" }]));
    const { res } = await convert({ id: TASK, parent_task_id: PARENT, group_by: "status", to_group_id: "nope" });
    expect(res.statusCode).toBe(400);
    expect(mockedDb.query).toHaveBeenCalledTimes(1);
  });
});
