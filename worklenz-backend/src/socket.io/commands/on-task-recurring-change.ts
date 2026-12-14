import { verifyNonGuestTaskAccessSocket } from "../authorization";
import { Server, Socket } from "socket.io";
import { getLoggedInUserIdFromSocket, log_error } from "../util";
import { SocketEvents } from "../events";
import TasksRecurringController from "../../controllers/task-recurring-controller";
import { isTaskCreationRestrictedForTask } from "../../shared/task-creation-restriction";
import { isAssigneeScopeEditRestrictedForTask } from "../../shared/assignee-task-scope";
import { DomainEventEmitter } from "../../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../../services/webhooks/webhook-events";

export async function on_task_recurring_change(_io: Server, socket: Socket, data?: { task_id?: string, schedule_id?: string }) {
    if (!data?.task_id) return;
    if (!(await verifyNonGuestTaskAccessSocket(socket, data.task_id))) return;
    try {
        const userId = getLoggedInUserIdFromSocket(socket);

        // Enforce restrict_task_creation: restricted users cannot modify tasks.
        if (await isTaskCreationRestrictedForTask(userId, data.task_id)) {
            return;
        }
        if (await isAssigneeScopeEditRestrictedForTask(userId, data.task_id)) {
            return;
        }

        if (!data.schedule_id) {
            const scheduleData = await TasksRecurringController.createTaskSchedule(data.task_id, userId);

            socket.emit(SocketEvents.TASK_RECURRING_CHANGE.toString(), {
                task_id: data?.task_id,
                id: scheduleData.id,
                schedule_type: scheduleData.schedule_type
            });
        } else {
            await TasksRecurringController.removeTaskSchedule(data.schedule_id);
            socket.emit(SocketEvents.TASK_RECURRING_CHANGE.toString(), {
                task_id: data?.task_id,
                id: null,
                schedule_type: null
            });
        }

        const ctx = await DomainEventEmitter.resolveTaskContext(data.task_id);
        if (ctx?.team_id) {
            const actor = await DomainEventEmitter.resolveActorFromUserId(userId, ctx.team_id);
            await DomainEventEmitter.emit({
                teamId: ctx.team_id,
                projectId: ctx.project_id,
                eventType: WEBHOOK_EVENTS.TASK_UPDATED,
                actor,
                data: { task_id: data.task_id, project_id: ctx.project_id, recurring: !data.schedule_id },
                dedupeKey: `task.updated:${data.task_id}:recurring`,
            });
        }

    } catch (e) {
        log_error(e);
    }
}