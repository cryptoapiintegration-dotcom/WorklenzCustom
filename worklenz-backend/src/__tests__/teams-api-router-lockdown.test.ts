/**
 * Guards the wiring of the team-creation lockdown on the real teams router:
 * only POST / carries the flag guard; activate/list stay unaffected.
 */
jest.mock("../controllers/teams-controller", () => ({
  __esModule: true,
  default: {
    create: () => undefined,
    get: () => undefined,
    getTeamInvites: () => undefined,
    activate: () => undefined,
    update: () => undefined,
  },
}));
jest.mock("../controllers/guest-seat-controller", () => ({
  __esModule: true,
  default: { getUsage: () => undefined },
}));
jest.mock("../middlewares/validators/teams-activate-body-validator", () => ({
  __esModule: true,
  default: () => undefined,
}));
jest.mock("../middlewares/validators/team-owner-or-admin-validator", () => ({
  __esModule: true,
  default: () => undefined,
}));

import teamsApiRouter from "../routes/apis/teams-api-router";
import { rejectTeamCreationWhenDisabled } from "../shared/public-config";

function handlersFor(method: string, path: string): Function[] {
  const layer = (teamsApiRouter as any).stack.find(
    (l: any) => l.route?.path === path && l.route.methods[method],
  );
  return layer.route.stack.map((s: any) => s.handle);
}

describe("teams api router lockdown wiring", () => {
  it("guards POST /teams first", () => {
    expect(handlersFor("post", "/")[0]).toBe(rejectTeamCreationWhenDisabled);
  });

  it("does not guard activate or list", () => {
    expect(handlersFor("put", "/activate")).not.toContain(rejectTeamCreationWhenDisabled);
    expect(handlersFor("get", "/")).not.toContain(rejectTeamCreationWhenDisabled);
  });
});
