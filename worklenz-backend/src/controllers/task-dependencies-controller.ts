import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { isTaskCreationRestrictedForTask } from "../shared/task-creation-restriction";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";
import { getVisibleProjectIds } from "../shared/project-role-permissions";
import { userHasProjectAccessInTeam } from "../middlewares/verify-project-access";
import { canUserViewTask } from "../shared/assignee-task-scope";
import { withBlockerAdded, withBlockersRemoved } from "../services/notifications/task-event-notifications.service";

/**
 * Publishes a dependency webhook event after the DB write has succeeded.
 * `related_task_id` is the blocker for `blocked_by` dependencies.
 */
async function emitDependencyEvent(
  req: IWorkLenzRequest,
  eventType: typeof WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED | typeof WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED,
  dependency: { id: string; task_id: string; related_task_id: string; dependency_type: string },
): Promise<void> {
  const ctx = await DomainEventEmitter.resolveTaskContext(dependency.task_id);
  const teamId = ctx?.team_id ?? (req.user?.team_id as string | undefined);
  if (!teamId) return;
  await DomainEventEmitter.emit({
    teamId,
    projectId: ctx?.project_id ?? null,
    eventType,
    actor: DomainEventEmitter.buildActorFromRequest(req),
    data: {
      dependency_id: dependency.id,
      task_id: dependency.task_id,
      related_task_id: dependency.related_task_id,
      dependency_type: dependency.dependency_type,
      parent_task_id: ctx?.parent_task_id ?? null,
    },
  });
}

interface ITaskDependencyItem {
  /** Dependency row id (`task_dependencies.id`). */
  id: string;
  /** The OTHER task: the blocker in `blocked_by`, the blocked task in `blocks`. */
  related_task_id: string;
  /** Name of the other task; `null` when its project is not visible to the caller. */
  task_name: string | null;
  /** `PROJECT_KEY-no` of the other task; `null` when its project is not visible to the caller. */
  task_key: string | null;
  dependency_type: string;
}

export default class TaskdependenciesController extends WorklenzControllerBase {
  @HandleExceptions({
    raisedExceptions: {
      "DEPENDENCY_EXISTS": `Task dependency already exists.`,
      "SELF_DEPENDENCY": `A task cannot depend on itself.`,
      "CIRCULAR_DEPENDENCY": `This dependency would create a circular relationship.`
    }
  })
  public static async saveTaskDependency(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const {task_id, related_task_id, dependency_type } = req.body;

    // Enforce restrict_task_creation: restricted users cannot modify tasks.
    if (await isTaskCreationRestrictedForTask(req.user?.id, task_id)) {
      return res.status(403).send(
        new ServerResponse(false, null, "Task creation is restricted. Please contact admin for access.")
      );
    }

    const q = `SELECT insert_task_dependency($1, $2, $3);`;
    const result = await withBlockerAdded(req.user?.id as string, task_id, related_task_id, async client => {
      const inserted = await client.query(q, [task_id, related_task_id, dependency_type]);
      // Bump updated_at on both ends so "Updated X ago" and the `updated_after` reconciliation cursor
      // reflect the new dependency (the blocked task's `blocked_by` and the blocker's `blocks` changed).
      // In this transaction, which holds both rows: a later two-row update could deadlock a deletion.
      await client.query(`UPDATE tasks SET updated_at = NOW() WHERE id = ANY($1::UUID[]);`, [[task_id, related_task_id]]);
      return inserted;
    });

    // insert_task_dependency raises DEPENDENCY_EXISTS on a no-op insert, so reaching this
    // point means exactly one new row was written.
    const created = await db.query(
      `SELECT id, task_id, related_task_id, dependency_type
       FROM task_dependencies
       WHERE task_id = $1 AND related_task_id = $2 AND dependency_type = $3
       LIMIT 1;`,
      [task_id, related_task_id, dependency_type],
    );
    if (created.rows[0]) {
      await emitDependencyEvent(req, WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED, created.rows[0]);
    }
    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  /**
   * Returns both directions of the dependency graph for task `:id`:
   *  - `blocked_by`: rows where `task_id = :id`; `related_task_id` is the task that blocks `:id`.
   *  - `blocks`: rows where `related_task_id = :id`; `related_task_id` in the item is the task blocked by `:id`.
   *
   * Every item describes the OTHER task: `{ id (dependency row id), related_task_id, task_name, task_key, dependency_type }`.
   * Both arrays are always present. Only tasks of the same team as `:id` are returned; for tasks in
   * projects the caller cannot see, or that `restrict_tasks_to_assignee` hides from them, `task_name` and `task_key` are `null`.
   */
  @HandleExceptions()
  public static async getTaskDependencies(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { id } = req.params;

    const q = `SELECT d.direction,
                      d.id,
                      d.related_task_id,
                      d.dependency_type,
                      other.name AS task_name,
                      CONCAT(op.key, '-', other.task_no) AS task_key,
                      op.id AS project_id,
                      op.team_id
               FROM (SELECT 'blocked_by' AS direction, td.id, td.related_task_id AS related_task_id,
                            td.dependency_type, td.created_at
                     FROM task_dependencies td
                     WHERE td.task_id = $1
                     UNION ALL
                     SELECT 'blocks' AS direction, td.id, td.task_id AS related_task_id,
                            td.dependency_type, td.created_at
                     FROM task_dependencies td
                     WHERE td.related_task_id = $1) d
                        INNER JOIN tasks other ON other.id = d.related_task_id
                        INNER JOIN projects op ON op.id = other.project_id
               WHERE op.team_id = (SELECT p.team_id
                                   FROM tasks t
                                          INNER JOIN projects p ON p.id = t.project_id
                                   WHERE t.id = $1)
               ORDER BY d.created_at, d.id;`;
    const result = await db.query(q, [id]);

    // A task name/key is only disclosed when the caller can see the other task's project:
    // the project-role "View project" grant AND project access (member, or owner/admin/team lead).
    const teamId = result.rows[0]?.team_id as string | undefined;
    const userId = req.user?.id;
    const grantedProjectIds = new Set(
      teamId ? await getVisibleProjectIds(userId, teamId) : []
    );
    const accessibleProjectIds = new Set<string>();
    if (userId && teamId) {
      const candidateProjectIds = [...new Set<string>(result.rows.map(row => row.project_id))]
        .filter(projectId => grantedProjectIds.has(projectId));
      for (const projectId of candidateProjectIds) {
        if (await userHasProjectAccessInTeam(projectId, userId, teamId, !!req.user?.owner, !!req.user?.is_admin)) {
          accessibleProjectIds.add(projectId);
        }
      }
    }

    // Projects with `restrict_tasks_to_assignee` expose only the member's own tasks (and parents of
    // their subtasks), so the project-level check is not enough: apply the task-level rule too.
    // The DB-backed check is used (no session) so Owner/Admin/Team Lead/Guest/PM exemptions are
    // resolved for the task's own team.
    const visibleRelatedTaskIds = new Set<string>();
    if (userId) {
      const candidateTaskIds = [...new Set<string>(
        result.rows
          .filter(row => accessibleProjectIds.has(row.project_id))
          .map(row => row.related_task_id)
      )];
      const verdicts = await Promise.all(candidateTaskIds.map(taskId => canUserViewTask(userId, taskId)));
      candidateTaskIds.forEach((taskId, index) => {
        if (verdicts[index]) visibleRelatedTaskIds.add(taskId);
      });
    }

    const data: { blocked_by: ITaskDependencyItem[]; blocks: ITaskDependencyItem[] } = { blocked_by: [], blocks: [] };
    for (const row of result.rows) {
      const canSeeOtherTask = accessibleProjectIds.has(row.project_id) && visibleRelatedTaskIds.has(row.related_task_id);
      data[row.direction as "blocked_by" | "blocks"].push({
        id: row.id,
        related_task_id: row.related_task_id,
        task_name: canSeeOtherTask ? row.task_name : null,
        task_key: canSeeOtherTask ? row.task_key : null,
        dependency_type: row.dependency_type,
      });
    }

    return res.status(200).send(new ServerResponse(true, data));
  }

  public static async deleteById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const {id} = req.params;

    // Enforce restrict_task_creation: restricted users cannot modify tasks.
    const owning = await db.query(`SELECT task_id, related_task_id FROM task_dependencies WHERE id = $1;`, [id]);
    if (await isTaskCreationRestrictedForTask(req.user?.id, owning.rows[0]?.task_id)) {
      return res.status(403).send(
        new ServerResponse(false, null, "Task creation is restricted. Please contact admin for access.")
      );
    }

    const q = `DELETE FROM task_dependencies WHERE id = $1 RETURNING id, task_id, related_task_id, dependency_type;`;
    const result = await withBlockersRemoved(
      req.user?.id as string,
      [owning.rows[0]?.related_task_id],
      async client => {
        const deleted = await client.query(q, [id]);
        const [row] = deleted.rows;
        if (row) {
          // Bump updated_at on both ends so "Updated X ago" and the `updated_after` cursor reflect the removed
          // dependency. In this transaction, which holds both rows, as on creation.
          await client.query(
            `UPDATE tasks SET updated_at = NOW() WHERE id = ANY($1::UUID[]);`,
            [[row.task_id, row.related_task_id].filter(Boolean)]
          );
        }
        return deleted;
      },
      { blockedTaskId: owning.rows[0]?.task_id }
    );
    const [data] = result.rows;
    if (data) {
      // Nothing is emitted when the delete matched no row.
      await emitDependencyEvent(req, WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED, data);
    }
    // The response keeps its original shape ({ task_id } rows).
    return res.status(200).send(new ServerResponse(true, result.rows.map((row: { task_id: string }) => ({ task_id: row.task_id }))));
  }
}