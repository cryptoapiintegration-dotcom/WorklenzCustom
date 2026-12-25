jest.mock("../config/db", () => {
  // Real connection pool: the SQL functions and the seat-count query are the subject here.
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.TEST_SEAT_LIMITS_DATABASE_URL, max: 10 });
  return {
    __esModule: true,
    default: {
      pool,
      query: (text: string, params?: unknown[]) => pool.query(text, params),
      connect: () => pool.connect(),
    },
  };
});

import { randomUUID } from "crypto";
import db from "../config/db";
import ProjectMembersController from "../controllers/project-members-controller";
import TeamMembersController from "../controllers/team-members-controller";
import { NotificationsService } from "../services/notifications/notifications.service";
import * as emailTemplates from "../shared/email-templates";
import { TEAM_ROLE_NAMES } from "../shared/team-permissions";
import { TRIAL_MEMBER_LIMIT } from "../shared/constants";
import { createMockRequest, createMockResponse } from "../tests/utils/express-mock";

const integration = process.env.TEST_SEAT_LIMITS_DATABASE_URL ? describe : describe.skip;
// The web client always sends the role name when it issues an invitation link.
const linkRole = { role_name: TEAM_ROLE_NAMES.MEMBER };

type Handler = (req: any, res: any) => Promise<unknown>;

interface IMember {
  team_member_id: string;
  email: string;
}

const newEmail = (prefix: string) => `${prefix}.${randomUUID()}@example.com`;

const call = async (handler: Handler, user: unknown, request: { body?: any; params?: any; query?: any } = {}) => {
  const req = createMockRequest({ user, ...request });
  req.get = () => "jest";
  const res = createMockResponse() as any;
  await handler(req, res);
  return res.send.mock.calls[0][0];
};

const registerUser = async (email: string): Promise<{ id: string; team_id: string }> => {
  const result = await db.query("SELECT register_user($1::json) AS user", [
    JSON.stringify({ name: "Seat Test", email, team_name: `Seats ${randomUUID().slice(0, 8)}`, password: "x" }),
  ]);
  return result.rows[0].user;
};

/**
 * A trial organization created by the real signup function: 10 active members (owner included),
 * one inactive member, two inactive guests and no active guest.
 */
const createTrialOrganization = async () => {
  const ownerEmail = newEmail("owner");
  const { id: ownerId, team_id: teamId } = await registerUser(ownerEmail);
  const owner = {
    id: ownerId, team_id: teamId, owner_id: ownerId, name: "Seat Test", email: ownerEmail,
    owner: true, is_admin: true, role_name: TEAM_ROLE_NAMES.OWNER,
  };

  const license = await db.query(
    `SELECT o.subscription_status, t.key FROM organizations o
     JOIN sys_license_types t ON t.id = o.license_type_id WHERE o.user_id = $1`,
    [ownerId],
  );
  expect(license.rows).toEqual([{ subscription_status: "trialing", key: "TRIAL" }]);

  const defaults = await db.query(
    `SELECT (SELECT id FROM sys_project_statuses WHERE is_default IS TRUE LIMIT 1) AS status_id,
            (SELECT id FROM sys_project_healths WHERE is_default IS TRUE LIMIT 1) AS health_id`,
  );
  const project = await db.query("SELECT create_project($1::json) AS project", [
    JSON.stringify({
      name: "Seat limits",
      key: "SEAT",
      color_code: "#70a6f3",
      status_id: defaults.rows[0].status_id,
      health_id: defaults.rows[0].health_id,
      user_id: ownerId,
      team_id: teamId,
      project_created_log: "created",
    }),
  ]);
  const projectId: string = project.rows[0].project.id;

  const addMembers = async (count: number, prefix: string): Promise<IMember[]> => {
    const emails = Array.from({ length: count }, () => newEmail(prefix));
    const result = await db.query("SELECT create_team_member($1::json) AS members", [
      JSON.stringify({ team_id: teamId, emails, role_name: TEAM_ROLE_NAMES.MEMBER, is_admin: false }),
    ]);
    return result.rows[0].members;
  };

  await addMembers(TRIAL_MEMBER_LIMIT - 1, "member");
  const [inactiveMember] = await addMembers(1, "inactive");
  const guests = await addMembers(2, "guest");
  for (const { team_member_id: teamMemberId } of guests) {
    await db.query("SELECT create_project_member($1::json)", [
      JSON.stringify({ team_member_id: teamMemberId, team_id: teamId, project_id: projectId, user_id: ownerId, access_level: "GUEST" }),
    ]);
  }
  await db.query("UPDATE team_members SET active = FALSE WHERE id = ANY($1::UUID[])", [
    [inactiveMember, ...guests].map(member => member.team_member_id),
  ]);

  return { owner, teamId, projectId, inactiveMember, guests };
};

const isActive = async (teamMemberId: string): Promise<boolean> =>
  (await db.query("SELECT active FROM team_members WHERE id = $1", [teamMemberId])).rows[0].active;

const isInTeam = async (teamId: string, email: string): Promise<boolean> =>
  (await db.query("SELECT 1 FROM team_member_info_view WHERE team_id = $1 AND LOWER(email) = $2", [teamId, email]))
    .rows.length > 0;

const seatLimit = { done: false, body: expect.objectContaining({ error_code: "SEAT_LIMIT_EXCEEDED" }) };
const guestLimit = { done: false, body: expect.objectContaining({ error_code: "GUEST_LIMIT_EXCEEDED" }) };
const trialTeamFull = { done: false, message: expect.stringContaining(`Trial teams cannot exceed ${TRIAL_MEMBER_LIMIT}`) };
const trialUsersFull = { done: false, message: expect.stringContaining(`Trial users cannot exceed ${TRIAL_MEMBER_LIMIT}`) };

integration.each(["self_hosted", "cloud"])("trial organization at the member limit in %s mode", mode => {
  const unlimited = mode === "self_hosted";
  const originalMode = process.env.WORKLENZ_DEPLOYMENT_MODE;
  let org: Awaited<ReturnType<typeof createTrialOrganization>>;

  beforeAll(async () => {
    process.env.WORKLENZ_DEPLOYMENT_MODE = mode;
    org = await createTrialOrganization();
  });

  beforeEach(() => {
    process.env.WORKLENZ_DEPLOYMENT_MODE = mode;
    jest.spyOn(NotificationsService, "sendTeamMembersInvitations").mockImplementation(() => undefined);
    jest.spyOn(NotificationsService, "sendNotification").mockImplementation(() => undefined);
    jest.spyOn(emailTemplates, "sendInvitationEmail").mockResolvedValue(undefined);
  });

  afterAll(() => {
    if (originalMode === undefined) delete process.env.WORKLENZ_DEPLOYMENT_MODE;
    else process.env.WORKLENZ_DEPLOYMENT_MODE = originalMode;
  });

  // A cloud trial cannot generate a link at the limit, so the link to accept is issued in self_hosted.
  const issueLink = async (handler: Handler, body: Record<string, unknown>): Promise<string> => {
    process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
    const response = await call(handler, org.owner, { body });
    process.env.WORKLENZ_DEPLOYMENT_MODE = mode;
    expect(response).toMatchObject({ done: true });
    return response.body.token;
  };

  // The web client sends the member's current state, so reactivating sends active=false.
  const reactivate = (member: IMember) =>
    call(TeamMembersController.toggleMemberActiveStatus, org.owner, {
      params: { id: member.team_member_id },
      query: { active: "false", email: member.email },
    });

  const inviteByEmail = async (accessLevel: "MEMBER" | "GUEST") => {
    const email = newEmail("invitee");
    const response = await call(ProjectMembersController.createByEmail, org.owner, {
      body: { project_id: org.projectId, email, access_level: accessLevel, role_name: TEAM_ROLE_NAMES.MEMBER },
    });
    return { response, joined: await isInTeam(org.teamId, email) };
  };

  it("project email invite", async () => {
    const { response, joined } = await inviteByEmail("MEMBER");

    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
    expect(joined).toBe(unlimited);
  });

  it("project invitation link generation", async () => {
    const response = await call(ProjectMembersController.generateProjectInvitationLink, org.owner, {
      body: { project_id: org.projectId, ...linkRole },
    });

    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
  });

  it("project invitation link acceptance", async () => {
    const token = await issueLink(ProjectMembersController.generateProjectInvitationLink, { project_id: org.projectId, ...linkRole });
    const email = newEmail("joiner");
    const joiner = await registerUser(email);

    const response = await call(ProjectMembersController.acceptProjectInvitationByLink, { id: joiner.id }, {
      params: { token },
      body: { name: "Joiner", email },
    });

    expect(response).toMatchObject(unlimited ? { done: true } : trialTeamFull);
    expect(await isInTeam(org.teamId, email)).toBe(unlimited);
  });

  it("member reactivation", async () => {
    const response = await reactivate(org.inactiveMember);

    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
    expect(await isActive(org.inactiveMember.team_member_id)).toBe(unlimited);
  });

  it("add member to the team", async () => {
    const email = newEmail("added");

    const response = await call(TeamMembersController.addTeamMember, org.owner, {
      params: { id: org.teamId },
      body: { emails: [email] },
    });

    expect(response).toMatchObject(unlimited ? { done: true } : trialUsersFull);
    expect(await isInTeam(org.teamId, email)).toBe(unlimited);
  });

  it("team invite", async () => {
    const email = newEmail("invited");

    const response = await call(TeamMembersController.create, org.owner, {
      body: { emails: [email], team_id: org.teamId, role_name: TEAM_ROLE_NAMES.MEMBER },
    });

    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
    expect(await isInTeam(org.teamId, email)).toBe(unlimited);
  });

  it("team invitation link generation", async () => {
    const response = await call(TeamMembersController.generateTeamInvitationLink, org.owner, { body: linkRole });

    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
  });

  it("team invitation link acceptance", async () => {
    const token = await issueLink(TeamMembersController.generateTeamInvitationLink, linkRole);
    const email = newEmail("joiner");
    const joiner = await registerUser(email);

    const response = await call(TeamMembersController.acceptTeamInvitationByLink, { id: joiner.id }, {
      params: { token },
      body: { name: "Joiner", email },
    });

    expect(response).toMatchObject(unlimited ? { done: true } : trialTeamFull);
    expect(await isInTeam(org.teamId, email)).toBe(unlimited);
  });

  it("guest invite", async () => {
    const { response, joined } = await inviteByEmail("GUEST");

    // In cloud the member limit is checked before the guest limit, and both are exhausted here.
    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
    expect(joined).toBe(unlimited);
  });

  it("guest reactivation from the guest list", async () => {
    const response = await call(ProjectMembersController.toggleGuestStatus, org.owner, {
      params: { id: org.guests[0].team_member_id },
    });

    expect(response).toMatchObject(unlimited ? { done: true } : guestLimit);
    expect(await isActive(org.guests[0].team_member_id)).toBe(unlimited);
  });

  it("guest reactivation from the member list", async () => {
    const response = await reactivate(org.guests[1]);

    // In cloud this endpoint applies the member limit, which the organization has already reached.
    expect(response).toMatchObject(unlimited ? { done: true } : seatLimit);
    expect(await isActive(org.guests[1].team_member_id)).toBe(unlimited);
  });
});

afterAll(async () => {
  if (process.env.TEST_SEAT_LIMITS_DATABASE_URL) await db.pool.end();
});
