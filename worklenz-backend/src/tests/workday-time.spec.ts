import {
  addDays,
  rangeBounds,
  rangeLength,
  sumSeconds,
  totalsByDay,
  viewerTimezone,
  weekStart,
  WorkdayInterval,
} from "../services/workday/workday-time";

const HOUR = 3600;
const NOW = new Date("2026-06-20T12:00:00Z");

const interval = (start: string, end: string | null): WorkdayInterval => ({
  started_at: new Date(start),
  ended_at: end ? new Date(end) : null,
});

describe("workday time", () => {
  it("sums several intervals of one day", () => {
    const sessions = [
      interval("2026-06-01T09:00:00Z", "2026-06-01T12:00:00Z"),
      interval("2026-06-01T13:00:00Z", "2026-06-01T17:30:00Z"),
    ];

    expect(totalsByDay(sessions, "2026-06-01", "2026-06-01", "UTC", NOW)).toEqual([
      { date: "2026-06-01", seconds: 7.5 * HOUR },
    ]);
  });

  it("splits a session at the viewer's midnight, not at UTC midnight", () => {
    // 22:00 to 01:00 in Asia/Kolkata (UTC+05:30).
    const sessions = [interval("2026-06-01T16:30:00Z", "2026-06-01T19:30:00Z")];

    expect(totalsByDay(sessions, "2026-06-01", "2026-06-02", "Asia/Kolkata", NOW)).toEqual([
      { date: "2026-06-01", seconds: 2 * HOUR },
      { date: "2026-06-02", seconds: HOUR },
    ]);
    expect(totalsByDay(sessions, "2026-06-01", "2026-06-02", "UTC", NOW)).toEqual([
      { date: "2026-06-01", seconds: 3 * HOUR },
    ]);
  });

  it("clips totals to the range", () => {
    const sessions = [interval("2026-05-31T20:00:00Z", "2026-06-02T04:00:00Z")];

    expect(totalsByDay(sessions, "2026-06-01", "2026-06-01", "UTC", NOW)).toEqual([
      { date: "2026-06-01", seconds: 24 * HOUR },
    ]);
  });

  it("counts an open session up to now", () => {
    const sessions = [interval("2026-06-20T10:00:00Z", null)];

    expect(sumSeconds(totalsByDay(sessions, "2026-06-20", "2026-06-21", "UTC", NOW))).toBe(2 * HOUR);
  });

  it("follows daylight saving days", () => {
    // Europe/Berlin moves to summer time on 2026-03-29, which therefore lasts 23 hours.
    const sessions = [interval("2026-03-28T00:00:00Z", "2026-03-31T00:00:00Z")];

    expect(totalsByDay(sessions, "2026-03-29", "2026-03-29", "Europe/Berlin", NOW)).toEqual([
      { date: "2026-03-29", seconds: 23 * HOUR },
    ]);
  });

  it("handles a zone where a day has no midnight", () => {
    // America/Santiago skips from 00:00 to 01:00 on 2026-09-06.
    const { start, end } = rangeBounds("2026-09-06", "2026-09-06", "America/Santiago");

    expect((end.getTime() - start.getTime()) / 1000).toBe(23 * HOUR);
  });

  it("does calendar arithmetic on date strings", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(rangeLength("2026-01-01", "2026-12-31")).toBe(365);
    expect(weekStart("2026-06-17", 1)).toBe("2026-06-15");
    expect(weekStart("2026-06-17", 0)).toBe("2026-06-14");
    expect(weekStart("2026-06-14", 1)).toBe("2026-06-08");
  });

  it("falls back to UTC for an unknown time zone", () => {
    expect(viewerTimezone("Not/AZone")).toBe("UTC");
    expect(viewerTimezone(undefined)).toBe("UTC");
    expect(viewerTimezone("Asia/Kolkata")).toBe("Asia/Kolkata");
  });
});
