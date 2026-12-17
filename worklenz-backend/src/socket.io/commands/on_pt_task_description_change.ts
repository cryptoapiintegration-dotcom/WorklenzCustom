import { Server, Socket } from "socket.io";
import { getLoggedInUserIdFromSocket, log_error } from "../util";
import db from "../../config/db";
import { sanitizeRichTextDescription } from "../../shared/utils";
import { MAX_TASK_DESCRIPTION_LENGTH } from "../../shared/task-input-validation";
import { logUnauthorizedSocketAccess } from "../authorization";
import { SocketEvents } from "../events";

function isEmptyParagraphContent(innerLower: string): boolean {
    if (!innerLower) {
        return true;
    }
    if (!innerLower.startsWith("<br") || !innerLower.endsWith(">")) {
        return false;
    }
    let idx = 3;
    while (idx < innerLower.length - 1 && /\s/.test(innerLower.charAt(idx))) {
        idx++;
    }
    if (idx < innerLower.length - 1 && innerLower.charAt(idx) === "/") {
        idx++;
    }
    while (idx < innerLower.length - 1 && /\s/.test(innerLower.charAt(idx))) {
        idx++;
    }
    return idx === innerLower.length - 1;
}

export function stripEmptyParagraphEdges(value: string): string {
    const lower = value.toLowerCase();
    let start = 0;
    let end = value.length;

    while (start < end) {
        while (start < end && /\s/.test(value.charAt(start))) {
            start++;
        }
        if (!lower.startsWith("<p>", start)) {
            break;
        }
        const closeIdx = lower.indexOf("</p>", start + 3);
        if (closeIdx === -1 || closeIdx + 4 > end) {
            break;
        }
        if (!isEmptyParagraphContent(lower.slice(start + 3, closeIdx))) {
            break;
        }
        start = closeIdx + 4;
    }

    while (end > start) {
        while (end > start && /\s/.test(value.charAt(end - 1))) {
            end--;
        }
        if (end - start < 7 || !lower.endsWith("</p>", end)) {
            break;
        }
        const openIdx = lower.lastIndexOf("<p>", end - 4);
        if (openIdx < start) {
            break;
        }
        if (!isEmptyParagraphContent(lower.slice(openIdx + 3, end - 4))) {
            break;
        }
        end = openIdx;
    }

    return value.slice(start, end);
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

        if (body?.description !== null && typeof body?.description !== "string") {
            return;
        }

        let description: string | null = null;
        if (typeof body.description === "string") {
            if (Array.from(body.description).length > MAX_TASK_DESCRIPTION_LENGTH) {
                return;
            }

            const rawDescription = stripEmptyParagraphEdges(body.description);
            const sanitized = rawDescription
                ? stripEmptyParagraphEdges(sanitizeRichTextDescription(rawDescription))
                : "";
            if (Array.from(sanitized).length > MAX_TASK_DESCRIPTION_LENGTH) {
                return;
            }
            description = sanitized || null;
        }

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