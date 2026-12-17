import { Server, Socket } from "socket.io";
import { getLoggedInUserIdFromSocket, log_error } from "../util";
import db from "../../config/db";
import { sanitizeRichTextDescription } from "../../shared/utils";
import { logUnauthorizedSocketAccess } from "../authorization";
import { SocketEvents } from "../events";

const EMPTY_PARAGRAPH_EDGE_REGEX = /(^(?:\s*<p>(?:<br\s*\/?>)?<\/p>)*)|((?:<p>(?:<br\s*\/?>)?<\/p>\s*)*$)/gi;

function stripEmptyParagraphEdges(value: string): string {
    return value.replace(EMPTY_PARAGRAPH_EDGE_REGEX, "").trim();
}

export async function on_pt_task_description_change(_io: Server, socket: Socket, data?: string) {
    try {
        const body = JSON.parse(data as string);
        const userId = getLoggedInUserIdFromSocket(socket);
        const taskId = typeof body?.task_id === "string" ? body.task_id.trim() : "";

        if (!userId || !taskId) {
            logUnauthorizedSocketAccess(socket, "PT_TASK_DESCRIPTION_CHANGE", "cpt_task", taskId);
            return;
        }

        const rawDescription = typeof body.description === "string"
            ? stripEmptyParagraphEdges(body.description)
            : "";
        const sanitized = rawDescription
            ? stripEmptyParagraphEdges(sanitizeRichTextDescription(rawDescription))
            : "";
        const description = sanitized || null;

        const q = `
            UPDATE cpt_tasks t
            SET description = $2
            FROM custom_project_templates cpt
            JOIN team_members tm ON tm.team_id = cpt.team_id AND tm.user_id = $3 AND tm.active IS TRUE AND tm.is_guest IS FALSE
            WHERE t.id = $1 AND cpt.id = t.template_id
            RETURNING t.description;
        `;
        const result = await db.query(q, [taskId, description, userId]);
        if (!result.rows.length) {
            logUnauthorizedSocketAccess(socket, "PT_TASK_DESCRIPTION_CHANGE", "cpt_task", taskId);
            return;
        }

        socket.emit(SocketEvents.PT_TASK_DESCRIPTION_CHANGE.toString(), {
            id: taskId,
            description,
        });
    } catch (e) {
        log_error(e);
    }
}