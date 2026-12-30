import db from "../../config/db";
import { reportingToday } from "../../controllers/reporting/reporting-date-range";
import {
  addDays,
  DayTotal,
  rangeBounds,
  sumSeconds,
  totalsByDay,
  weekStart,
  WorkdayInterval,
} from "./workday-time";
import { WorkdayScope } from "./workday-visibility";

export interface WorkdayOpenSession {
  id: string;
  started_at: Date;
}

export interface WorkdayState {
  session: WorkdayOpenSession | null;
  /** The server clock at the time of the answer; clients derive elapsed time from it. */
  server_time: Date;
  /** Today in the viewer's time zone. */
  today: string;
  timezone: string;
}

export interface WorkdayEmployee {
  user_id: string;
  name: string;
  avatar_url: string | null;
  /** No longer an active member of the workspace. */
  is_removed: boolean;
  open_session_started_at: Date | null;
  last_clock_in: Date | null;
  last_clock_out: Date | null;
  today_seconds: number;
  week_seconds: number;
  range_seconds: number;
}

export interface WorkdaySessionRecord {
  id: string;
  started_at: Date;
  ended_at: Date | null;
  duration_seconds: number;
}

interface ISessionRow extends WorkdayInterval {
  id: string;
  user_id: string;
}

interface ILatestRow {
  user_id: string;
  last_clock_in: Date | null;
  last_clock_out: Date | null;
  open_session_started_at: Date | null;
}

interface IDirectoryRow {
  user_id: string;
  name: string;
  avatar_url: string | null;
  is_removed: boolean;
}

async function serverNow(): Promise<Date> {
  const result = await db.query("SELECT CURRENT_TIMESTAMP AS now");
  return result.rows[0].now;
}

async function findOpenSession(teamId: string, userId: string): Promise<WorkdayOpenSession | null> {
  const result = await db.query(
    `SELECT id, started_at
     FROM workday_sessions
     WHERE team_id = $1 AND user_id = $2 AND ended_at IS NULL`,
    [teamId, userId]
  );
  return result.rows[0] ?? null;
}

export async function getWorkdayState(teamId: string, userId: string, timezone: string): Promise<WorkdayState> {
  const session = await findOpenSession(teamId, userId);
  return {
    session,
    server_time: await serverNow(),
    today: reportingToday(timezone),
    timezone,
  };
}

/** Idempotent: repeated and concurrent calls all end up with the same single open session. */
export async function startWorkday(teamId: string, userId: string): Promise<void> {
  // A concurrent stop can close the conflicting session before it is read; try again in that case.
  for (let attempt = 0; attempt < 3; attempt++) {
    const inserted = await db.query(
      `INSERT INTO workday_sessions (team_id, user_id, started_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (team_id, user_id) WHERE ended_at IS NULL DO NOTHING
       RETURNING id`,
      [teamId, userId]
    );
    if (inserted.rows.length || (await findOpenSession(teamId, userId))) return;
  }
  throw new Error("Could not open a workday session");
}

/**
 * Closes exactly the named session, if it is still open and belongs to the user. A stale or
 * repeated stop changes nothing.
 */
export async function stopWorkday(teamId: string, userId: string, sessionId: string): Promise<void> {
  await db.query(
    `UPDATE workday_sessions
     SET ended_at = GREATEST(CURRENT_TIMESTAMP, started_at)
     WHERE id = $1 AND team_id = $2 AND user_id = $3 AND ended_at IS NULL`,
    [sessionId, teamId, userId]
  );
}

/**
 * Current non-guest members, plus anyone else with sessions overlapping the bounds
 * (every session when `bounds` is null).
 */
async function findEmployees(
  teamId: string,
  scope: WorkdayScope,
  bounds: { start: Date; end: Date } | null
): Promise<IDirectoryRow[]> {
  const result = await db.query(
    `WITH members AS (
       SELECT tm.user_id,
              BOOL_OR(tm.active) AS active,
              -- Same guest rule as isGuestForActiveTeam.
              BOOL_OR(tm.active AND (tm.is_guest IS NOT TRUE OR r.owner IS TRUE OR r.admin_role IS TRUE)) AS employee
       FROM team_members tm
                INNER JOIN roles r ON r.id = tm.role_id
       WHERE tm.team_id = $1 AND tm.user_id IS NOT NULL
       GROUP BY tm.user_id
     ),
     recorded AS (
       SELECT DISTINCT user_id
       FROM workday_sessions
       WHERE team_id = $1
         AND ($3::TIMESTAMPTZ IS NULL OR started_at < $3::TIMESTAMPTZ)
         AND ($2::TIMESTAMPTZ IS NULL OR COALESCE(ended_at, CURRENT_TIMESTAMP) > $2::TIMESTAMPTZ)
     ),
     candidates AS (
       SELECT user_id FROM members WHERE employee
       UNION
       SELECT user_id FROM recorded
     )
     SELECT u.id AS user_id, u.name, u.avatar_url, COALESCE(m.active, FALSE) IS FALSE AS is_removed
     FROM candidates c
              INNER JOIN users u ON u.id = c.user_id
              LEFT JOIN members m ON m.user_id = c.user_id
     WHERE $4::UUID[] IS NULL OR u.id = ANY($4::UUID[])
     ORDER BY LOWER(u.name), u.id`,
    [teamId, bounds?.start ?? null, bounds?.end ?? null, scope]
  );
  return result.rows;
}

async function findSessions(
  teamId: string,
  userIds: string[],
  bounds: { start: Date; end: Date },
  now: Date
): Promise<ISessionRow[]> {
  const result = await db.query(
    `SELECT id, user_id, started_at, ended_at
     FROM workday_sessions
     WHERE team_id = $1
       AND user_id = ANY($2::UUID[])
       AND started_at < $4
       AND COALESCE(ended_at, $5) > $3
     ORDER BY started_at DESC, id`,
    [teamId, userIds, bounds.start, bounds.end, now]
  );
  return result.rows;
}

export async function getAttendance(params: {
  teamId: string;
  scope: WorkdayScope;
  from: string;
  to: string;
  weekStartDay: number;
  timezone: string;
}) {
  const { teamId, scope, from, to, weekStartDay, timezone } = params;
  const now = await serverNow();
  const today = reportingToday(timezone);
  const weekFrom = weekStart(today, weekStartDay);

  const employees = await findEmployees(teamId, scope, rangeBounds(from, to, timezone));
  const userIds = employees.map(employee => employee.user_id);

  const [rangeSessions, weekSessions, latest] = await Promise.all([
    findSessions(teamId, userIds, rangeBounds(from, to, timezone), now),
    findSessions(teamId, userIds, rangeBounds(weekFrom, today, timezone), now),
    db.query(
      `SELECT user_id,
              MAX(started_at) AS last_clock_in,
              MAX(ended_at) AS last_clock_out,
              MAX(started_at) FILTER (WHERE ended_at IS NULL) AS open_session_started_at
       FROM workday_sessions
       WHERE team_id = $1 AND user_id = ANY($2::UUID[])
       GROUP BY user_id`,
      [teamId, userIds]
    ),
  ]);

  const byUser = (rows: ISessionRow[]) => {
    const grouped = new Map<string, ISessionRow[]>();
    for (const row of rows) {
      const list = grouped.get(row.user_id);
      if (list) list.push(row);
      else grouped.set(row.user_id, [row]);
    }
    return grouped;
  };
  const inRange = byUser(rangeSessions);
  const inWeek = byUser(weekSessions);
  const latestByUser = new Map<string, ILatestRow>(
    latest.rows.map((row: ILatestRow) => [row.user_id, row])
  );

  const total = (sessions: ISessionRow[] | undefined, dayFrom: string, dayTo: string) =>
    sumSeconds(totalsByDay(sessions ?? [], dayFrom, dayTo, timezone, now));

  return {
    timezone,
    today,
    from,
    to,
    employees: employees.map((employee): WorkdayEmployee => {
      const userId = employee.user_id;
      const last = latestByUser.get(userId);
      return {
        ...employee,
        open_session_started_at: last?.open_session_started_at ?? null,
        last_clock_in: last?.last_clock_in ?? null,
        last_clock_out: last?.last_clock_out ?? null,
        today_seconds: total(inWeek.get(userId), today, today),
        week_seconds: total(inWeek.get(userId), weekFrom, addDays(weekFrom, 6)),
        range_seconds: total(inRange.get(userId), from, to),
      };
    }),
  };
}

/** Null when the user id is outside the viewer's scope or unknown to the workspace. */
export async function getEmployeeAttendance(params: {
  teamId: string;
  scope: WorkdayScope;
  userId: string;
  from: string;
  to: string;
  timezone: string;
}) {
  const { teamId, scope, userId, from, to, timezone } = params;
  if (scope && !scope.includes(userId)) return null;

  const [employee] = await findEmployees(teamId, [userId], null);
  if (!employee) return null;

  const now = await serverNow();
  const sessions = await findSessions(teamId, [userId], rangeBounds(from, to, timezone), now);
  const days: DayTotal[] = totalsByDay(sessions, from, to, timezone, now);

  return {
    timezone,
    from,
    to,
    user_id: employee.user_id,
    name: employee.name,
    total_seconds: sumSeconds(days),
    days: days.reverse(),
    sessions: sessions.map(
      (session): WorkdaySessionRecord => ({
        id: session.id,
        started_at: session.started_at,
        ended_at: session.ended_at,
        duration_seconds: Math.max(
          0,
          Math.floor(((session.ended_at ?? now).getTime() - session.started_at.getTime()) / 1000)
        ),
      })
    ),
  };
}
