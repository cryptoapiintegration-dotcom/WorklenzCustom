import db from "../config/db";
import TasktemplatesController, {
  countTemplateTasksBeyondDepth,
  MAX_TASK_TEMPLATE_DEPTH,
} from "../controllers/task-templates-controller";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));
jest.mock("../decorators/handle-exceptions", () => ({
  __esModule: true,
  default:
    () =>
    (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
      descriptor,
}));

const query = db.query as jest.MockedFunction<typeof db.query>;
const user = { id: "user-1", team_id: "team-1", is_guest: false };
const templateId = "t1234567-89ab-cdef-0123-456789abcdef";

function buildNestedChain(levels: number): any[] {
  let node: any = { name: `Level ${levels}`, total_minutes: 0 };
  for (let level = levels - 1; level >= 1; level -= 1) {
    node = {
      name: `Level ${level}`,
      total_minutes: 0,
      sub_tasks: [node],
    };
  }
  return [node];
}

describe("TasktemplatesController depth validation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("counts tasks deeper than 3 levels accurately", () => {
    expect(MAX_TASK_TEMPLATE_DEPTH).toBe(3);
    expect(countTemplateTasksBeyondDepth(buildNestedChain(3))).toBe(0);
    expect(countTemplateTasksBeyondDepth(buildNestedChain(4))).toBe(1);
    expect(countTemplateTasksBeyondDepth(buildNestedChain(9))).toBe(6);
  });

  it("allows creating a template with up to 3 levels", async () => {
    query.mockResolvedValueOnce(
      createQueryResult([{ create_task_template: { id: templateId } }])
    );
    const res = createMockResponse();
    await TasktemplatesController.create(
      createMockRequest({
        user,
        body: { name: "Three Levels", tasks: buildNestedChain(3) },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("rejects creating a template deeper than 3 levels with 400", async () => {
    const res = createMockResponse();
    await TasktemplatesController.create(
      createMockRequest({
        user,
        body: { name: "Four Levels", tasks: buildNestedChain(4) },
      }),
      res
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.done).toBe(false);
    expect(res.body.message).toContain("3 levels");
    expect(res.body.message).toContain("1 task(s)");
    expect(query).not.toHaveBeenCalled();
  });

  it("allows updating a template with up to 3 levels", async () => {
    query
      .mockResolvedValueOnce(
        createQueryResult([
          {
            team_id: user.team_id,
            scope: "team",
            in_same_organization: true,
          },
        ])
      )
      .mockResolvedValueOnce(createQueryResult([{ update_task_template: {} }]));

    const res = createMockResponse();
    await TasktemplatesController.update(
      createMockRequest({
        user,
        params: { id: templateId },
        body: { name: "Three Levels Updated", tasks: buildNestedChain(3) },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("rejects updating a template deeper than 3 levels with 400", async () => {
    query.mockResolvedValueOnce(
      createQueryResult([
        {
          team_id: user.team_id,
          scope: "team",
          in_same_organization: true,
        },
      ])
    );

    const res = createMockResponse();
    await TasktemplatesController.update(
      createMockRequest({
        user,
        params: { id: templateId },
        body: { name: "Nine Levels Updated", tasks: buildNestedChain(9) },
      }),
      res
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.done).toBe(false);
    expect(res.body.message).toContain("3 levels");
    expect(res.body.message).toContain("6 task(s)");
    // Only the access query ran; update_task_template was not called
    expect(query).toHaveBeenCalledTimes(1);
  });
});
