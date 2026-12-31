/**
 * Database-backed checks for workday clock-in/out (TAS-257) through the real router and session
 * builder: idempotent start, stale stop, day totals, visibility per role and cross-tenant isolation.
 *
 * Runs only when TEST_WORKDAY_DATABASE_URL points to a database that has the base schema and all
 * pg-migrations applied.
 */
import { randomUUID } from "crypto";
import express, { NextFunction, Request, Response } from "express";
import http from "http";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_WORKDAY_DATABASE_URL;
let mockPool: Pool;

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: (...args: unknown[]) => (mockPool.query as any)(...args),
    connect: () => mockPool.connect(),
  },
}));

import { deserialize } from "../passport/deserialize";
import workdayApiRouter from "../routes/apis/workday-api-router";
import { closeServer, listen, requestJson } from "../tests/utils/http-request";

const integration = databaseUrl ? describe : describe.skip;

const SESSION_HEADER = "x-test-session-user";

type Person = "owner" | "admin" | "lead" | "report" | "member" | "guest" | "outsider" | "viewer";

const createApp = () => {
  const app = express();
  app.use(express.json());
  app.use((req: Request, res: Response, next: NextFunction) => {
    void deserialize({ id: req.headers[SESSION_HEADER] as string }, (error: unknown, user: unknown) => {
      (req as any).user = user;
      next(error as Error | undefined);
    });
  });
  app.use("/workday", workdayApiRouter);
  return app;
};

integration("Workday time tracking (database)", () => {
  const suffix = randomUUID().slice(0, 8);
  const teamId = randomUUID();
  const otherTeamId = randomUUID();
  const users = {} as Record<Person, string>;
  const members = {} as Record<Person, string>;
  let server: http.Server;

  const query = (text: string, params?: unknown[]) => mockPool.query(text, params);

  const call = (person: Person, method: string, path: string, body?: unknown) =>
    requestJson(server, method, `/workday${path}`, { headers: { [SESSION_HEADER]: users[person] }, body });

  const start = async (person: Person) => (await call(person, "POST", "/start")).body.body.session.id as string;

  const addSession = async (person: Person, startedAt: string, endedAt: string | null, team = teamId) => {
    const result = await query(
      "INSERT INTO workday_sessions (team_id, user_id, started_at, ended_at) VALUES ($1, $2, $3, $4) RETURNING id",
      [team, users[person], startedAt, endedAt]
    );
    return result.rows[0].id as string;
  };

  const sessionsOf = async (person: Person) =>
    (await query(
      "SELECT id, team_id, ended_at FROM workday_sessions WHERE user_id = $1 ORDER BY started_at",
      [users[person]]
    )).rows;

  const listedIds = async (person: Person, range = "from=2026-06-01&to=2026-06-30") => {
    const res = await call(person, "GET", `/attendance?${range}`);
    expect(res.status).toBe(200);
    return res.body.body.employees.map((employee: { user_id: string }) => employee.user_id).sort();
  };

  const idsOf = (...people: Person[]) => people.map(person => users[person]).sort();

  const detail = (viewer: Person, subject: Person, range = "from=2026-06-01&to=2026-06-30") =>
    call(viewer, "GET", `/attendance/${users[subject]}?${range}`);

  beforeAll(async () => {
    mockPool = new Pool({ connectionString: databaseUrl, max: 12 });
    const one = async (text: string) => (await query(text)).rows[0].id as string;
    const kolkata = await one("SELECT id FROM timezones WHERE name = 'Asia/Kolkata' LIMIT 1");

    const people: Person[] = ["owner", "admin", "lead", "report", "member", "guest", "outsider", "viewer"];
    for (const person of people) {
      users[person] = randomUUID();
      await query("INSERT INTO users (id, name, email, timezone_id) VALUES ($1, $2, $3, $4)", [
        users[person], `wd ${person} ${suffix}`, `wd-${person}-${suffix}@example.test`, kolkata,
      ]);
    }

    await query("INSERT INTO teams (id, name, user_id) VALUES ($1, $2, $3), ($4, $5, $6)", [
      teamId, `wd own ${suffix}`, users.owner, otherTeamId, `wd other ${suffix}`, users.outsider,
    ]);

    const addRole = async (team: string, name: string, adminRole: boolean, owner: boolean) =>
      (await query(
        "INSERT INTO roles (name, team_id, admin_role, owner) VALUES ($1, $2, $3, $4) RETURNING id",
        [name, team, adminRole, owner]
      )).rows[0].id as string;
    const roles = {
      owner: await addRole(teamId, "Owner", false, true),
      admin: await addRole(teamId, "Admin", true, false),
      lead: await addRole(teamId, "Team Lead", true, false),
      member: await addRole(teamId, "Member", false, false),
      otherOwner: await addRole(otherTeamId, "Owner", false, true),
    };

    const addMember = async (person: Person, team: string, role: string) =>
      (await query("INSERT INTO team_members (team_id, role_id, user_id) VALUES ($1, $2, $3) RETURNING id", [
        team, role, users[person],
      ])).rows[0].id as string;
    members.owner = await addMember("owner", teamId, roles.owner);
    members.admin = await addMember("admin", teamId, roles.admin);
    members.lead = await addMember("lead", teamId, roles.lead);
    members.report = await addMember("report", teamId, roles.member);
    members.member = await addMember("member", teamId, roles.member);
    members.guest = await addMember("guest", teamId, roles.member);
    members.viewer = await addMember("viewer", teamId, roles.member);
    members.outsider = await addMember("outsider", otherTeamId, roles.otherOwner);

    await query("UPDATE team_members SET is_guest = TRUE WHERE id = $1", [members.guest]);
    await query("UPDATE team_members SET reports_to_member_id = $1 WHERE id = $2", [members.lead, members.report]);
    await query("UPDATE users SET active_team = $1 WHERE id = ANY($2::UUID[])", [
      teamId, people.filter(person => person !== "outsider").map(person => users[person]),
    ]);
    await query("UPDATE users SET active_team = $1 WHERE id = $2", [otherTeamId, users.outsider]);

    server = await listen(createApp());
  });

  beforeEach(async () => {
    await query("DELETE FROM workday_sessions WHERE team_id = ANY($1::UUID[])", [[teamId, otherTeamId]]);
  });

  afterAll(async () => {
    if (server) await closeServer(server);
    if (!mockPool) return;
    await query("DELETE FROM workday_sessions WHERE team_id = ANY($1::UUID[])", [[teamId, otherTeamId]]);
    await mockPool.end();
  });

  describe("start and stop", () => {
    it("starts and stops a session with server timestamps", async () => {
      const started = await call("member", "POST", "/start", { started_at: "2001-01-01T00:00:00Z" });

      expect(started.body.done).toBe(true);
      const { session, server_time, timezone } = started.body.body;
      expect(timezone).toBe("Asia/Kolkata");
      expect(Math.abs(Date.parse(server_time) - Date.parse(session.started_at))).toBeLessThan(10_000);

      const stopped = await call("member", "POST", "/stop", { session_id: session.id });

      expect(stopped.body.body.session).toBeNull();
      const [row] = await sessionsOf("member");
      expect(row.ended_at).not.toBeNull();
    });

    it("returns the one open session to a repeated start", async () => {
      const first = await start("member");
      const second = await start("member");

      expect(second).toBe(first);
      expect(await sessionsOf("member")).toHaveLength(1);
    });

    it("opens a single session for concurrent starts", async () => {
      const ids = await Promise.all(Array.from({ length: 8 }, () => start("member")));

      expect(new Set(ids).size).toBe(1);
      expect(await sessionsOf("member")).toHaveLength(1);
    });

    it("never closes a newer session from a stale tab", async () => {
      const first = await start("member");
      await call("member", "POST", "/stop", { session_id: first });
      const second = await start("member");

      const stale = await call("member", "POST", "/stop", { session_id: first });

      expect(stale.body.done).toBe(true);
      expect(stale.body.body.session.id).toBe(second);
    });

    it("leaves the end time unchanged on a repeated stop", async () => {
      const id = await start("member");
      await call("member", "POST", "/stop", { session_id: id });
      const [before] = await sessionsOf("member");

      const again = await call("member", "POST", "/stop", { session_id: id });

      expect(again.body.body.session).toBeNull();
      expect((await sessionsOf("member"))[0].ended_at).toEqual(before.ended_at);
    });

    it("does not stop another user's session", async () => {
      const id = await start("member");

      await call("owner", "POST", "/stop", { session_id: id });

      expect((await sessionsOf("member"))[0].ended_at).toBeNull();
    });

    it("requires a session id to stop", async () => {
      expect((await call("member", "POST", "/stop", {})).status).toBe(400);
    });
  });

  describe("totals", () => {
    it("sums intervals and splits at midnight in the viewer's zone", async () => {
      // Asia/Kolkata is UTC+05:30: 09:00-12:00, then 22:00-01:00 across midnight.
      await addSession("member", "2026-06-01T03:30:00Z", "2026-06-01T06:30:00Z");
      await addSession("member", "2026-06-01T16:30:00Z", "2026-06-01T19:30:00Z");

      const res = await detail("member", "member");

      expect(res.body.body.days).toEqual([
        { date: "2026-06-02", seconds: 3600 },
        { date: "2026-06-01", seconds: 5 * 3600 },
      ]);
      expect(res.body.body.total_seconds).toBe(6 * 3600);
      expect(res.body.body.sessions.map((s: { duration_seconds: number }) => s.duration_seconds)).toEqual([
        3 * 3600, 3 * 3600,
      ]);

      const clipped = await detail("member", "member", "from=2026-06-02&to=2026-06-02");
      expect(clipped.body.body.total_seconds).toBe(3600);
      expect(clipped.body.body.sessions).toHaveLength(1);
    });

    it("reports status, last clock times and totals per employee", async () => {
      await addSession("member", "2026-06-01T03:30:00Z", "2026-06-01T06:30:00Z");
      const openId = await start("member");

      const res = await call("member", "GET", "/attendance?from=2026-06-01&to=2026-06-01");

      const [employee] = res.body.body.employees;
      const [, open] = await sessionsOf("member");
      expect(open.id).toBe(openId);
      expect(employee.open_session_started_at).toBe(employee.last_clock_in);
      expect(employee.last_clock_out).toBe("2026-06-01T06:30:00.000Z");
      expect(employee.range_seconds).toBe(3 * 3600);
      expect(employee.today_seconds).toBeLessThan(60);
      expect(employee.week_seconds).toBeLessThan(60);
    });

    it("rejects a range longer than 366 days or malformed", async () => {
      expect((await call("member", "GET", "/attendance?from=2025-01-01&to=2026-01-01")).status).toBe(200);
      expect((await call("member", "GET", "/attendance?from=2025-01-01&to=2026-01-02")).status).toBe(400);
      expect((await call("member", "GET", "/attendance?from=2026-02-30&to=2026-03-01")).status).toBe(400);
      expect((await call("member", "GET", "/attendance?from=2026-03-02&to=2026-03-01")).status).toBe(400);
    });
  });

  describe("visibility", () => {
    const everyone: Person[] = ["owner", "admin", "lead", "report", "member", "viewer"];

    it("shows all employees to the Owner and Admins", async () => {
      expect(await listedIds("owner")).toEqual(idsOf(...everyone));
      expect(await listedIds("admin")).toEqual(idsOf(...everyone));
    });

    it("shows a Team Lead themselves and managed members only", async () => {
      expect(await listedIds("lead")).toEqual(idsOf("lead", "report"));
      expect((await detail("lead", "report")).status).toBe(200);
      expect((await detail("lead", "member")).status).toBe(403);
    });

    it("shows a Member only themselves", async () => {
      expect(await listedIds("member")).toEqual(idsOf("member"));
      expect((await detail("member", "member")).status).toBe(200);
      expect((await detail("member", "owner")).status).toBe(403);
    });

    it("shows all employees to a role granted View reports", async () => {
      const scheme = (await query(
        "INSERT INTO permission_schemes (team_id, name, is_default) VALUES ($1, $2, TRUE) RETURNING id",
        [teamId, `wd ${suffix}`]
      )).rows[0].id;
      try {
        await query(
          `INSERT INTO permission_scheme_grants (scheme_id, role_name, permission, granted)
           VALUES ($1, 'Member', 'View reports', TRUE)`,
          [scheme]
        );
        expect(await listedIds("viewer")).toEqual(idsOf(...everyone));
      } finally {
        await query("DELETE FROM permission_schemes WHERE id = $1", [scheme]);
      }
    });

    it("forbids guests every workday route", async () => {
      expect((await call("guest", "GET", "/current")).status).toBe(403);
      expect((await call("guest", "POST", "/start")).status).toBe(403);
      expect((await call("guest", "POST", "/stop", { session_id: randomUUID() })).status).toBe(403);
      expect((await call("guest", "GET", "/attendance?from=2026-06-01&to=2026-06-01")).status).toBe(403);
      expect((await detail("guest", "guest")).status).toBe(403);
      expect(await sessionsOf("guest")).toHaveLength(0);
    });

    it("isolates workspaces", async () => {
      await addSession("outsider", "2026-06-01T03:30:00Z", "2026-06-01T06:30:00Z", otherTeamId);
      await addSession("member", "2026-06-02T03:30:00Z", "2026-06-02T06:30:00Z", otherTeamId);

      expect(await listedIds("owner")).not.toContain(users.outsider);
      expect((await detail("owner", "outsider")).status).toBe(403);
      expect((await detail("owner", "member")).body.body.sessions).toEqual([]);
      // The other workspace sees its own records only: the member has history there, none of the rest.
      expect(await listedIds("outsider")).toEqual(idsOf("outsider", "member"));
      const theirs = await detail("outsider", "member");
      expect(theirs.body.body.sessions).toHaveLength(1);
    });

    it("keeps a removed member's history", async () => {
      const removed = randomUUID();
      await query("INSERT INTO users (id, name, email, timezone_id) SELECT $1, $2, $3, id FROM timezones LIMIT 1", [
        removed, `wd removed ${suffix}`, `wd-removed-${suffix}@example.test`,
      ]);
      await query(
        "INSERT INTO workday_sessions (team_id, user_id, started_at, ended_at) VALUES ($1, $2, $3, $4)",
        [teamId, removed, "2026-06-01T03:30:00Z", "2026-06-01T06:30:00Z"]
      );

      const res = await call("owner", "GET", "/attendance?from=2026-06-01&to=2026-06-01");
      const row = res.body.body.employees.find((e: { user_id: string }) => e.user_id === removed);
      expect(row).toMatchObject({ is_removed: true, range_seconds: 3 * 3600 });
      expect((await call("owner", "GET", `/attendance/${removed}?from=2026-06-01&to=2026-06-01`)).status).toBe(200);
      expect(await listedIds("owner", "from=2026-07-01&to=2026-07-01")).not.toContain(removed);
    });
  });
});
