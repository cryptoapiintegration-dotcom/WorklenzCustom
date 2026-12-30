import { IPassportSession } from "../interfaces/passport-session";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import {
  getAttendance,
  getEmployeeAttendance,
  getWorkdayState,
  startWorkday,
  stopWorkday,
} from "../services/workday/workday-service";
import {
  isCalendarDateString,
  MAX_RANGE_DAYS,
  rangeLength,
  viewerTimezone,
} from "../services/workday/workday-time";
import { getWorkdayScope } from "../services/workday/workday-visibility";
import { isValidUuid } from "../shared/validation-helpers";

const DEFAULT_WEEK_START_DAY = 1;

const badRequest = (res: IWorkLenzResponse, message: string) =>
  res.status(400).send(new ServerResponse(false, null, message));

function readRange(query: IWorkLenzRequest["query"]): { from: string; to: string } | null {
  const { from, to } = query;
  if (!isCalendarDateString(from) || !isCalendarDateString(to)) return null;
  const days = rangeLength(from, to);
  return days >= 1 && days <= MAX_RANGE_DAYS ? { from, to } : null;
}

const INVALID_RANGE_MESSAGE = `Provide from and to as YYYY-MM-DD dates covering 1 to ${MAX_RANGE_DAYS} days.`;

/**
 * Workday clock-in/out. The workspace is always the session's active team, and start/stop act
 * only on the signed-in user.
 */
export default class WorkdayController extends WorklenzControllerBase {
  private static async sendState(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const state = await getWorkdayState(
      req.user?.team_id as string,
      req.user?.id as string,
      viewerTimezone(req.user?.timezone_name)
    );
    return res.status(200).send(new ServerResponse(true, state));
  }

  @HandleExceptions()
  public static async getCurrent(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return WorkdayController.sendState(req, res);
  }

  @HandleExceptions()
  public static async start(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    await startWorkday(req.user?.team_id as string, req.user?.id as string);
    return WorkdayController.sendState(req, res);
  }

  @HandleExceptions()
  public static async stop(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const sessionId = req.body?.session_id;
    if (!isValidUuid(sessionId)) return badRequest(res, "session_id is required.");

    await stopWorkday(req.user?.team_id as string, req.user?.id as string, sessionId);
    return WorkdayController.sendState(req, res);
  }

  @HandleExceptions()
  public static async getAttendance(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const range = readRange(req.query);
    if (!range) return badRequest(res, INVALID_RANGE_MESSAGE);

    const weekStartDay = req.query.week_start_day === undefined
      ? DEFAULT_WEEK_START_DAY
      : Number(req.query.week_start_day);
    if (!Number.isInteger(weekStartDay) || weekStartDay < 0 || weekStartDay > 6) {
      return badRequest(res, "week_start_day must be a number from 0 to 6.");
    }

    const data = await getAttendance({
      ...range,
      weekStartDay,
      teamId: req.user?.team_id as string,
      scope: await getWorkdayScope(req.user as IPassportSession),
      timezone: viewerTimezone(req.user?.timezone_name),
    });
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async getEmployeeAttendance(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const range = readRange(req.query);
    if (!range) return badRequest(res, INVALID_RANGE_MESSAGE);

    const { userId } = req.params;
    const data = isValidUuid(userId)
      ? await getEmployeeAttendance({
        ...range,
        userId: userId.toLowerCase(),
        teamId: req.user?.team_id as string,
        scope: await getWorkdayScope(req.user as IPassportSession),
        timezone: viewerTimezone(req.user?.timezone_name),
      })
      : null;

    if (!data) {
      return res.status(403).send(new ServerResponse(false, null, "You are not authorized to view this employee."));
    }
    return res.status(200).send(new ServerResponse(true, data));
  }
}
