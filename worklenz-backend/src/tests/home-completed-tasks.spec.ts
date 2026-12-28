import db from "../config/db";
import HomePageController from "../controllers/home-page-controller";
import { buildCompletedTasksQuery } from "../shared/home-completed-tasks";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));

const viewer = { teamId: "team", userId: "user", canSeeAllProjects: false, isAssigneeScopeExempt: true };

describe("recently completed assigned-by-me", () => {
  it.each([
    [{}, 20, 0],
    [{ size: "1000", index: "3" }, 100, 200],
    [{ size: "-5", index: "0" }, 1, 0],
    [{ size: "abc", index: "1.5" }, 20, 0],
  ])("pages %j as limit %i offset %i", async (query, limit, offset) => {
    const dbQuery = db.query as jest.Mock;
    dbQuery.mockResolvedValue({ rows: [] });
    const res: any = { set: jest.fn(), status: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis() };

    await HomePageController.getCompletedAssignedByMe({ user: { id: "user", team_id: "team" }, query } as any, res);

    expect(dbQuery.mock.calls[0][1].slice(-2)).toEqual([limit, offset]);
  });

  it("drops malformed filter ids instead of sending them to Postgres", () => {
    const { params } = buildCompletedTasksQuery(viewer, { projects: "nope", assignees: ["1; DROP TABLE tasks"] }, 10, 0);

    expect(params).toEqual(["team", "user", false, 10, 0]);
  });
});
