jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
  },
}));

jest.mock("../shared/email", () => ({
  sendEmail: jest.fn(),
}));

jest.mock("../shared/paddle-utils", () => {
  const actual = jest.requireActual("../shared/paddle-utils");
  return {
    ...actual,
    checkTeamSubscriptionStatus: jest.fn(),
  };
});

import db from "../config/db";
import { sendEmail } from "../shared/email";
import FileConstants from "../shared/file-constants";
import { sendRegisterAndJoinTeamInvitation } from "../shared/email-templates";
import { isValidateEmail } from "../shared/utils";
import TeamMembersController from "../controllers/team-members-controller";
import ProjectMembersController from "../controllers/project-members-controller";
import { checkTeamSubscriptionStatus } from "../shared/paddle-utils";
import { createMockRequest, createMockResponse } from "../tests/utils/express-mock";

describe("email alias '+' support", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  describe("isValidateEmail", () => {
    it("accepts emails with '+' aliases", () => {
      expect(isValidateEmail("user+ai1@domain.com")).toBe(true);
      expect(isValidateEmail("user+ai2@domain.com")).toBe(true);
    });
  });

  describe("sendRegisterAndJoinTeamInvitation", () => {
    it("URL-encodes '+' in email and user name query parameters", async () => {
      const query = jest.mocked(db.query);
      query
        .mockResolvedValueOnce({ rows: [{ id: "inv-1" }], rowCount: 1 } as never)
        .mockResolvedValueOnce({ rows: [{ logo_url: null }], rowCount: 1 } as never);

      jest.spyOn(FileConstants, "getEmailTemplate").mockReturnValue(
        '<a href="[VAR_HOSTNAME]/auth/signup?email=[VAR_EMAIL]&user=[VAR_USER_ID]&team=[VAR_TEAM_ID]&name=[VAR_USER_NAME]&project=[PROJECT_ID]">Join</a>',
      );

      await sendRegisterAndJoinTeamInvitation(
        "Owner",
        "User + One",
        "Team A",
        "team-1",
        "member-1",
        "user+ai1@domain.com",
        "proj-1",
      );

      expect(sendEmail).toHaveBeenCalledTimes(1);
      const emailArg = jest.mocked(sendEmail).mock.calls[0][0];
      expect(emailArg.to).toEqual(["user+ai1@domain.com"]);
      expect(emailArg.html).toContain("email=user%2Bai1%40domain.com");
      expect(emailArg.html).toContain("name=User%20%2B%20One");

      const hrefMatch = /href="([^"]+)"/.exec(emailArg.html || "");
      expect(hrefMatch).not.toBeNull();
      const parsed = new URL(hrefMatch![1]);
      expect(parsed.searchParams.get("email")).toBe("user+ai1@domain.com");
      expect(parsed.searchParams.get("name")).toBe("User + One");
    });
  });

  describe("alias isolation in member checks and invitations", () => {
    it("uses LOWER(TRIM(...)) in TeamMembersController and ProjectMembersController existence checks", async () => {
      const query = jest.mocked(db.query);
      query.mockResolvedValue({ rows: [{ exists: false }], rowCount: 1 } as never);

      await TeamMembersController.checkIfUserAlreadyExists("owner-1", "User+AI1@Domain.com");
      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining("LOWER(TRIM(tmi.email)) = LOWER(TRIM($1::TEXT))"),
        ["User+AI1@Domain.com", "owner-1"],
      );

      await ProjectMembersController.checkIfUserAlreadyExists("owner-1", "User+AI2@Domain.com");
      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining("LOWER(TRIM(tmi.email)) = LOWER(TRIM($1::TEXT))"),
        ["User+AI2@Domain.com", "owner-1"],
      );
    });

    it("does not collapse distinct '+' aliases of the same mailbox when inviting team members", async () => {
      jest.mocked(checkTeamSubscriptionStatus).mockResolvedValue({
        subscription_status: "active",
        subscription_type: "SELF_HOSTED",
      } as never);

      jest.spyOn(TeamMembersController, "checkIfEmailInTeam").mockImplementation(
        async (_teamId, email) => email === "user+ai1@domain.com",
      );
      jest.spyOn(TeamMembersController, "checkIfUserAlreadyExists").mockResolvedValue(false);
      const createOrInviteSpy = jest
        .spyOn(TeamMembersController, "createOrInviteMembers")
        .mockResolvedValue([{ team_member_id: "tm-2", email: "user+ai2@domain.com" }]);

      const req = createMockRequest({
        body: {
          emails: ["user+ai1@domain.com", "user+ai2@domain.com"],
          role_name: "Member",
        },
        user: {
          id: "owner-1",
          team_id: "team-1",
          owner_id: "owner-1",
          owner: true,
        },
      });
      const res = createMockResponse();

      await TeamMembersController.create(req, res);

      expect(createOrInviteSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          emails: ["user+ai2@domain.com"],
        }),
        expect.anything(),
      );
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true }));
    });
  });
});
