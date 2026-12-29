import {Server, Socket} from "socket.io";
import db from "../../config/db";
import {PriorityColorCodes, PriorityColorCodesDark, TASK_PRIORITY_COLOR_ALPHA, UNMAPPED} from "../../shared/constants";
import {SocketEvents} from "../events";

import {getLoggedInUserIdFromSocket, notifyProjectUpdates} from "../util";
import {getTaskDetails, logPriorityChange} from "../../services/activity-logs/activity-logs.service";
import { ExternalNotificationsService } from "../../services/external-notifications.service";
import { log_error } from "../../shared/utils";
import {verifyNonGuestTaskAccessSocket, logUnauthorizedSocketAccess} from "../authorization";
import { DomainEventEmitter } from "../../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../../services/webhooks/webhook-events";

export async function on_task_priority_change(_io: Server, socket: Socket, data?: string) {
  try {
    const body = JSON.parse(data as string);
    
    const hasAccess = await verifyNonGuestTaskAccessSocket(socket, body.task_id);
    if (!hasAccess) {
      logUnauthorizedSocketAccess(socket, 'TASK_PRIORITY_CHANGE', 'task', body.task_id);
      return;
    }
    
    // An absent key changes nothing; null (or the "No priority" group key) clears the priority
    if (body.priority_id === undefined) return;
    const priorityId: string | null =
      body.priority_id && body.priority_id !== UNMAPPED ? body.priority_id : null;

    const task_data = await getTaskDetails(body.task_id, "priority_id");

    const q = `UPDATE tasks SET priority_id = $2 WHERE id = $1;`;
    await db.query(q, [body.task_id, priorityId]);

    const q2 = "SELECT name, value FROM task_priorities WHERE id = $1;";
    const result = await db.query(q2, [priorityId]);
    const [priority] = result.rows;

    const colorCode = priority
      ? (PriorityColorCodes[priority.value] || PriorityColorCodes["0"]) + TASK_PRIORITY_COLOR_ALPHA
      : null;
    const colorCodeDark = priority
      ? PriorityColorCodesDark[priority.value] || PriorityColorCodesDark["0"]
      : null;

    socket.emit(SocketEvents.TASK_PRIORITY_CHANGE.toString(), {
      id: body.task_id,
      parent_task: body.parent_task,
      color_code: colorCode,
      color_code_dark: colorCodeDark,
      priority_id: priorityId,
      priority_name: priority?.name ?? null,
      priority_value: priority ? parseInt(priority.value) || 0 : null
    });

    logPriorityChange({
      task_id: body.task_id,
      socket,
      new_value: priorityId as string,
      old_value: task_data.priority_id
    });

    notifyProjectUpdates(socket, body.task_id);

    const userId = getLoggedInUserIdFromSocket(socket);
    const projectQuery = `SELECT project_id FROM tasks WHERE id = $1`;
    const projectResult = await db.query(projectQuery, [body.task_id]);
    const projectId = projectResult.rows[0]?.project_id;

    // Send external notifications (Slack, Teams)
    try {
      const userQuery = `SELECT name FROM users WHERE id = $1`;
      const userResult = await db.query(userQuery, [userId]);
      const userName = userResult.rows[0]?.name || "Unknown User";

      if (projectId) {
        await ExternalNotificationsService.sendExternalNotifications(
          projectId,
          body.task_id,
          "priority_changed",
          userName,
          undefined,
          userId
        );
      }
    } catch (notifError) {
      log_error("Error sending external notifications:", notifError);
      // Don't throw - continue even if notifications fail
    }

    if (projectId) {
      const teamId = await DomainEventEmitter.resolveTeamIdByProject(projectId);
      if (teamId) {
        const actor = await DomainEventEmitter.resolveActorFromUserId(userId, teamId);
        await DomainEventEmitter.emit({
          teamId,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor,
          data: { task_id: body.task_id, project_id: projectId, priority_id: priorityId },
          changes: { priority_id: { old: task_data?.priority_id ?? null, new: priorityId } },
        });
      }
    }
  } catch (error) {
    log_error(error);
  }
}
