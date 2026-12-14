import db from "../../config/db";
import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { log_error } from "../../shared/utils";
import { IWebhookActor, WebhookEventType } from "./webhook-events";
import { WebhookService } from "./webhook.service";

export interface IDomainEventInput {
  teamId: string;
  projectId?: string | null;
  eventType: WebhookEventType | string;
  actor?: IWebhookActor | null;
  data: Record<string, unknown>;
  changes?: Record<string, { from: unknown; to: unknown }> | null;
  dedupeKey?: string;
}

export interface ITaskContext {
  id: string;
  team_id: string;
  project_id: string | null;
  name: string | null;
  status_id: string | null;
  parent_task_id: string | null;
}

const DEDUPE_WINDOW_MS = 1000;
const recentDedupeKeys = new Map<string, number>();

function isDuplicateEvent(dedupeKey?: string): boolean {
  if (!dedupeKey) return false;
  const now = Date.now();
  const prev = recentDedupeKeys.get(dedupeKey);
  if (prev !== undefined && now - prev < DEDUPE_WINDOW_MS) {
    return true;
  }
  recentDedupeKeys.set(dedupeKey, now);
  if (recentDedupeKeys.size > 500) {
    for (const [key, ts] of recentDedupeKeys.entries()) {
      if (now - ts >= DEDUPE_WINDOW_MS) {
        recentDedupeKeys.delete(key);
      }
    }
  }
  return false;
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
                t.parent_task_id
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

  public static async emit(input: IDomainEventInput): Promise<string[]> {
    try {
      if (!input.teamId) return [];
      if (isDuplicateEvent(input.dedupeKey)) return [];
      return await WebhookService.enqueueEvent({
        teamId: input.teamId,
        projectId: input.projectId ?? null,
        eventType: input.eventType,
        actor: input.actor ?? null,
        data: input.data,
        changes: input.changes ?? null,
      });
    } catch (error) {
      log_error(error);
      return [];
    }
  }
}
