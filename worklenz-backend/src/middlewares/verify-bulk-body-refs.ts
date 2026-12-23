import {NextFunction} from "express";

import db from "../config/db";
import {IWorkLenzRequest} from "../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../interfaces/worklenz-response";
import {ServerResponse} from "../models/server-response";
import {isValidUuid} from "../shared/validation-helpers";
import {log_error} from "../shared/utils";
import {UNMAPPED} from "../shared/constants";

/**
 * `verifyBulkTaskAccessMiddleware` proves that every task in `body.tasks` belongs to the caller's
 * team, but the bulk endpoints also take other ids from the body (project, members, labels,
 * status). The bulk SQL functions trust those ids, so a caller (notably a bearer-token/PAT caller)
 * could otherwise reference rows of another team. These middlewares run after the tasks have been
 * mapped to `[{id}]` and verified, and refuse any reference that is not provably in scope.
 */

const reject = (res: IWorkLenzResponse, message: string) =>
  res.status(400).send(new ServerResponse(false, null, message));

const taskIdsOf = (req: IWorkLenzRequest): string[] =>
  (Array.isArray(req.body?.tasks) ? req.body.tasks : [])
    .map((t: any) => (typeof t === "string" ? t : t?.id))
    .filter(Boolean);

const idsOf = (list: unknown): string[] | null => {
  if (!Array.isArray(list)) return null;
  const ids = list.map((x: any) => (typeof x === "string" ? x : x?.id));
  return ids.every((id) => typeof id === "string" && isValidUuid(id)) ? (ids as string[]) : null;
};

const unique = (ids: string[]) => Array.from(new Set(ids));

/** `PUT /tasks/bulk/members`: one project (derived from the tasks) and members of the caller's team. */
export async function verifyBulkMembersBody(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  try {
    const teamId = req.user?.team_id;
    const taskIds = taskIdsOf(req);
    const memberIds = idsOf(req.body?.members);
    if (!teamId || !taskIds.length || !memberIds) return reject(res, "Invalid tasks or members");

    const projects = await db.query(
      `SELECT DISTINCT t.project_id
         FROM tasks t JOIN projects p ON p.id = t.project_id
        WHERE t.id = ANY($1::UUID[]) AND p.team_id = $2;`,
      [taskIds, teamId]
    );
    const projectIds = (projects.rows as Array<{ project_id: string }>).map((r) => r.project_id);
    if (projectIds.length !== 1) return reject(res, "All tasks must belong to a single project");
    if (req.body.project_id && req.body.project_id !== projectIds[0]) {
      return reject(res, "project_id does not match the tasks");
    }
    req.body.project_id = projectIds[0];

    const wanted = unique(memberIds);
    if (wanted.length) {
      const members = await db.query(
        `SELECT id FROM team_members WHERE id = ANY($1::UUID[]) AND team_id = $2 AND active IS NOT FALSE;`,
        [wanted, teamId]
      );
      if (members.rows.length !== wanted.length) return reject(res, "Members must belong to your team");
    }
    return next();
  } catch (error) {
    log_error(error);
    return res.status(500).send(new ServerResponse(false, null, "An error occurred"));
  }
}

/** `PUT /tasks/bulk/label`: labels must belong to the caller's team (new labels are created per team). */
export async function verifyBulkLabelsBody(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  try {
    if (req.body?.text) return next();
    const teamId = req.user?.team_id;
    const labelIds = idsOf(req.body?.labels);
    if (!teamId || !labelIds) return reject(res, "Invalid labels");

    const wanted = unique(labelIds);
    if (wanted.length) {
      const labels = await db.query(
        `SELECT id FROM team_labels WHERE id = ANY($1::UUID[]) AND team_id = $2;`,
        [wanted, teamId]
      );
      if (labels.rows.length !== wanted.length) return reject(res, "Labels must belong to your team");
    }
    return next();
  } catch (error) {
    log_error(error);
    return res.status(500).send(new ServerResponse(false, null, "An error occurred"));
  }
}

/** `PUT /tasks/bulk/status`: the status must belong to the project of every task being changed. */
export async function verifyBulkStatusBody(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  try {
    const statusId = String(req.body?.status_id ?? "");
    const taskIds = taskIdsOf(req);
    if (!isValidUuid(statusId) || !taskIds.length) return reject(res, "Invalid status or tasks");

    const outside = await db.query(
      `SELECT 1
         FROM tasks t
        WHERE t.id = ANY($1::UUID[])
          AND NOT EXISTS (SELECT 1 FROM task_statuses s WHERE s.id = $2 AND s.project_id = t.project_id)
        LIMIT 1;`,
      [taskIds, statusId]
    );
    if (outside.rows.length) return reject(res, "Status must belong to the project of every task");
    return next();
  } catch (error) {
    log_error(error);
    return res.status(500).send(new ServerResponse(false, null, "An error occurred"));
  }
}

/** `PUT /tasks/bulk/phase`: the phase must belong to the project of every task (or be the unmapped sentinel). */
export async function verifyBulkPhaseBody(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  try {
    const phaseId = String(req.body?.phase_id ?? "");
    if (phaseId === UNMAPPED) return next();
    const taskIds = taskIdsOf(req);
    if (!isValidUuid(phaseId) || !taskIds.length) return reject(res, "Invalid phase or tasks");

    const outside = await db.query(
      `SELECT 1
         FROM tasks t
        WHERE t.id = ANY($1::UUID[])
          AND NOT EXISTS (SELECT 1 FROM project_phases ph WHERE ph.id = $2 AND ph.project_id = t.project_id)
        LIMIT 1;`,
      [taskIds, phaseId]
    );
    if (outside.rows.length) return reject(res, "Phase must belong to the project of every task");
    return next();
  } catch (error) {
    log_error(error);
    return res.status(500).send(new ServerResponse(false, null, "An error occurred"));
  }
}
