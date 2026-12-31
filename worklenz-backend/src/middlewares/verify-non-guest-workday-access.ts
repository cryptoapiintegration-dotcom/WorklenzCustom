import { NextFunction } from "express";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { log_error } from "../shared/utils";
import { isGuestForActiveTeam } from "../shared/team-permissions";

/** Guests are not employees of the workspace: they have no workday records of their own or of others. */
export default async function verifyNonGuestWorkdayAccess(
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
) {
  const userId = req.user?.id;
  const teamId = req.user?.team_id;
  const forbidden = () =>
    res.status(403).send(new ServerResponse(false, null, "You do not have access to workday tracking."));

  if (!userId || !teamId) return forbidden();

  try {
    if (await isGuestForActiveTeam(userId, teamId)) return forbidden();
    return next();
  } catch (error) {
    log_error(error);
    // Fail closed: a transient DB error must not silently grant access.
    return res.status(500).send(new ServerResponse(false, null, "Could not verify workday access."));
  }
}
