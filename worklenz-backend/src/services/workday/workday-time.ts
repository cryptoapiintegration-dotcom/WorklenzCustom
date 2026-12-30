import moment from "moment-timezone";

/** Longest range the attendance view accepts, in calendar days. */
export const MAX_RANGE_DAYS = 366;

const DATE_FORMAT = "YYYY-MM-DD";

export interface WorkdayInterval {
  started_at: Date;
  /** Null while the session is open. */
  ended_at: Date | null;
}

export interface DayTotal {
  date: string;
  seconds: number;
}

export const viewerTimezone = (timezone: string | undefined | null): string =>
  timezone && moment.tz.zone(timezone) ? timezone : "UTC";

export const isCalendarDateString = (value: unknown): value is string =>
  typeof value === "string" && moment.utc(value, DATE_FORMAT, true).isValid();

export const addDays = (date: string, days: number): string =>
  moment.utc(date, DATE_FORMAT).add(days, "days").format(DATE_FORMAT);

/** Number of calendar days in the inclusive range. */
export const rangeLength = (from: string, to: string): number =>
  moment.utc(to, DATE_FORMAT).diff(moment.utc(from, DATE_FORMAT), "days") + 1;

/** The instant a calendar day starts in the zone. Days around DST changes are 23 or 25 hours long. */
export const dayStart = (date: string, timezone: string): Date =>
  moment.tz(date, DATE_FORMAT, timezone).toDate();

/** Half-open instant bounds [start, end) of the inclusive calendar range. */
export const rangeBounds = (from: string, to: string, timezone: string): { start: Date; end: Date } => ({
  start: dayStart(from, timezone),
  end: dayStart(addDays(to, 1), timezone),
});

/** First day of the week containing `date`; `weekStartDay` is 0 (Sunday) to 6 (Saturday). */
export const weekStart = (date: string, weekStartDay: number): string => {
  const weekday = moment.utc(date, DATE_FORMAT).day();
  return addDays(date, -((weekday - weekStartDay + 7) % 7));
};

/**
 * Time worked on each calendar day of the inclusive range: sessions are clipped to the range,
 * split at the viewer's midnight, and an open session counts up to `now`.
 * Days without time are omitted; the result is ordered oldest first.
 */
export function totalsByDay(
  sessions: WorkdayInterval[],
  from: string,
  to: string,
  timezone: string,
  now: Date
): DayTotal[] {
  const bounds = rangeBounds(from, to, timezone);
  const totals = new Map<string, number>();

  for (const session of sessions) {
    let cursor = Math.max(session.started_at.getTime(), bounds.start.getTime());
    const end = Math.min((session.ended_at ?? now).getTime(), bounds.end.getTime());

    while (cursor < end) {
      const date = moment.tz(cursor, timezone).format(DATE_FORMAT);
      const nextMidnight = dayStart(addDays(date, 1), timezone).getTime();
      const sliceEnd = Math.min(end, nextMidnight);
      totals.set(date, (totals.get(date) ?? 0) + (sliceEnd - cursor));
      cursor = sliceEnd;
    }
  }

  return Array.from(totals.keys())
    .sort()
    .map(date => ({ date, seconds: Math.floor((totals.get(date) as number) / 1000) }));
}

export const sumSeconds = (days: DayTotal[]): number => days.reduce((total, day) => total + day.seconds, 0);
