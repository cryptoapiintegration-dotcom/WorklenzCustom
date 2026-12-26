import {NextFunction} from "express";

import {IWorkLenzRequest} from "../../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../../interfaces/worklenz-response";
import {ServerResponse} from "../../models/server-response";
import {isValidUuid} from "../../shared/validation-helpers";

const THREAD_FIELDS = ["parent_comment_id", "assignee_id"] as const;

/**
 * Validates the optional thread fields of POST /task-comments.
 * Unlike the legacy comment body validator this answers a real HTTP 400.
 */
export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  for (const field of THREAD_FIELDS) {
    const value = req.body?.[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || !isValidUuid(value)) {
      return res.status(400).send(new ServerResponse(false, null, `${field} must be a valid UUID or null`));
    }
  }
  return next();
}
