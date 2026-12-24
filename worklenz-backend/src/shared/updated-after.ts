/**
 * Parsing of the `updated_after` reconciliation cursor accepted by the task list/search endpoints.
 *
 * Only strict ISO-8601 date-times that carry a UTC designator (`Z`) or an explicit numeric offset
 * are accepted, e.g. `2026-05-01T12:30:45Z`, `2026-05-01T12:30:45.123456Z`, `2026-05-01T14:30:45+02:00`.
 * Date-only values, epoch numbers, empty strings, arrays and objects are rejected.
 *
 * The value is normalized to UTC and keeps up to 6 fractional digits (PostgreSQL `timestamptz`
 * precision). Digits beyond microseconds are truncated, which can only move the cursor backwards
 * (never skip a task), because the predicate is `updated_at >= cursor`.
 */

import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";

export const UPDATED_AFTER_ERROR_MESSAGE =
  "Invalid updated_after. Expected a single ISO-8601 date-time with a UTC designator or an explicit offset, " +
  "e.g. 2026-05-01T12:30:45.123456Z or 2026-05-01T14:30:45+02:00.";

export type UpdatedAfterResult =
  | { present: false }
  | { present: true; valid: true; value: string }
  | { present: true; valid: false; message: string };

const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

const invalid = (): UpdatedAfterResult => ({ present: true, valid: false, message: UPDATED_AFTER_ERROR_MESSAGE });

/**
 * @param raw the raw (already query-string-parsed) value of `updated_after`.
 *            `undefined` means the parameter was not supplied at all.
 */
export function parseUpdatedAfter(raw: unknown): UpdatedAfterResult {
  if (raw === undefined) return { present: false };
  if (typeof raw !== "string") return invalid();

  const match = ISO_DATE_TIME.exec(raw);
  if (!match) return invalid();

  const [, y, mo, d, h, mi, s, fraction = "", zone] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);

  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return invalid();

  // Reject impossible calendar days (e.g. 2026-02-30) by round-tripping through Date.
  const localMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const local = new Date(localMs);
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day) {
    return invalid();
  }

  let offsetMinutes = 0;
  if (zone !== "Z") {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMins = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMins > 59) return invalid();
    offsetMinutes = (offsetHours * 60 + offsetMins) * (zone[0] === "-" ? -1 : 1);
  }

  const utc = new Date(localMs - offsetMinutes * 60_000);
  const iso = utc.toISOString(); // YYYY-MM-DDTHH:MM:SS.sssZ, or +/-YYYYYY-... outside 0000-9999
  if (!/^\d{4}-/.test(iso) || utc.getUTCFullYear() < 1) return invalid();

  const micros = fraction.padEnd(6, "0").slice(0, 6);
  return { present: true, valid: true, value: `${iso.slice(0, 19)}.${micros}Z` };
}

/**
 * Validates `req.query.updated_after`. Returns a ready 400 response when the value is invalid
 * (the caller must `return` it before running any query), or `null` when it is absent or valid.
 */
export function rejectInvalidUpdatedAfter(req: IWorkLenzRequest, res: IWorkLenzResponse): IWorkLenzResponse | null {
  const parsed = parseUpdatedAfter(req.query?.updated_after);
  if (parsed.present && !parsed.valid) {
    return res.status(400).send(new ServerResponse(false, null, parsed.message));
  }
  return null;
}
