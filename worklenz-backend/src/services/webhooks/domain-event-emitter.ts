import db from "../../config/db";
import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { log_error } from "../../shared/utils";
import { WEBHOOK_EVENTS, IWebhookActor, WebhookEventType } from "./webhook-events";
import { WebhookService } from "./webhook.service";

/** Events about the task itself (as opposed to comments, attachments, checklists or dependencies). */
const TASK_ENTITY_EVENTS: ReadonlySet<string> = new Set([
  WEBHOOK_EVENTS.TASK_CREATED,
  WEBHOOK_EVENTS.TASK_UPDATED,
  WEBHOOK_EVENTS.TASK_DELETED,
  WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
  WEBHOOK_EVENTS.TASK_ASSIGNED,
]);

export interface IDomainEventInput {
  teamId: string;
  projectId?: string | null;
  eventType: WebhookEventType | string;
  actor?: IWebhookActor | null;
  data: Record<string, unknown>;
  changes?: Record<string, { old: unknown; new: unknown }> | null;
  /** Deliver only to subscriptions scoped to `projectId`, skipping workspace-wide ones. */
  projectScopedOnly?: boolean;
}

/** A task row whose `archived` value has just changed. */
export interface IArchivedTaskRow {
  id: string;
  project_id: string;
  parent_task_id: string | null;
}

export interface ITaskContext {
  id: string;
  team_id: string;
  project_id: string | null;
  name: string | null;
  status_id: string | null;
  parent_task_id: string | null;
  priority_id: string | null;
}

/**
 * Единая точка публикации доменных событий в outbox-очередь исходящих вебхуков.
 * Ошибки логируются и не прерывают основную мутацию.
 */
export class DomainEventEmitter {
  public static buildActorFromRequest(req?: IWorkLenzRequest | null): IWebhookActor | null {
    const user = req?.user;
    if (!user) return null;
    return {
      user_id: user.id ?? null,
      team_member_id: user.team_member_id ?? null,
      name: user.name ?? null,
    };
  }

  public static async resolveActorFromUserId(
    userId: string | null | undefined,
    teamId?: string | null,
  ): Promise<IWebhookActor | null> {
    if (!userId) return null;
    try {
      const result = await db.query(
        `SELECT u.id AS user_id,
                u.name,
                tm.id AS team_member_id
         FROM users u
         LEFT JOIN team_members tm
           ON tm.user_id = u.id
          AND ($2::UUID IS NULL OR tm.team_id = $2::UUID)
          AND tm.active IS TRUE
         WHERE u.id = $1::UUID
         LIMIT 1`,
        [userId, teamId ?? null],
      );
      const row = result.rows[0];
      if (!row) {
        return { user_id: userId, team_member_id: null, name: null };
      }
      return {
        user_id: row.user_id ?? userId,
        team_member_id: row.team_member_id ?? null,
        name: row.name ?? null,
      };
    } catch (error) {
      log_error(error);
      return { user_id: userId, team_member_id: null, name: null };
    }
  }

  public static async resolveTaskContext(taskId: string): Promise<ITaskContext | null> {
    try {
      const result = await db.query(
        `SELECT t.id,
                t.project_id,
                p.team_id,
                t.name,
                t.status_id,
                t.parent_task_id,
                t.priority_id
         FROM tasks t
         INNER JOIN projects p ON p.id = t.project_id
         WHERE t.id = $1::UUID
         LIMIT 1`,
        [taskId],
      );
      return result.rows[0] ?? null;
    } catch (error) {
      log_error(error);
      return null;
    }
  }

  public static async resolveTeamIdByProject(projectId: string): Promise<string | null> {
    try {
      const result = await db.query(
        `SELECT team_id FROM projects WHERE id = $1::UUID LIMIT 1`,
        [projectId],
      );
      return result.rows[0]?.team_id ?? null;
    } catch (error) {
      log_error(error);
      return null;
    }
  }

  public static async resolveStatusMetadata(statusId: string): Promise<{
    status_name: string | null;
    is_todo: boolean;
    is_doing: boolean;
    is_done: boolean;
    is_cancelled: boolean;
    is_closed: boolean;
  } | null> {
    if (!statusId) return null;
    try {
      const result = await db.query(
        `SELECT ts.name AS status_name,
                stsc.is_todo,
                stsc.is_doing,
                stsc.is_done,
                stsc.is_cancelled,
                COALESCE(ts.is_closed, FALSE) AS is_closed
         FROM task_statuses ts
         INNER JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id
         WHERE ts.id = $1::UUID
         LIMIT 1`,
        [statusId],
      );
      const row = result?.rows?.[0];
      if (!row) return null;
      return {
        status_name: row.status_name ?? null,
        is_todo: Boolean(row.is_todo),
        is_doing: Boolean(row.is_doing),
        is_done: Boolean(row.is_done),
        is_cancelled: Boolean(row.is_cancelled),
        is_closed: Boolean(row.is_closed),
      };
    } catch (error) {
      log_error(error);
      return null;
    }
  }

  /**
   * Adds the task fields consumers rely on to be present on every event.
   *
   * `parent_task_id`: subtasks are tasks, their events reuse the `task.*` types and are told apart
   * by it. Emitters that already know the parent set it explicitly; for the rest it is looked up.
   *
   * `priority_id`: always the current value on `task.created` and `task.updated`, null meaning
   * "No priority".
   */
  private static async withTaskFields(
    eventType: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const needsParent = TASK_ENTITY_EVENTS.has(eventType) && !("parent_task_id" in data);
    const needsPriority =
      eventType === WEBHOOK_EVENTS.TASK_CREATED || eventType === WEBHOOK_EVENTS.TASK_UPDATED;
    if (!needsParent && !needsPriority) return data;

    const nested = data.task as { id?: unknown; priority_id?: unknown } | null | undefined;
    const taskId = typeof data.task_id === "string"
      ? data.task_id
      : typeof nested?.id === "string" ? nested.id : null;
    if (!taskId) return data;

    const ctx = await DomainEventEmitter.resolveTaskContext(taskId);
    const enriched = { ...data };
    if (needsParent) enriched.parent_task_id = ctx?.parent_task_id ?? null;
    // If the lookup fails, keep what the emitter knows rather than reporting "No priority".
    if (needsPriority) {
      const priorityId = ctx ? ctx.priority_id : data.priority_id ?? nested?.priority_id;
      if (priorityId !== undefined) enriched.priority_id = priorityId;
    }
    return enriched;
  }

  public static async emit(input: IDomainEventInput): Promise<string[]> {
    try {
      if (!input.teamId) return [];
      let data = input.data;
      if (
        input.eventType === WEBHOOK_EVENTS.TASK_STATUS_CHANGED &&
        typeof input.data?.status_id === "string" &&
        input.data.status_id &&
        input.data.status_category === undefined
      ) {
        const meta = await DomainEventEmitter.resolveStatusMetadata(input.data.status_id);
        if (meta) {
          data = {
            ...input.data,
            status_name: input.data.status_name ?? meta.status_name,
            is_todo: input.data.is_todo ?? meta.is_todo,
            is_doing: input.data.is_doing ?? meta.is_doing,
            is_done: input.data.is_done ?? meta.is_done,
            is_cancelled: input.data.is_cancelled ?? meta.is_cancelled,
            is_closed: input.data.is_closed ?? meta.is_closed,
            status_category: {
              is_todo: meta.is_todo,
              is_doing: meta.is_doing,
              is_done: meta.is_done,
              is_cancelled: meta.is_cancelled,
              is_closed: meta.is_closed,
            },
          };
        }
      }
      data = await DomainEventEmitter.withTaskFields(input.eventType, data);
      return await WebhookService.enqueueEvent({
        teamId: input.teamId,
        projectId: input.projectId ?? null,
        eventType: input.eventType,
        actor: input.actor ?? null,
        data,
        changes: input.changes ?? null,
        projectScopedOnly: input.projectScopedOnly,
      });
    } catch (error) {
      log_error(error);
      return [];
    }
  }

  /** Emit one `task.updated` per task that was archived or unarchived. */
  public static async emitTaskArchiveChanges(input: {
    teamId: string;
    actor: IWebhookActor | null;
    tasks: IArchivedTaskRow[];
    archived: boolean;
  }): Promise<void> {
    for (const task of input.tasks) {
      await DomainEventEmitter.emit({
        teamId: input.teamId,
        projectId: task.project_id,
        eventType: WEBHOOK_EVENTS.TASK_UPDATED,
        actor: input.actor,
        data: {
          task_id: task.id,
          project_id: task.project_id,
          archived: input.archived,
          parent_task_id: task.parent_task_id,
        },
        changes: { archived: { old: !input.archived, new: input.archived } },
      });
    }
  }
}
