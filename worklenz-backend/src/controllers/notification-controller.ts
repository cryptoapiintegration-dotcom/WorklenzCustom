import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { getColor } from "../shared/utils";
import {
  decodeActivityCursor,
  emitNotificationState,
  getActivityPage,
  getActivityUnreadCount,
} from "../services/notifications/inbox-activity.service";

const ACTIVITY_DEFAULT_LIMIT = 30;
const ACTIVITY_MAX_LIMIT = 100;

// Set once the un.release_id column is found missing (Postgres 42703 =
// undefined_column) so later requests skip straight to the fallback query
// instead of re-attempting (and re-failing) the full one. Guards against the
// migration that adds this column lagging behind a deploy of this code -
// resets only on server restart, which a real migration-then-deploy triggers
// anyway.
let releaseIdColumnMissing = false;
// Same guard for user_notifications.url (Client Portal deep links), added by a later migration.
let urlColumnMissing = false;

export default class NotificationController extends WorklenzControllerBase {

  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const buildQuery = (includeReleaseId: boolean, includeUrl: boolean) => `
      SELECT un.id,
             un.message,
             un.message_key,
             un.message_params,
             un.notification_type_key,
             un.created_at,
             un.read,
             ${includeReleaseId ? "un.release_id," : ""}
             ${includeUrl ? "un.url," : ""}
             (SELECT name FROM teams WHERE id = un.team_id) AS team,
             (SELECT name FROM projects WHERE id = un.project_id) AS project,
             (SELECT color_code FROM projects WHERE id = un.project_id) AS color,
             un.project_id,
             t.id AS task_id,
             un.team_id,
             un.comment_id
      FROM user_notifications un
             LEFT JOIN tasks t ON un.task_id = t.id
      WHERE user_id = $1
        AND read = $2
        ${req.mcpAuth ? "AND un.team_id = $3" : ""}
      ORDER BY created_at DESC
      LIMIT 100;

    `;

    const params: unknown[] = [req.user?.id, req.query.filter === "Read"];
    if (req.mcpAuth) {
      params.push(req.mcpAuth.teamId);
    }

    // Retry without whichever newer column is missing (42703 = undefined_column), remembering it so
    // later requests skip straight to the working query.
    let result: { rows: any[] } | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await db.query(buildQuery(!releaseIdColumnMissing, !urlColumnMissing), params);
        break;
      } catch (error: any) {
        if (error?.code !== "42703" || attempt === 2) throw error;
        const message = String(error?.message ?? "");
        if (message.includes("release_id")) releaseIdColumnMissing = true;
        else if (message.includes("url")) urlColumnMissing = true;
        else {
          releaseIdColumnMissing = true;
          urlColumnMissing = true;
        }
      }
    }

    if (!result) throw new Error("Could not load notifications");

    for (const item of result.rows) {
      item.team_color = getColor(item.team_name);
      // A stored url (Client Portal notifications) opens its own item; every other notification
      // keeps the project link with the task / comment params.
      const hasOwnUrl = typeof item.url === "string" && item.url.length > 0;
      item.url = hasOwnUrl ? item.url : item.project_id ? `/worklenz/projects/${item.project_id}` : null;
      item.params = hasOwnUrl ? {} : { task: item.task_id, tab: "tasks-list", from: "notification" };
      if (!hasOwnUrl && item.comment_id) {
        item.params.comment = item.comment_id;
      }
      if (item.notification_type_key === "PROJECT_DOCUMENT_MENTION" && item.project_id) {
        let params = item.message_params;
        if (typeof params === "string") {
          try {
            params = JSON.parse(params);
          } catch {
            params = null;
          }
        }
        const documentId = params?.documentId;
        if (typeof documentId === "string" && documentId) {
          item.url = `/worklenz/projects/${item.project_id}?tab=docs&doc=${documentId}`;
          item.params = { tab: "docs", doc: documentId, from: "notification" };
        }
      }
    }


    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  /** Home Inbox "Activity": task notifications the user can still open, newest first. */
  @HandleExceptions()
  public static async getActivity(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.mcpAuth?.teamId ?? req.user?.team_id;
    const requested = Math.trunc(Number(req.query.limit)) || ACTIVITY_DEFAULT_LIMIT;
    const limit = Math.max(1, Math.min(ACTIVITY_MAX_LIMIT, requested));

    let cursor = null;
    if (req.query.cursor !== undefined) {
      cursor = decodeActivityCursor(String(req.query.cursor));
      if (!cursor) return res.status(400).send(new ServerResponse(false, null, "Invalid cursor"));
    }

    if (!req.user || !teamId) {
      return res.status(200).send(new ServerResponse(true, { items: [], next_cursor: null }));
    }
    const page = await getActivityPage(req.user, teamId, limit, cursor);
    return res.status(200).send(new ServerResponse(true, page));
  }

  @HandleExceptions()
  public static async getActivityUnreadCount(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.mcpAuth?.teamId ?? req.user?.team_id;
    const count = req.user && teamId ? await getActivityUnreadCount(req.user, teamId) : 0;
    return res.status(200).send(new ServerResponse(true, count));
  }

  @HandleExceptions()
  public static async getSettings(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      SELECT email_notifications_enabled, popup_notifications_enabled, show_unread_items_count, daily_digest_enabled
      FROM notification_settings
      WHERE user_id = $1
        AND team_id = $2;
    `;
    const result = await db.query(q, [req.user?.id, req.user?.team_id]);
    const [data] = result.rows;

    const settings = {
      email_notifications_enabled: !!data?.email_notifications_enabled,
      popup_notifications_enabled: !!data?.popup_notifications_enabled,
      show_unread_items_count: !!data?.show_unread_items_count,
      daily_digest_enabled: !!data?.daily_digest_enabled
    };

    return res.status(200).send(new ServerResponse(true, settings));
  }

  @HandleExceptions()
  public static async getUnreadCount(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      SELECT COALESCE(COUNT(*)::INTEGER, 0) AS notifications_count,
            (SELECT COALESCE(COUNT(*)::INTEGER, 0) FROM email_invitations WHERE LOWER(email) = LOWER((SELECT email FROM users WHERE id = $1))) AS invitations_count
      FROM user_notifications
      WHERE user_id = $1
      AND read = false
    `;

    const result = await db.query(q, [req.user?.id]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data.notifications_count + data.invitations_count));
  }

  @HandleExceptions()
  public static async updateSettings(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      UPDATE notification_settings
      SET email_notifications_enabled = $3,
          popup_notifications_enabled = $4,
          show_unread_items_count     = $5,
          daily_digest_enabled        = $6
      WHERE user_id = $1
        AND team_id = $2
      RETURNING email_notifications_enabled,
        popup_notifications_enabled,
        show_unread_items_count,
        daily_digest_enabled;
    `;

    const result = await db.query(q, [
      req.user?.id,
      req.user?.team_id,
      !!req.body.email_notifications_enabled,
      !!req.body.popup_notifications_enabled,
      !!req.body.show_unread_items_count,
      !!req.body.daily_digest_enabled
    ]);
    const [data] = result.rows;

    const settings = {
      email_notifications_enabled: !!data?.email_notifications_enabled,
      popup_notifications_enabled: !!data?.popup_notifications_enabled,
      show_unread_items_count: !!data?.show_unread_items_count,
      daily_digest_enabled: !!data?.daily_digest_enabled
    };

    return res.status(200).send(new ServerResponse(true, settings));
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return this.setRead(req, res, true);
  }

  @HandleExceptions()
  public static async unread(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return this.setRead(req, res, false);
  }

  private static async setRead(req: IWorkLenzRequest, res: IWorkLenzResponse, read: boolean): Promise<IWorkLenzResponse> {
    const q = `
      UPDATE user_notifications
      SET read = $3
      WHERE id = $1
        AND user_id = $2;
    `;
    const result = await db.query(q, [req.params.id, req.user?.id, read]);
    if (result.rowCount) {
      emitNotificationState(req.user?.id as string, { changes: [{ id: req.params.id, read }] });
    }
    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async delete(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
        DELETE
        FROM user_notifications
        WHERE id = $1
          AND user_id = $2
    `;
    const result = await db.query(q, [req.params.id, req.user?.id]);
    if (result.rowCount) {
      emitNotificationState(req.user?.id as string, { changes: [{ id: req.params.id, deleted: true }] });
    }
    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async readAll(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
        UPDATE user_notifications
        SET read = TRUE
        WHERE user_id = $1
          AND read IS FALSE;
    `;
    const result = await db.query(q, [req.user?.id]);
    if (result.rowCount) {
      emitNotificationState(req.user?.id as string, { all_read: true });
    }
    return res.status(200).send(new ServerResponse(true, result.rows));
  }
}
