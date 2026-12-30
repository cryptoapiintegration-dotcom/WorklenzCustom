export interface IWorkdayOpenSession {
  id: string;
  started_at: string;
}

export interface IWorkdayState {
  session: IWorkdayOpenSession | null;
  /** Server clock at the time of the answer. */
  server_time: string;
  /** Today (`YYYY-MM-DD`) in the viewer's profile time zone. */
  today: string;
  timezone: string;
  /** `performance.now()` when the answer arrived; added by the client. */
  received_at: number;
}

export interface IWorkdayEmployee {
  user_id: string;
  name: string;
  avatar_url: string | null;
  is_removed: boolean;
  open_session_started_at: string | null;
  last_clock_in: string | null;
  last_clock_out: string | null;
  today_seconds: number;
  week_seconds: number;
  range_seconds: number;
}

export interface IWorkdayAttendance {
  timezone: string;
  today: string;
  from: string;
  to: string;
  employees: IWorkdayEmployee[];
}

export interface IWorkdaySession {
  id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
}

export interface IWorkdayDayTotal {
  date: string;
  seconds: number;
}

export interface IWorkdayEmployeeAttendance {
  timezone: string;
  from: string;
  to: string;
  user_id: string;
  name: string;
  total_seconds: number;
  days: IWorkdayDayTotal[];
  sessions: IWorkdaySession[];
}
