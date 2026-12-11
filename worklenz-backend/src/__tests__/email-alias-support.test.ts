import fs from "fs";
import path from "path";

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    pool: {
      connect: jest.fn(),
    },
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

jest.mock("../services/audit-log.service", () => ({
  resolveOrganizationIdForUserId: jest.fn().mockResolvedValue(null),
  logAuditEvent: jest.fn(),
}));

import db from "../config/db";
import { sendEmail } from "../shared/email";
import FileConstants from "../shared/file-constants";
import { sendRegisterAndJoinTeamInvitation } from "../shared/email-templates";
import { isValidateEmail } from "../shared/utils";
import TeamMembersController from "../controllers/team-members-controller";
import ProjectMembersController from "../controllers/project-members-controller";
import AdminCenterTeamsController from "../controllers/admin-center/admin-center-teams-controller";
import { clearEmailInvitations } from "../passport/deserialize";
import projectMemberInviteValidator from "../middlewares/validators/project-member-invite-validator";
import signUpValidator from "../middlewares/validators/sign-up-validator";
import resetEmailValidator from "../middlewares/validators/reset-email-validator";
import setupValidator from "../middlewares/validators/setup-validator";
import { checkTeamSubscriptionStatus } from "../shared/paddle-utils";
import { createMockRequest, createMockResponse } from "../tests/utils/express-mock";

describe("email alias '+' support", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    jest.mocked(db.query).mockReset();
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

    it("renders the real unregistered-team-invitation-notification.html template without double-encoding '&' in userName", async () => {
      const query = jest.mocked(db.query);
      query
        .mockResolvedValueOnce({ rows: [{ id: "inv-real-1" }], rowCount: 1 } as never)
        .mockResolvedValueOnce({ rows: [{ logo_url: null }], rowCount: 1 } as never);

      const templatePath = path.join(
        __dirname,
        "../../worklenz-email-templates/unregistered-team-invitation-notification.html",
      );
      const realTemplate = fs.readFileSync(templatePath, "utf8");
      jest.spyOn(FileConstants, "getEmailTemplate").mockReturnValue(realTemplate);

      await sendRegisterAndJoinTeamInvitation(
        "Owner",
        "Alice & Bob",
        "Team & Co",
        "team-1",
        "member-1",
        "user+ai1@domain.com",
        "proj-1",
      );

      expect(sendEmail).toHaveBeenCalledTimes(1);
      const emailArg = jest.mocked(sendEmail).mock.calls[0][0];
      expect(emailArg.html).toContain("name=Alice%20%26%20Bob");
      expect(emailArg.html).not.toContain("Alice%20%26amp%3B%20Bob");
      expect(emailArg.html).toContain("email=user%2Bai1%40domain.com");

      const hrefMatches = [...(emailArg.html || "").matchAll(/href="([^"]*\/auth\/signup\?[^"]+)"/g)];
      expect(hrefMatches.length).toBeGreaterThanOrEqual(2);
      for (const match of hrefMatches) {
        const parsed = new URL(match[1]);
        expect(parsed.searchParams.get("email")).toBe("user+ai1@domain.com");
        expect(parsed.searchParams.get("name")).toBe("Alice & Bob");
      }
    });
  });

  describe("clearEmailInvitations", () => {
    it("deletes pending email invitations using LOWER(TRIM(...))", async () => {
      const query = jest.mocked(db.query);
      query.mockResolvedValueOnce({ rows: [], rowCount: 1 } as never);

      await clearEmailInvitations("  User+AI1@Domain.com  ", "team-1");

      expect(query).toHaveBeenCalledWith(
        "DELETE FROM email_invitations WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND team_id = $2;",
        ["  User+AI1@Domain.com  ", "team-1"],
      );
    });
  });

  describe("alias isolation in member checks and invitations", () => {
    it("uses LOWER(TRIM(...)) in TeamMembersController, ProjectMembersController, and AdminCenterTeamsController checks", async () => {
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

      await (
        AdminCenterTeamsController as unknown as {
          checkIfUserActiveInOtherTeams: (ownerId: string, email: string) => Promise<boolean>;
        }
      ).checkIfUserActiveInOtherTeams("owner-1", "User+AI3@Domain.com");
      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining("LOWER(TRIM(tmi.email)) = LOWER(TRIM($1::TEXT))"),
        ["User+AI3@Domain.com", "owner-1"],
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

  describe("addTeamMember email normalization", () => {
    it("normalizes and deduplicates emails before calling createOrInviteMembers", async () => {
      jest.mocked(checkTeamSubscriptionStatus).mockResolvedValue({
        subscription_status: "active",
        is_custom: true,
      } as never);
      const createOrInviteSpy = jest
        .spyOn(TeamMembersController, "createOrInviteMembers")
        .mockResolvedValue([{ team_member_id: "tm-1", email: "user+ai1@domain.com" }]);

      const req = createMockRequest({
        params: { id: "team-1" },
        body: {
          emails: ["  User+AI1@Domain.com  ", "user+ai1@domain.com"],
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

      await TeamMembersController.addTeamMember(req, res);

      expect(createOrInviteSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          emails: ["user+ai1@domain.com"],
        }),
        expect.anything(),
      );
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true }));
    });

    it("rejects invalid emails in addTeamMember", async () => {
      const createOrInviteSpy = jest.spyOn(TeamMembersController, "createOrInviteMembers");

      const req = createMockRequest({
        params: { id: "team-1" },
        body: {
          emails: ["not-an-email"],
        },
        user: {
          id: "owner-1",
          team_id: "team-1",
          owner_id: "owner-1",
          owner: true,
        },
      });
      const res = createMockResponse();

      await TeamMembersController.addTeamMember(req, res);

      expect(createOrInviteSpy).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: false }));
    });
  });

  describe("acceptTeamInvitationByLink email normalization", () => {
    it("normalizes email before member checks, createOrInviteMembers, and invitation_link_usage", async () => {
      const poolClient = {
        query: jest.fn().mockResolvedValue({ rows: [{ acquired: true }], rowCount: 1 }),
        release: jest.fn(),
      };
      jest.mocked(db.pool.connect).mockResolvedValue(poolClient as never);

      const query = jest.mocked(db.query);
      query
        .mockResolvedValueOnce({
          rows: [
            {
              is_valid: true,
              team_id: "team-1",
              link_id: "link-1",
              job_title_id: null,
              role_name: "Member",
              is_admin: false,
            },
          ],
          rowCount: 1,
        } as never) // validate_invitation_link
        .mockResolvedValueOnce({
          rows: [{ id: "owner-1", name: "Owner", team_name: "Team A", owner_id: "owner-1" }],
          rowCount: 1,
        } as never) // ownerQuery
        .mockResolvedValueOnce({ rows: [{ exists: false }], rowCount: 1 } as never) // emailExistsQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 1 } as never); // usageQuery

      const existsSpy = jest
        .spyOn(TeamMembersController, "checkIfUserAlreadyExists")
        .mockResolvedValue(false);
      const activeSpy = jest
        .spyOn(TeamMembersController, "checkIfUserActiveInOtherTeams")
        .mockResolvedValue(false);
      jest.mocked(checkTeamSubscriptionStatus).mockResolvedValue({
        subscription_status: "active",
        subscription_type: "SELF_HOSTED",
      } as never);
      const createOrInviteSpy = jest
        .spyOn(TeamMembersController, "createOrInviteMembers")
        .mockResolvedValue([{ team_member_id: "tm-1", email: "user+ai1@domain.com" }]);

      const req = createMockRequest({
        params: { token: "tok-1" },
        body: { name: "Alice", email: "  User+AI1@Domain.com  " },
        user: undefined,
      });
      req.get = jest.fn().mockReturnValue("jest-agent");
      const res = createMockResponse();

      await TeamMembersController.acceptTeamInvitationByLink(req, res);

      expect(existsSpy).toHaveBeenCalledWith("owner-1", "user+ai1@domain.com");
      expect(activeSpy).toHaveBeenCalledWith("owner-1", "user+ai1@domain.com");
      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("team_member_info_view"),
        ["user+ai1@domain.com", "team-1"],
      );
      expect(createOrInviteSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          emails: ["user+ai1@domain.com"],
        }),
        expect.anything(),
      );
      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining("INSERT INTO invitation_link_usage"),
        ["link-1", undefined, "tm-1", "user+ai1@domain.com", "Alice", undefined, "jest-agent"],
      );
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true }));
    });

    it("rejects invalid email without querying database", async () => {
      const req = createMockRequest({
        params: { token: "tok-1" },
        body: { name: "Alice", email: "invalid-email" },
      });
      const res = createMockResponse();

      await TeamMembersController.acceptTeamInvitationByLink(req, res);

      expect(db.query).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: false }));
    });
  });

  describe("acceptProjectInvitationByLink email normalization", () => {
    it("normalizes email before member checks, createOrInviteMembers, and invitation_link_usage", async () => {
      const query = jest.mocked(db.query);
      query
        .mockResolvedValueOnce({
          rows: [
            {
              is_valid: true,
              team_id: "team-1",
              project_id: "proj-1",
              link_id: "plink-1",
              job_title_id: null,
              role_name: "Member",
              is_admin: false,
              access_level: "MEMBER",
            },
          ],
          rowCount: 1,
        } as never) // validate_invitation_link
        .mockResolvedValueOnce({
          rows: [{ id: "owner-1", name: "Owner", team_name: "Team A", owner_id: "owner-1" }],
          rowCount: 1,
        } as never) // ownerQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as never) // emailExistsQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 0 } as never) // existingProjectMemberQuery
        .mockResolvedValueOnce({ rows: [], rowCount: 1 } as never); // usageQuery

      const existsSpy = jest
        .spyOn(ProjectMembersController, "checkIfUserAlreadyExists")
        .mockResolvedValue(false);
      jest.mocked(checkTeamSubscriptionStatus).mockResolvedValue({
        subscription_status: "active",
        subscription_type: "SELF_HOSTED",
      } as never);
      const createTeamMemberSpy = jest
        .spyOn(TeamMembersController, "createOrInviteMembers")
        .mockResolvedValue([{ team_member_id: "tm-1", email: "user+ai2@domain.com" }]);
      const createProjectMemberSpy = jest
        .spyOn(ProjectMembersController, "createOrInviteMembers")
        .mockResolvedValue({ member: { id: "pm-1" } } as never);

      const req = createMockRequest({
        params: { token: "ptok-1" },
        body: { name: "Bob", email: "  User+AI2@Domain.com  " },
        user: undefined,
      });
      req.get = jest.fn().mockReturnValue("jest-agent");
      const res = createMockResponse();

      await ProjectMembersController.acceptProjectInvitationByLink(req, res);

      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("team_member_info_view"),
        ["user+ai2@domain.com", "team-1"],
      );
      expect(existsSpy).toHaveBeenCalledWith("owner-1", "user+ai2@domain.com");
      expect(createTeamMemberSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          emails: ["user+ai2@domain.com"],
        }),
        expect.anything(),
      );
      expect(createProjectMemberSpy).toHaveBeenCalled();
      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining("INSERT INTO invitation_link_usage"),
        ["plink-1", undefined, "tm-1", "pm-1", "user+ai2@domain.com", "Bob", undefined, "jest-agent"],
      );
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true }));
    });

    it("rejects invalid email without querying database", async () => {
      const req = createMockRequest({
        params: { token: "ptok-1" },
        body: { name: "Bob", email: "  " },
      });
      const res = createMockResponse();

      await ProjectMembersController.acceptProjectInvitationByLink(req, res);

      expect(db.query).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: false }));
    });
  });

  describe("email validators whitespace trimming and normalization", () => {
    it("projectMemberInviteValidator trims and lowercases email and rejects non-strings, whitespace-only, and invalid strings", () => {
      const next = jest.fn();
      const req = createMockRequest({
        body: { project_id: "proj-1", email: "  User+AI1@Domain.com  " },
      });
      const res = createMockResponse();

      projectMemberInviteValidator(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.body.email).toBe("user+ai1@domain.com");

      for (const invalidEmail of [123, "   ", "not-an-email"]) {
        const badReq = createMockRequest({ body: { project_id: "proj-1", email: invalidEmail } });
        const badRes = createMockResponse();
        const badNext = jest.fn();
        projectMemberInviteValidator(badReq, badRes, badNext);
        expect(badNext).not.toHaveBeenCalled();
        expect(badRes.status).toHaveBeenCalledWith(400);
      }
    });

    it("signUpValidator trims and lowercases email and rejects non-string, whitespace-only, and invalid emails", () => {
      const next = jest.fn();
      const req = createMockRequest({
        body: { name: "Alice", email: "  User+AI1@Domain.com  ", team_name: "Team" },
      });
      const res = createMockResponse();

      signUpValidator(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.body.email).toBe("user+ai1@domain.com");

      for (const invalidEmail of [123, "   ", "not-an-email"]) {
        const badReq = createMockRequest({ body: { name: "Alice", email: invalidEmail } });
        const badRes = createMockResponse();
        const badNext = jest.fn();
        signUpValidator(badReq, badRes, badNext);
        expect(badNext).not.toHaveBeenCalled();
        expect(badRes.send).toHaveBeenCalledWith(expect.objectContaining({ done: false }));
      }
    });

    it("resetEmailValidator trims and lowercases email and rejects non-string, whitespace-only, and invalid emails", () => {
      const next = jest.fn();
      const req = createMockRequest({
        body: { email: "  User+AI1@Domain.com  " },
      });
      const res = createMockResponse();

      resetEmailValidator(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.body.email).toBe("user+ai1@domain.com");

      for (const invalidEmail of [{ bad: true }, "   ", "not-an-email"]) {
        const badReq = createMockRequest({ body: { email: invalidEmail } });
        const badRes = createMockResponse();
        const badNext = jest.fn();
        resetEmailValidator(badReq, badRes, badNext);
        expect(badNext).not.toHaveBeenCalled();
        expect(badRes.send).toHaveBeenCalledWith(expect.objectContaining({ done: false }));
      }
    });

    it("setupValidator trims and lowercases team_members emails and rejects invalid/non-string entries", () => {
      const next = jest.fn();
      const req = createMockRequest({
        body: {
          team_name: "Team",
          project_name: "Project",
          team_members: ["  User+AI1@Domain.com  ", "   "],
        },
      });
      const res = createMockResponse();

      setupValidator(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.body.team_members).toEqual(["user+ai1@domain.com"]);

      for (const invalidMembers of [[123], ["not-an-email"]]) {
        const badReq = createMockRequest({
          body: {
            team_name: "Team",
            project_name: "Project",
            team_members: invalidMembers,
          },
        });
        const badRes = createMockResponse();
        const badNext = jest.fn();
        setupValidator(badReq, badRes, badNext);
        expect(badNext).not.toHaveBeenCalled();
        expect(badRes.send).toHaveBeenCalledWith(expect.objectContaining({ done: false }));
      }
    });
  });
});
