jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

import db from "../config/db";
import { checkTeamSubscriptionStatus } from "../shared/paddle-utils";

const query = db.query as jest.Mock;

describe("checkTeamSubscriptionStatus member limit override", () => {
  const originalMode = process.env.WORKLENZ_DEPLOYMENT_MODE;

  afterAll(() => {
    if (originalMode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
    else process.env.WORKLENZ_DEPLOYMENT_MODE = originalMode;
  });

  it.each([
    ["self_hosted", false, true],
    [undefined, false, true],
    ["cloud", false, false],
    // An override stored by an administrator stays in force in cloud.
    ["cloud", true, true],
  ])("in %p mode turns a stored override of %p into %p", async (mode, stored, expected) => {
    if (mode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
    else process.env.WORKLENZ_DEPLOYMENT_MODE = mode;
    query.mockResolvedValue({
      rows: [{ subscription_status: "trialing", subscription_type: "TRIAL", team_member_limit_override: stored }],
    });

    const data = await checkTeamSubscriptionStatus("team-1");

    expect(data.team_member_limit_override).toBe(expected);
    // Applied to the returned row only: the single query is the read.
    expect(query).toHaveBeenCalledTimes(1);
  });
});
