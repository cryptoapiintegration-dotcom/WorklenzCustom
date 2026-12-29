/**
 * Реестр типов исходящих вебхук-событий и интерфейсы стандартного payload.
 */
export const WEBHOOK_EVENTS = {
  TASK_CREATED: "task.created",
  TASK_UPDATED: "task.updated",
  TASK_DELETED: "task.deleted",
  TASK_STATUS_CHANGED: "task.status_changed",
  TASK_ASSIGNED: "task.assigned",
  TASK_DEPENDENCY_CREATED: "task.dependency_created",
  TASK_DEPENDENCY_DELETED: "task.dependency_deleted",
  TASK_COMMENT_CREATED: "task.comment_created",
  TASK_COMMENT_UPDATED: "task.comment_updated",
  TASK_COMMENT_DELETED: "task.comment_deleted",
  TASK_COMMENT_ASSIGNED: "task.comment_assigned",
  TASK_COMMENT_RESOLVED: "task.comment_resolved",
  TASK_COMMENT_REOPENED: "task.comment_reopened",
  TASK_ATTACHMENT_CREATED: "task.attachment_created",
  TASK_ATTACHMENT_DELETED: "task.attachment_deleted",
  TASK_CHECKLIST_CREATED: "task.checklist_created",
  TASK_CHECKLIST_UPDATED: "task.checklist_updated",
  TASK_CHECKLIST_DELETED: "task.checklist_deleted",
  TASK_CHECKLIST_ITEM_CREATED: "task.checklist_item_created",
  TASK_CHECKLIST_ITEM_UPDATED: "task.checklist_item_updated",
  TASK_CHECKLIST_ITEM_DELETED: "task.checklist_item_deleted",
  PROJECT_CREATED: "project.created",
  PROJECT_UPDATED: "project.updated",
  PROJECT_DELETED: "project.deleted",
  PROJECT_MEMBER_ADDED: "project.member_added",
  PROJECT_MEMBER_REMOVED: "project.member_removed",
  TEAM_MEMBER_ADDED: "team.member_added",
  TEAM_MEMBER_REMOVED: "team.member_removed",
  WEBHOOK_PING: "webhook.ping",
} as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[keyof typeof WEBHOOK_EVENTS];

export interface IWebhookEventDescriptor {
  event: WebhookEventType;
  category: "task" | "project" | "team" | "system";
  description: string;
}

export const WEBHOOK_EVENT_LIST: readonly IWebhookEventDescriptor[] = [
  { event: WEBHOOK_EVENTS.TASK_CREATED, category: "task", description: "Task created" },
  { event: WEBHOOK_EVENTS.TASK_UPDATED, category: "task", description: "Task updated" },
  { event: WEBHOOK_EVENTS.TASK_DELETED, category: "task", description: "Task deleted" },
  { event: WEBHOOK_EVENTS.TASK_STATUS_CHANGED, category: "task", description: "Task status changed" },
  { event: WEBHOOK_EVENTS.TASK_ASSIGNED, category: "task", description: "Task assignee changed" },
  { event: WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED, category: "task", description: "Task dependency created" },
  { event: WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED, category: "task", description: "Task dependency deleted" },
  { event: WEBHOOK_EVENTS.TASK_COMMENT_CREATED, category: "task", description: "Task comment created" },
  { event: WEBHOOK_EVENTS.TASK_COMMENT_UPDATED, category: "task", description: "Task comment updated" },
  { event: WEBHOOK_EVENTS.TASK_COMMENT_DELETED, category: "task", description: "Task comment deleted" },
  { event: WEBHOOK_EVENTS.TASK_COMMENT_ASSIGNED, category: "task", description: "Task comment assigned or unassigned" },
  { event: WEBHOOK_EVENTS.TASK_COMMENT_RESOLVED, category: "task", description: "Task comment thread resolved" },
  { event: WEBHOOK_EVENTS.TASK_COMMENT_REOPENED, category: "task", description: "Task comment thread reopened" },
  { event: WEBHOOK_EVENTS.TASK_ATTACHMENT_CREATED, category: "task", description: "Task attachment added" },
  { event: WEBHOOK_EVENTS.TASK_ATTACHMENT_DELETED, category: "task", description: "Task attachment deleted" },
  { event: WEBHOOK_EVENTS.TASK_CHECKLIST_CREATED, category: "task", description: "Task checklist created" },
  { event: WEBHOOK_EVENTS.TASK_CHECKLIST_UPDATED, category: "task", description: "Task checklist updated" },
  { event: WEBHOOK_EVENTS.TASK_CHECKLIST_DELETED, category: "task", description: "Task checklist deleted" },
  { event: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_CREATED, category: "task", description: "Task checklist item created" },
  { event: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_UPDATED, category: "task", description: "Task checklist item updated" },
  { event: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_DELETED, category: "task", description: "Task checklist item deleted" },
  { event: WEBHOOK_EVENTS.PROJECT_CREATED, category: "project", description: "Project created" },
  { event: WEBHOOK_EVENTS.PROJECT_UPDATED, category: "project", description: "Project updated" },
  { event: WEBHOOK_EVENTS.PROJECT_DELETED, category: "project", description: "Project deleted" },
  { event: WEBHOOK_EVENTS.PROJECT_MEMBER_ADDED, category: "project", description: "Project member added" },
  { event: WEBHOOK_EVENTS.PROJECT_MEMBER_REMOVED, category: "project", description: "Project member removed" },
  { event: WEBHOOK_EVENTS.TEAM_MEMBER_ADDED, category: "team", description: "Team member added" },
  { event: WEBHOOK_EVENTS.TEAM_MEMBER_REMOVED, category: "team", description: "Team member removed" },
  { event: WEBHOOK_EVENTS.WEBHOOK_PING, category: "system", description: "Webhook test ping" },
];

const VALID_WEBHOOK_EVENTS = new Set<string>(Object.values(WEBHOOK_EVENTS));

export function isValidWebhookEvent(event: string): event is WebhookEventType {
  return VALID_WEBHOOK_EVENTS.has(event);
}

export interface IWebhookActor {
  user_id: string | null;
  team_member_id: string | null;
  name: string | null;
}

export interface IWebhookPayload {
  event_id: string;
  event_type: string;
  timestamp: string;
  team_id: string;
  project_id: string | null;
  actor: IWebhookActor | null;
  data: Record<string, unknown>;
  changes?: Record<string, { old: unknown; new: unknown }> | null;
}

export interface IEnqueueWebhookEventInput {
  teamId: string;
  projectId?: string | null;
  eventType: WebhookEventType | string;
  actor?: IWebhookActor | null;
  data: Record<string, unknown>;
  changes?: Record<string, { old: unknown; new: unknown }> | null;
  /** Deliver only to subscriptions scoped to `projectId`, skipping workspace-wide ones. */
  projectScopedOnly?: boolean;
}
