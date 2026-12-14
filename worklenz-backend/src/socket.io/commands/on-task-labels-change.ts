import {Server, Socket} from "socket.io";
import db from "../../config/db";
import WorklenzControllerBase from "../../controllers/worklenz-controller-base";
import {SocketEvents} from "../events";

import {log_error, notifyProjectUpdates} from "../util";
import {logLabelsUpdate} from "../../services/activity-logs/activity-logs.service";
import {verifyNonGuestTaskAccessSocket, logUnauthorizedSocketAccess} from "../authorization";
import {getLoggedInUserIdFromSocket} from "../util";
import { DomainEventEmitter } from "../../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../../services/webhooks/webhook-events";

export async function on_task_label_change(_io: Server, socket: Socket, data?: string) {
  try {
    const body = JSON.parse(data as string);
    
    const hasAccess = await verifyNonGuestTaskAccessSocket(socket, body.task_id);
    if (!hasAccess) {
      logUnauthorizedSocketAccess(socket, 'TASK_LABELS_CHANGE', 'task', body.task_id);
      return;
    }
    const q = `SELECT add_or_remove_task_label($1, $2) AS labels;`;
    const result = await db.query(q, [body.task_id, body.label_id]);
    const [d] = result.rows;

    // Bump task updated_at so "Updated X ago" reflects the label change
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [body.task_id]);
    const labels = WorklenzControllerBase.createTagList(d.labels || [], 2);
    socket.emit(SocketEvents.TASK_LABELS_CHANGE.toString(), {
      id: body.task_id, parent_task: body.parent_task, all_labels: d.labels || [], labels
    });
    logLabelsUpdate({
      task_id: body.task_id,
      socket,
      new_value: body.label_id,
      old_value: null
    });
    notifyProjectUpdates(socket, body.task_id);

    const ctx = await DomainEventEmitter.resolveTaskContext(body.task_id);
    if (ctx?.team_id) {
      const actor = await DomainEventEmitter.resolveActorFromUserId(getLoggedInUserIdFromSocket(socket), ctx.team_id);
      await DomainEventEmitter.emit({
        teamId: ctx.team_id,
        projectId: ctx.project_id,
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        actor,
        data: { task_id: body.task_id, project_id: ctx.project_id, labels: d.labels || [] },
        dedupeKey: `task.updated:${body.task_id}:labels`,
      });
    }
  } catch (error) {
    log_error(error);
  }
}
