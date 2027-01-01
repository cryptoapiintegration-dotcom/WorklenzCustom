import { NextFunction } from "express";

import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../../interfaces/worklenz-response";
import { ServerResponse } from "../../models/server-response";
import { parseUpdatedAfter } from "../../shared/updated-after";
import { isValidUuid } from "../../shared/validation-helpers";

/** Validates the body of `POST /task-comments/:id/read` and normalizes `read_until` to UTC. */
export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  const { thread_root_id: threadRootId = null, read_until: readUntil = null } = req.body ?? {};

  if (threadRootId !== null && !isValidUuid(threadRootId)) {
    return res.status(400).send(new ServerResponse(false, null, "Invalid thread_root_id"));
  }

  // Same strict ISO-8601 format as the `updated_after` cursor.
  const parsed = parseUpdatedAfter(readUntil ?? undefined);
  if (parsed.present && !parsed.valid) {
    return res.status(400).send(
      new ServerResponse(false, null, "Invalid read_until. Expected an ISO-8601 date-time with a UTC designator or an explicit offset")
    );
  }

  req.body = {
    thread_root_id: threadRootId,
    read_until: parsed.present && parsed.valid ? parsed.value : null,
  };
  return next();
}
