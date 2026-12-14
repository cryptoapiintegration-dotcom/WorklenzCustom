import {Server, Socket} from "socket.io";
import db from "../../config/db";
import {SocketEvents} from "../events";

import {getLoggedInUserIdFromSocket, log_error, notifyProjectUpdates} from "../util";
import {getTaskDetails, logStartDateChange} from "../../services/activity-logs/activity-logs.service";
import momentTime from "moment-timezone";
import {verifyNonGuestTaskAccessSocket, logUnauthorizedSocketAccess} from "../authorization";
import {isTaskCreationRestrictedForTask} from "../../shared/task-creation-restriction";
import { DomainEventEmitter } from "../../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../../services/webhooks/webhook-events";

export async function on_task_start_date_change(_io: Server, socket: Socket, data?: string) {
  try {
    const body = JSON.parse(data as string);

    const hasAccess = await verifyNonGuestTaskAccessSocket(socket, body.task_id);
    if (!hasAccess) {
      logUnauthorizedSocketAccess(socket, 'TASK_START_DATE_CHANGE', 'task', body.task_id);
      return;
    }

    // Enforce restrict_task_creation: restricted users cannot modify tasks.
    if (await isTaskCreationRestrictedForTask(getLoggedInUserIdFromSocket(socket), body.task_id)) {
      return;
    }

    const q = `UPDATE tasks
               SET start_date = $2
               WHERE id = $1
               RETURNING start_date, end_date;`;
    const task_data = await getTaskDetails(body.task_id, "start_date");
    const result = await db.query(q, [body.task_id, body.start_date]);

    const [d] = result.rows;
    socket.emit(SocketEvents.TASK_START_DATE_CHANGE.toString(), {
      id: body.task_id,
      start_date: d.start_date ? momentTime.utc(d.start_date).format('YYYY-MM-DD') : null,
      parent_task: body.parent_task,
      end_date: d.end_date ? momentTime.utc(d.end_date).format('YYYY-MM-DD') : null,
      group_id: body.group_id
    });

    notifyProjectUpdates(socket, body.task_id);

    logStartDateChange({
      task_id: body.task_id,
      socket,
      new_value: d.start_date ? momentTime.utc(d.start_date).format('YYYY-MM-DD') : null,
      old_value: task_data.start_date ? momentTime.utc(task_data.start_date).format('YYYY-MM-DD') : null
    });

    const ctx = await DomainEventEmitter.resolveTaskContext(body.task_id);
    if (ctx?.team_id) {
      const actor = await DomainEventEmitter.resolveActorFromUserId(getLoggedInUserIdFromSocket(socket), ctx.team_id);
      const newVal = d.start_date ? momentTime.utc(d.start_date).format('YYYY-MM-DD') : null;
      const oldVal = task_data?.start_date ? momentTime.utc(task_data.start_date).format('YYYY-MM-DD') : null;
      await DomainEventEmitter.emit({
        teamId: ctx.team_id,
        projectId: ctx.project_id,
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        actor,
        data: { task_id: body.task_id, project_id: ctx.project_id, start_date: newVal },
        changes: { start_date: { from: oldVal, to: newVal } },
        dedupeKey: `task.updated:${body.task_id}:start_date`,
      });
    }

    return;
  } catch (error) {
    log_error(error);
  }

  socket.emit(SocketEvents.TASK_START_DATE_CHANGE.toString(), null);
}
