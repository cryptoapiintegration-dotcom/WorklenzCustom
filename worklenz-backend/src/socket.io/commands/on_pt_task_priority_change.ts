import { Server, Socket } from "socket.io";
import { log_error } from "../util";
import db from "../../config/db";
import { PriorityColorCodes, TASK_PRIORITY_COLOR_ALPHA, UNMAPPED } from "../../shared/constants";
import { SocketEvents } from "../events";

export async function on_pt_task_priority_change(_io: Server, socket: Socket, data?: string) {
    try {
        const body = JSON.parse(data as string);

        // An absent key changes nothing; null (or the "No priority" group key) clears the priority
        if (body.priority_id === undefined) return;
        const priorityId: string | null =
            body.priority_id && body.priority_id !== UNMAPPED ? body.priority_id : null;

        const q = `UPDATE cpt_tasks SET priority_id = $2 WHERE id = $1`;

        await db.query(q, [body.task_id, priorityId]);

        const q2 = `SELECT value FROM task_priorities WHERE id = $1`;
        const result = await db.query(q2, [priorityId]);
        const [priority] = result.rows;

        const colorCode = priority
            ? (PriorityColorCodes[priority.value] || PriorityColorCodes["0"]) + TASK_PRIORITY_COLOR_ALPHA
            : null;

        socket.emit(SocketEvents.PT_TASK_PRIORITY_CHANGE.toString(), {
            id: body.task_id,
            parent_task: body.parent_task,
            color_code: colorCode,
            priority_id: priorityId
        });

    } catch (e) {
        log_error(e);
    }
}