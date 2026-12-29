import {NextFunction} from "express";

import db from "../config/db";
import {IWorkLenzRequest} from "../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../interfaces/worklenz-response";
import {ServerResponse} from "../models/server-response";
import {isValidUuid} from "../shared/validation-helpers";
import {log_error} from "../shared/utils";

/**
 * Write routes authorize one task or project, while the SQL behind them trusts the other ids of the body.
 * These checks run after access is verified and keep those ids inside the workspace, for every caller.
 * A `project_id` that only repeats what the server already knows is replaced with the server's value.
 */

/** `$1` is the scope, `$2` the ids; every query returns one row per id that belongs to the scope. */
const IN_SCOPE = {
  projectMember: `SELECT tm.id FROM team_members tm JOIN projects p ON p.team_id = tm.team_id
                   WHERE p.id = $1 AND tm.id = ANY($2::UUID[]);`,
  projectTask: `SELECT id FROM tasks WHERE project_id = $1 AND id = ANY($2::UUID[]);`,
  projectStatus: `SELECT id FROM task_statuses WHERE project_id = $1 AND id = ANY($2::UUID[]);`,
  projectPhase: `SELECT id FROM project_phases WHERE project_id = $1 AND id = ANY($2::UUID[]);`,
  workspaceTask: `SELECT r.id
                    FROM tasks t
                    JOIN projects p ON p.id = t.project_id
                    JOIN projects rp ON rp.team_id = p.team_id
                    JOIN tasks r ON r.project_id = rp.id
                   WHERE t.id = $1 AND r.id = ANY($2::UUID[]);`,
  teamMember: `SELECT id FROM team_members WHERE team_id = $1 AND id = ANY($2::UUID[]);`,
  teamCategory: `SELECT id FROM project_categories WHERE team_id = $1 AND id = ANY($2::UUID[]);`,
  teamFolder: `SELECT id FROM project_folders WHERE team_id = $1 AND id = ANY($2::UUID[]);`,
};

const isAbsent = (value: unknown) => value === undefined || value === null || value === "";

/** True when every present value is the id of a row of the scope. */
async function inScope(kind: keyof typeof IN_SCOPE, scopeId: unknown, values: unknown[]): Promise<boolean> {
  const present = values.filter((value) => !isAbsent(value));
  if (!present.every((value) => typeof value === "string" && isValidUuid(value))) return false;
  const wanted = Array.from(new Set((present as string[]).map((value) => value.toLowerCase())));
  if (!wanted.length) return true;
  const found = await db.query(IN_SCOPE[kind], [scopeId, wanted]);
  return found.rows.length === wanted.length;
}

/**
 * True when one of the values is not a UUID or names a member of another workspace. Unlike `inScope`
 * it accepts ids of removed members, which clients send back with values saved earlier.
 */
export async function hasForeignMember(projectId: string, values: unknown[]): Promise<boolean> {
  const present = values.filter((value) => !isAbsent(value));
  if (!present.every((value) => typeof value === "string" && isValidUuid(value))) return true;
  if (!present.length) return false;
  const found = await db.query(
    `SELECT 1 FROM team_members tm
      WHERE tm.id = ANY($2::UUID[]) AND tm.team_id <> (SELECT team_id FROM projects WHERE id = $1)
      LIMIT 1;`,
    [projectId, present]
  );
  return found.rows.length > 0;
}

async function projectOfTask(taskId: unknown): Promise<string | undefined> {
  const found = await db.query(`SELECT project_id FROM tasks WHERE id = $1;`, [taskId]);
  return found.rows[0]?.project_id;
}

type Check = (req: IWorkLenzRequest) => Promise<string | null>;

/** Runs a check that answers with the reason for refusal, or `null` to let the request through. */
const guard = (check: Check) =>
  async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    try {
      const refusal = await check(req);
      if (refusal) return res.status(400).send(new ServerResponse(false, null, refusal));
      return next();
    } catch (error) {
      log_error(error);
      return res.status(500).send(new ServerResponse(false, null, "An error occurred"));
    }
  };

/** `POST /tasks`, `/tasks/quick-task`, `/tasks/home-task`: runs after access to `body.project_id`. */
export const verifyNewTaskRefs = guard(async (req) => {
  const {project_id, assignees, parent_task_id, status_id, phase_id} = req.body;
  if (!isAbsent(assignees) && !Array.isArray(assignees)) return "Invalid assignees";
  if (!(await inScope("projectMember", project_id, assignees || []))) return "Assignees must belong to your workspace";
  if (!(await inScope("projectTask", project_id, [parent_task_id]))) return "Parent task must belong to the project";
  if (!(await inScope("projectStatus", project_id, [status_id]))) return "Status must belong to the project";
  if (!(await inScope("projectPhase", project_id, [phase_id]))) return "Phase must belong to the project";

  // Only the server fills these: the ids of the files it has just stored and of the recurring schedule.
  delete req.body.attachments;
  delete req.body.schedule_id;
  if (Array.isArray(req.body.attachments_raw)) {
    for (const attachment of req.body.attachments_raw) {
      if (attachment) attachment.project_id = project_id;
    }
  }
  return null;
});

/** `PUT /tasks/:id`: `update_task` adds the assignees to `body.project_id` and sets `body.status_id`. */
export const verifyTaskUpdateRefs = guard(async (req) => {
  const projectId = await projectOfTask(req.params.id);
  const {assignees, status_id} = req.body;
  // `tasksBodyValidator` has already made `assignees` an array.
  if (!(await inScope("projectMember", projectId, assignees))) return "Assignees must belong to your workspace";
  if (!(await inScope("projectStatus", projectId, [status_id]))) return "Status must belong to the project of the task";
  req.body.project_id = projectId;
  return null;
});

/** `PUT /tasks/:id/group`: `body.project_id` names the socket room, `group_value` a status or a phase. */
export const verifyTaskGroupRefs = guard(async (req) => {
  const {group_type, group_value, project_id} = req.body;
  if (isAbsent(project_id)) return null; // the controller refuses the request
  const projectId = await projectOfTask(req.params.id);
  if (group_type === "status" && !(await inScope("projectStatus", projectId, [group_value]))) {
    return "Status must belong to the project of the task";
  }
  if (group_type === "phase" && group_value !== "null" && !(await inScope("projectPhase", projectId, [group_value]))) {
    return "Phase must belong to the project of the task";
  }
  req.body.project_id = projectId;
  return null;
});

/** Bulk task writes: `body.project_id` and `query.project` reach the SQL functions, events and socket rooms. */
export const verifyBulkProjectRefs = guard(async (req) => {
  const sent = [req.body?.project_id, req.query?.project].filter((value) => !isAbsent(value));
  if (!sent.length) return null;
  const taskIds = (req.body.tasks as Array<{id: string}>).map((task) => task.id);
  const found = await db.query(`SELECT DISTINCT project_id FROM tasks WHERE id = ANY($1::UUID[]);`, [taskIds]);
  const projects = (found.rows as Array<{project_id: string}>).map((row) => row.project_id);
  const matches = projects.length === 1 && sent.every((value) => String(value).toLowerCase() === projects[0]);
  return matches ? null : "Project does not match the tasks";
});

/** `POST /task-dependencies`: a task may depend on a task of another project of the same workspace. */
export const verifyDependencyRefs = guard(async (req) => {
  const {task_id, related_task_id} = req.body;
  if (!(await inScope("workspaceTask", task_id, [related_task_id]))) return "Related task must belong to your workspace";
  return null;
});

/** Mentions and files of a comment on the task `body.task_id`. */
async function commentRefs(req: IWorkLenzRequest, taskId: unknown): Promise<string | null> {
  const projectId = await projectOfTask(taskId);
  const mentions: unknown = req.body.mentions;
  if (Array.isArray(mentions) && mentions.length) {
    if (!mentions.every((mention) => mention && typeof mention === "object")) return "Invalid mentions";
    if (!projectId || await hasForeignMember(projectId, mentions.map((mention) => mention.team_member_id))) {
      return "Mentioned members must belong to your workspace";
    }
  }
  if (Array.isArray(req.body.attachments)) {
    for (const attachment of req.body.attachments) {
      if (attachment) attachment.project_id = projectId;
    }
  }
  return null;
}

/** `POST /task-comments` and `/task-comments/attachment`. */
export const verifyNewCommentRefs = guard((req) => commentRefs(req, req.body.task_id));

/** `PUT /task-comments/:id`: the task is the one of the comment, whatever `body.task_id` says. */
export const verifyCommentUpdateRefs = guard(async (req) => {
  const found = await db.query(`SELECT task_id FROM task_comments WHERE id = $1;`, [req.params.id]);
  return commentRefs(req, found.rows[0]?.task_id);
});

/** `PUT /task-comments/reaction/:id` answers with the comments of `task_id`: always the comment's own task. */
export const useTaskOfComment = guard(async (req) => {
  const found = await db.query(`SELECT task_id FROM task_comments WHERE id = $1;`, [req.params.id]);
  req.query.task_id = found.rows[0]?.task_id;
  if (req.body) req.body.task_id = found.rows[0]?.task_id;
  return null;
});

/** `POST /attachments/tasks`: the file is filed under the project of its task. */
export const useProjectOfTask = guard(async (req) => {
  req.body.project_id = await projectOfTask(req.body.task_id);
  return null;
});

/** `POST /project-members`: the permission is checked for `query.current_project_id`. */
export const verifyNewProjectMemberRefs = guard(async (req) => {
  const authorized = req.query.current_project_id;
  if (!isAbsent(req.body.project_id) && req.body.project_id !== authorized) return "Project ids do not match";
  if (!(await inScope("teamMember", req.user?.team_id, [req.body.team_member_id]))) {
    return "Member must belong to your workspace";
  }
  return null;
});

/** `DELETE /project-members/:id`: the row must belong to the project the permission was checked for. */
export const verifyRemovedProjectMember = guard(async (req) => {
  const projectId = req.query.current_project_id || req.body?.project_id;
  const found = isValidUuid(req.params.id)
    ? await db.query(`SELECT 1 FROM project_members WHERE id = $1 AND project_id = $2;`, [req.params.id, projectId])
    : {rows: []};
  return found.rows.length ? null : "Project member not found";
});

/** `POST /projects` and `PUT /projects/:id`: project manager, category and folder of the caller's workspace. */
export const verifyProjectBodyRefs = guard(async (req) => {
  const teamId = req.user?.team_id;
  const {project_manager, category_id, folder_id} = req.body;
  if (!(await inScope("teamMember", teamId, [project_manager?.id]))) return "Project manager must belong to your workspace";
  if (!(await inScope("teamCategory", teamId, [category_id]))) return "Category must belong to your workspace";
  if (!(await inScope("teamFolder", teamId, [folder_id]))) return "Folder must belong to your workspace";
  return null;
});
