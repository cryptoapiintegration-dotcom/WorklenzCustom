import db from "../../config/db";
import { IPassportSession } from "../../interfaces/passport-session";
import {
  buildTaskVisibleToUserSql,
  isAssigneeScopeSessionExempt,
} from "../../shared/assignee-task-scope";
import { IO } from "../../shared/io";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import { getProjectIdsByPermission } from "../../shared/project-role-permissions";
import { SocketEvents } from "../../socket.io/events";

/**
 * The Home Inbox "Activity" feed: the user's task notifications of the session team, limited to
 * tasks the user can open now. Nothing is stored for the feed itself, it reads user_notifications.
 */

export interface IActivityCursor {
  createdAt: string;
  id: string;
}

export interface IActivityItem {
  id: string;
  message: string;
  message_key: string | null;
  message_params: Record<string, string> | string | null;
  notification_type_key: string | null;
  created_at: Date | string;
  read: boolean;
  resolved: boolean;
  task_id: string;
  task_name: string;
  project_id: string;
  project_name: string;
  project_color: string | null;
  comment_id: string | null;
}

export interface IActivityPage {
  items: IActivityItem[];
  next_cursor: string | null;
}

/** What an open client needs to patch the rows it shows. */
export interface INotificationStateChange {
  changes?: { id: string; read?: boolean; resolved?: boolean; deleted?: boolean }[];
  all_read?: boolean;
}

/** Every open tab of the user joins the `user:<id>` room. */
export function emitNotificationState(userId: string, payload: INotificationStateChange): void {
  IO.emitToRoom(`user:${userId}`, SocketEvents.NOTIFICATIONS_STATE_CHANGE, payload);
}

export function encodeActivityCursor(cursor: IActivityCursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`).toString("base64url");
}

export function decodeActivityCursor(value: string): IActivityCursor | null {
  const [createdAt, id] = Buffer.from(value, "base64url").toString("utf8").split("|");
  const isTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(createdAt ?? "")
    && !Number.isNaN(Date.parse(createdAt));
  const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id ?? "");
  return isTimestamp && isId ? { createdAt, id } : null;
}

/**
 * FROM and WHERE of the feed, with the parameters $1..$4 they use. The rules are those of the
 * "Comments for me" feed, without its notification proof: every row here is a notification, so that
 * proof would make the assignee scope a no-op.
 */
async function buildVisibleActivity(
  user: IPassportSession,
  teamId: string
): Promise<{ source: string; params: unknown[] }> {
  const userId = user.id as string;
  const projectIds = await getProjectIdsByPermission(userId, teamId, [
    PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT,
  ]);
  const canSeeAllProjects = Boolean(user.owner || user.is_admin);

  // A restricted member keeps a task they are not assigned to when a comment on it mentions them
  // or is assigned to them.
  const assigneeScope = isAssigneeScopeSessionExempt(user)
    ? ""
    : `AND (
         ${buildTaskVisibleToUserSql("t.id", "$1::UUID")}
         OR EXISTS (
           SELECT 1
           FROM task_comment_mentions tcm
                    JOIN task_comments mentioned ON mentioned.id = tcm.comment_id
                    JOIN team_members informed ON informed.id = tcm.informed_by
           WHERE mentioned.task_id = t.id
             AND mentioned.is_deleted IS NOT TRUE
             AND informed.user_id = $1::UUID
         )
         OR EXISTS (
           SELECT 1
           FROM task_comments assigned
           WHERE assigned.task_id = t.id
             AND assigned.is_deleted IS NOT TRUE
             AND assigned.assignee_id = $1::UUID
         )
       )`;

  const source = `
    FROM user_notifications un
             JOIN tasks t ON t.id = un.task_id
             JOIN projects p ON p.id = t.project_id
    WHERE un.user_id = $1::UUID
      AND un.team_id = $2::UUID
      AND p.team_id = $2::UUID
      AND t.archived IS FALSE
      AND NOT EXISTS (SELECT 1
                      FROM archived_projects
                      WHERE project_id = p.id
                        AND user_id = $1::UUID)
      AND ($3::BOOLEAN OR is_member_of_project(p.id, $1::UUID, $2::UUID))
      AND p.id = ANY($4::UUID[])
      ${assigneeScope}
  `;

  return {
    source,
    params: [
      userId,
      teamId,
      canSeeAllProjects,
      projectIds.get(PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT),
    ],
  };
}

export async function getActivityPage(
  user: IPassportSession,
  teamId: string,
  limit: number,
  cursor: IActivityCursor | null
): Promise<IActivityPage> {
  const { source, params } = await buildVisibleActivity(user, teamId);
  // One row more than the page tells whether there is a next one.
  const values = [...params, limit + 1];
  let after = "";
  if (cursor) {
    values.push(cursor.createdAt, cursor.id);
    after = "AND (un.created_at, un.id) < ($6::TIMESTAMPTZ, $7::UUID)";
  }

  const result = await db.query(
    `SELECT un.id,
            un.message,
            un.message_key,
            un.message_params,
            un.notification_type_key,
            un.created_at,
            TO_CHAR(un.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
            un.read,
            EXISTS (SELECT 1
                    FROM task_comments tc
                    WHERE tc.id = un.comment_id
                      AND tc.assignee_id IS NOT NULL
                      AND tc.resolved_at IS NOT NULL) AS resolved,
            t.id AS task_id,
            t.name AS task_name,
            p.id AS project_id,
            p.name AS project_name,
            p.color_code AS project_color,
            un.comment_id
     ${source}
       ${after}
     ORDER BY un.created_at DESC, un.id DESC
     LIMIT $5`,
    values
  );

  const rows = result.rows as (IActivityItem & { cursor_at: string })[];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];

  return {
    items: page.map(({ cursor_at, ...item }) => item),
    next_cursor: rows.length > limit && last
      ? encodeActivityCursor({ createdAt: last.cursor_at, id: last.id })
      : null,
  };
}

export async function getActivityUnreadCount(user: IPassportSession, teamId: string): Promise<number> {
  const { source, params } = await buildVisibleActivity(user, teamId);
  const result = await db.query(
    `SELECT COUNT(*)::INTEGER AS count ${source} AND un.read IS NOT TRUE`,
    params
  );
  return result.rows[0]?.count ?? 0;
}
