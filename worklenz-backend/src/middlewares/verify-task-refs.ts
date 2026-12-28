import {NextFunction} from "express";

import db from "../config/db";
import {IWorkLenzRequest} from "../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../interfaces/worklenz-response";
import {ServerResponse} from "../models/server-response";
import {isValidUuid} from "../shared/validation-helpers";
import {log_error} from "../shared/utils";

/**
 * `verifyTaskAccess` proves access to the task only, while these routes also take ids of other rows
 * that the SQL functions behind them trust. Both checks run after it and keep those ids inside the
 * workspace of the task (not of the session: a notification link may open a task of another team).
 */

const reject = (res: IWorkLenzResponse, message: string) =>
  res.status(400).send(new ServerResponse(false, null, message));

const fail = (res: IWorkLenzResponse, error: unknown) => {
  log_error(error);
  return res.status(500).send(new ServerResponse(false, null, "An error occurred"));
};

/** `GET /tasks/info`: `project_id` selects the statuses, phases and custom columns of the response. */
export async function verifyTaskInfoProject(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  try {
    const projectId = req.query.project_id;
    if (!projectId) return next();
    if (typeof projectId !== "string" || !isValidUuid(projectId)) return reject(res, "Invalid project");

    const inWorkspace = await db.query(
      `SELECT 1
         FROM tasks t
         JOIN projects tp ON tp.id = t.project_id
         JOIN projects p ON p.team_id = tp.team_id
        WHERE t.id = $1 AND p.id = $2;`,
      [req.query.task_id, projectId]
    );
    if (!inWorkspace.rows.length) return reject(res, "Project must belong to the workspace of the task");
    return next();
  } catch (error) {
    return fail(res, error);
  }
}

/** `PUT /tasks/labels/:id`: replaces the labels of the task; no `labels` clears them. */
export async function verifyTaskLabelsBody(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  try {
    const labels: unknown = req.body?.labels;
    if (labels === undefined || labels === null) return next();
    if (!Array.isArray(labels) || !labels.every((id) => typeof id === "string" && isValidUuid(id))) {
      return reject(res, "Invalid labels");
    }

    const wanted = Array.from(new Set((labels as string[]).map((id) => id.toLowerCase())));
    if (wanted.length) {
      const found = await db.query(
        `SELECT l.id
           FROM tasks t
           JOIN projects p ON p.id = t.project_id
           JOIN team_labels l ON l.team_id = p.team_id
          WHERE t.id = $1 AND l.id = ANY($2::UUID[]);`,
        [req.params.id, wanted]
      );
      if (found.rows.length !== wanted.length) return reject(res, "Labels must belong to the workspace of the task");
    }
    return next();
  } catch (error) {
    return fail(res, error);
  }
}
