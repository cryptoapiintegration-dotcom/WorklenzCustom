import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { isTaskCreationRestrictedForTask } from "../shared/task-creation-restriction";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";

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
    const result = await db.query(q, [task_id, related_task_id, dependency_type]);
    // Bump task updated_at so "Updated X ago" reflects the new dependency
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [task_id]);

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

  @HandleExceptions()
  public static async getTaskDependencies(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { id } = req.params;

    const q = `SELECT 
                    td.id,
                    t2.name AS task_name,
                    td.dependency_type,
                    CONCAT(p.key, '-', t2.task_no) AS task_key
                FROM 
                    task_dependencies td
                LEFT JOIN 
                    tasks t ON td.task_id = t.id
                LEFT JOIN 
                    tasks t2 ON td.related_task_id = t2.id
                LEFT JOIN 
                    projects p ON t.project_id = p.id
                WHERE 
                    td.task_id = $1;`;
    const result = await db.query(q, [id]);

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  public static async deleteById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const {id} = req.params;

    // Enforce restrict_task_creation: restricted users cannot modify tasks.
    const owning = await db.query(`SELECT task_id FROM task_dependencies WHERE id = $1;`, [id]);
    if (await isTaskCreationRestrictedForTask(req.user?.id, owning.rows[0]?.task_id)) {
      return res.status(403).send(
        new ServerResponse(false, null, "Task creation is restricted. Please contact admin for access.")
      );
    }

    const q = `DELETE FROM task_dependencies WHERE id = $1 RETURNING id, task_id, related_task_id, dependency_type;`;
    const result = await db.query(q, [id]);
    const [data] = result.rows;
    if (data) {
      // Bump task updated_at so "Updated X ago" reflects the removed dependency
      if (data.task_id) await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [data.task_id]);
      // Nothing is emitted when the delete matched no row.
      await emitDependencyEvent(req, WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED, data);
    }
    // The response keeps its original shape ({ task_id } rows).
    return res.status(200).send(new ServerResponse(true, result.rows.map((row: { task_id: string }) => ({ task_id: row.task_id }))));
  }
}