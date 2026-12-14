import db from "../config/db";
import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { userHasProjectAccessInTeam } from "../middlewares/verify-project-access";
import { ServerResponse } from "../models/server-response";
import { ActivityLoggingService } from "../services/activity-logging.service";
import { IActivityLogAttributeTypes, IActivityLogChangeType } from "../services/activity-logs/interfaces";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";
import { LOG_I18N_KEYS } from "../shared/constants";
import { isValidUuid } from "../shared/validation-helpers";
import WorklenzControllerBase from "./worklenz-controller-base";

interface IChecklistItemRow {
  id: string;
  checklist_id: string;
  task_id: string;
  parent_item_id: string | null;
  title: string;
  resolved: boolean;
  assignee_id: string | null;
  assignee_name?: string | null;
  assignee_avatar_url?: string | null;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  sub_items?: IChecklistItemRow[];
}

interface IChecklistRow {
  id: string;
  task_id: string;
  name: string;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items?: IChecklistItemRow[];
  items_count?: number;
  resolved_count?: number;
}

export default class TaskChecklistsController extends WorklenzControllerBase {
  private static async isProjectMember(
    userId: string,
    projectId: string | null,
    teamId: string
  ): Promise<boolean> {
    if (!projectId) return false;

    const memberRes = await db.query(
      `SELECT r.owner, r.admin_role
       FROM team_members tm
       INNER JOIN roles r ON r.id = tm.role_id
       WHERE tm.user_id = $1 AND tm.team_id = $2 AND tm.active = TRUE
       LIMIT 1`,
      [userId, teamId]
    );

    if (!memberRes.rowCount) {
      return false;
    }

    const row = memberRes.rows[0];
    return userHasProjectAccessInTeam(
      projectId,
      userId,
      teamId,
      !!row.owner,
      !!row.admin_role
    );
  }

  private static async touchTaskUpdatedAt(taskId: string): Promise<void> {
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1`, [taskId]);
  }

  private static async getTaskChecklistItemWithAssignee(itemId: string): Promise<IChecklistItemRow | null> {
    const res = await db.query(
      `SELECT i.id,
              i.checklist_id,
              i.task_id,
              i.parent_item_id,
              i.title,
              i.resolved,
              i.assignee_id,
              u.name AS assignee_name,
              u.avatar_url AS assignee_avatar_url,
              i.sort_order,
              i.created_by,
              i.created_at,
              i.updated_at
       FROM task_checklist_items i
       LEFT JOIN users u ON u.id = i.assignee_id
       WHERE i.id = $1
       LIMIT 1`,
      [itemId]
    );
    return res.rows[0] ?? null;
  }

  @HandleExceptions()
  public static async getByTaskId(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { taskId } = req.params;
    if (!isValidUuid(taskId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid task ID"));
    }

    const [checklistsRes, itemsRes] = await Promise.all([
      db.query(
        `SELECT id, task_id, name, sort_order, created_by, created_at, updated_at
         FROM task_checklists
         WHERE task_id = $1
         ORDER BY sort_order ASC, created_at ASC`,
        [taskId]
      ),
      db.query(
        `SELECT i.id,
                i.checklist_id,
                i.task_id,
                i.parent_item_id,
                i.title,
                i.resolved,
                i.assignee_id,
                u.name AS assignee_name,
                u.avatar_url AS assignee_avatar_url,
                i.sort_order,
                i.created_by,
                i.created_at,
                i.updated_at
         FROM task_checklist_items i
         LEFT JOIN users u ON u.id = i.assignee_id
         WHERE i.task_id = $1
         ORDER BY i.sort_order ASC, i.created_at ASC`,
        [taskId]
      ),
    ]);

    const itemsByChecklist = new Map<string, IChecklistItemRow[]>();
    const topLevelById = new Map<string, IChecklistItemRow>();
    const countsByChecklist = new Map<string, { total: number; resolved: number }>();

    for (const rawItem of itemsRes.rows as IChecklistItemRow[]) {
      const counts = countsByChecklist.get(rawItem.checklist_id) ?? { total: 0, resolved: 0 };
      counts.total += 1;
      if (rawItem.resolved) counts.resolved += 1;
      countsByChecklist.set(rawItem.checklist_id, counts);

      if (!rawItem.parent_item_id) {
        const item: IChecklistItemRow = { ...rawItem, sub_items: [] };
        topLevelById.set(item.id, item);
        const list = itemsByChecklist.get(item.checklist_id) ?? [];
        list.push(item);
        itemsByChecklist.set(item.checklist_id, list);
      }
    }

    for (const rawItem of itemsRes.rows as IChecklistItemRow[]) {
      if (rawItem.parent_item_id) {
        const parent = topLevelById.get(rawItem.parent_item_id);
        if (parent) {
          parent.sub_items = parent.sub_items ?? [];
          parent.sub_items.push(rawItem);
        }
      }
    }

    const checklists: IChecklistRow[] = (checklistsRes.rows as IChecklistRow[]).map((cl) => {
      const counts = countsByChecklist.get(cl.id) ?? { total: 0, resolved: 0 };
      return {
        ...cl,
        items: itemsByChecklist.get(cl.id) ?? [],
        items_count: counts.total,
        resolved_count: counts.resolved,
      };
    });

    return res.status(200).send(new ServerResponse(true, checklists));
  }

  @HandleExceptions()
  public static async createChecklist(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { task_id, name, sort_order } = req.body ?? {};
    const userId = req.user?.id as string;

    if (!isValidUuid(task_id)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid task ID"));
    }

    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName) {
      return res.status(400).send(new ServerResponse(false, null, "Checklist name is required"));
    }

    if (sort_order !== undefined && (!Number.isInteger(sort_order) || sort_order < 0)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid sort_order"));
    }

    const nextSortOrder =
      sort_order !== undefined
        ? sort_order
        : Number(
            (
              await db.query(
                `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM task_checklists WHERE task_id = $1`,
                [task_id]
              )
            ).rows[0]?.next_order ?? 0
          );

    const insertRes = await db.query(
      `INSERT INTO task_checklists (task_id, name, sort_order, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, task_id, name, sort_order, created_by, created_at, updated_at`,
      [task_id, trimmedName, nextSortOrder, userId]
    );
    const checklist: IChecklistRow = {
      ...insertRes.rows[0],
      items: [],
      items_count: 0,
      resolved_count: 0,
    };

    await TaskChecklistsController.touchTaskUpdatedAt(task_id);

    const taskContext = await DomainEventEmitter.resolveTaskContext(task_id);
    if (taskContext) {
      await ActivityLoggingService.logTaskActivity({
        taskId: task_id,
        teamId: taskContext.team_id,
        projectId: taskContext.project_id ?? undefined,
        userId,
        attributeType: IActivityLogAttributeTypes.CHECKLIST,
        logType: IActivityLogChangeType.CREATE,
        i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_CREATED,
        i18nParams: { checklistName: checklist.name },
        newValue: checklist.name,
      });

      await DomainEventEmitter.emit({
        teamId: taskContext.team_id,
        projectId: taskContext.project_id,
        eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_CREATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id,
          checklist_id: checklist.id,
          name: checklist.name,
          sort_order: checklist.sort_order,
        },
      });
    }

    return res.status(201).send(new ServerResponse(true, checklist));
  }

  @HandleExceptions()
  public static async updateChecklist(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { id } = req.params;
    const { name, sort_order } = req.body ?? {};
    const userId = req.user?.id as string;

    if (!isValidUuid(id)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid checklist ID"));
    }

    const existingRes = await db.query(
      `SELECT id, task_id, name, sort_order FROM task_checklists WHERE id = $1 LIMIT 1`,
      [id]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).send(new ServerResponse(false, null, "Checklist not found"));
    }

    if (name === undefined && sort_order === undefined) {
      return res.status(400).send(new ServerResponse(false, null, "No fields to update"));
    }

    let nextName = existing.name;
    if (name !== undefined) {
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (!trimmed) {
        return res.status(400).send(new ServerResponse(false, null, "Checklist name cannot be empty"));
      }
      nextName = trimmed;
    }

    let nextSortOrder = existing.sort_order;
    if (sort_order !== undefined) {
      if (!Number.isInteger(sort_order) || sort_order < 0) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid sort_order"));
      }
      nextSortOrder = sort_order;
    }

    const updateRes = await db.query(
      `UPDATE task_checklists
       SET name = $2,
           sort_order = $3,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, task_id, name, sort_order, created_by, created_at, updated_at`,
      [id, nextName, nextSortOrder]
    );
    const updated = updateRes.rows[0];

    await TaskChecklistsController.touchTaskUpdatedAt(existing.task_id);

    const changes: Record<string, { old: unknown; new: unknown }> = {};
    if (existing.name !== updated.name) {
      changes.name = { old: existing.name, new: updated.name };
    }
    if (existing.sort_order !== updated.sort_order) {
      changes.sort_order = { old: existing.sort_order, new: updated.sort_order };
    }

    const taskContext = await DomainEventEmitter.resolveTaskContext(existing.task_id);
    if (taskContext) {
      await ActivityLoggingService.logTaskActivity({
        taskId: existing.task_id,
        teamId: taskContext.team_id,
        projectId: taskContext.project_id ?? undefined,
        userId,
        attributeType: IActivityLogAttributeTypes.CHECKLIST,
        logType: IActivityLogChangeType.UPDATE,
        i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_UPDATED,
        i18nParams: { checklistName: updated.name },
        oldValue: existing.name,
        newValue: updated.name,
      });

      await DomainEventEmitter.emit({
        teamId: taskContext.team_id,
        projectId: taskContext.project_id,
        eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_UPDATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id: existing.task_id,
          checklist_id: updated.id,
          name: updated.name,
          sort_order: updated.sort_order,
        },
        changes: Object.keys(changes).length ? changes : null,
      });
    }

    return res.status(200).send(new ServerResponse(true, updated));
  }

  @HandleExceptions()
  public static async deleteChecklist(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { id } = req.params;
    const userId = req.user?.id as string;

    if (!isValidUuid(id)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid checklist ID"));
    }

    const delRes = await db.query(
      `DELETE FROM task_checklists WHERE id = $1 RETURNING id, task_id, name, sort_order`,
      [id]
    );
    const deleted = delRes.rows[0];
    if (!deleted) {
      return res.status(404).send(new ServerResponse(false, null, "Checklist not found"));
    }

    await TaskChecklistsController.touchTaskUpdatedAt(deleted.task_id);

    const taskContext = await DomainEventEmitter.resolveTaskContext(deleted.task_id);
    if (taskContext) {
      await ActivityLoggingService.logTaskActivity({
        taskId: deleted.task_id,
        teamId: taskContext.team_id,
        projectId: taskContext.project_id ?? undefined,
        userId,
        attributeType: IActivityLogAttributeTypes.CHECKLIST,
        logType: IActivityLogChangeType.DELETE,
        i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_DELETED,
        i18nParams: { checklistName: deleted.name },
        oldValue: deleted.name,
      });

      await DomainEventEmitter.emit({
        teamId: taskContext.team_id,
        projectId: taskContext.project_id,
        eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_DELETED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id: deleted.task_id,
          checklist_id: deleted.id,
          name: deleted.name,
        },
      });
    }

    return res.status(200).send(new ServerResponse(true, deleted));
  }

  @HandleExceptions()
  public static async reorderChecklists(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { task_id, checklist_ids } = req.body ?? {};
    const userId = req.user?.id as string;

    if (!isValidUuid(task_id)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid task ID"));
    }
    if (!Array.isArray(checklist_ids) || !checklist_ids.length || checklist_ids.some((id) => !isValidUuid(id))) {
      return res.status(400).send(new ServerResponse(false, null, "checklist_ids must be a non-empty array of UUIDs"));
    }

    const uniqueIds = Array.from(new Set(checklist_ids));
    if (uniqueIds.length !== checklist_ids.length) {
      return res.status(400).send(new ServerResponse(false, null, "checklist_ids must not contain duplicates"));
    }

    const existingRes = await db.query(
      `SELECT id FROM task_checklists WHERE task_id = $1 AND id = ANY($2::UUID[])`,
      [task_id, checklist_ids]
    );
    if (existingRes.rowCount !== checklist_ids.length) {
      return res.status(400).send(new ServerResponse(false, null, "All checklists must belong to the specified task"));
    }

    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      for (let i = 0; i < checklist_ids.length; i += 1) {
        await client.query(
          `UPDATE task_checklists SET sort_order = $1, updated_at = NOW() WHERE id = $2 AND task_id = $3`,
          [i, checklist_ids[i], task_id]
        );
      }
      await client.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1`, [task_id]);
      await client.query("COMMIT");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      client.release();
    }

    const taskContext = await DomainEventEmitter.resolveTaskContext(task_id);
    if (taskContext) {
      await ActivityLoggingService.logTaskActivity({
        taskId: task_id,
        teamId: taskContext.team_id,
        projectId: taskContext.project_id ?? undefined,
        userId,
        attributeType: IActivityLogAttributeTypes.CHECKLIST,
        logType: IActivityLogChangeType.UPDATE,
        i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_UPDATED,
        i18nParams: { reordered: true },
      });

      await DomainEventEmitter.emit({
        teamId: taskContext.team_id,
        projectId: taskContext.project_id,
        eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_UPDATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id,
          checklist_ids,
          reordered: true,
        },
      });
    }

    return res.status(200).send(new ServerResponse(true, { task_id, checklist_ids }));
  }

  @HandleExceptions()
  public static async createItem(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { checklistId } = req.params;
    const { title, parent_item_id, assignee_id, sort_order, resolved } = req.body ?? {};
    const userId = req.user?.id as string;

    if (!isValidUuid(checklistId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid checklist ID"));
    }

    const trimmedTitle = typeof title === "string" ? title.trim() : "";
    if (!trimmedTitle) {
      return res.status(400).send(new ServerResponse(false, null, "Checklist item title is required"));
    }

    if (resolved !== undefined && typeof resolved !== "boolean") {
      return res.status(400).send(new ServerResponse(false, null, "resolved must be a boolean"));
    }

    if (sort_order !== undefined && (!Number.isInteger(sort_order) || sort_order < 0)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid sort_order"));
    }

    const checklistRes = await db.query(
      `SELECT id, task_id FROM task_checklists WHERE id = $1 LIMIT 1`,
      [checklistId]
    );
    const checklist = checklistRes.rows[0];
    if (!checklist) {
      return res.status(404).send(new ServerResponse(false, null, "Checklist not found"));
    }

    const taskId = checklist.task_id as string;
    const taskContext = await DomainEventEmitter.resolveTaskContext(taskId);
    if (!taskContext) {
      return res.status(404).send(new ServerResponse(false, null, "Task not found"));
    }

    let normalizedParentId: string | null = null;
    if (parent_item_id !== undefined && parent_item_id !== null) {
      if (!isValidUuid(parent_item_id)) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid parent_item_id"));
      }
      const parentRes = await db.query(
        `SELECT id, checklist_id, parent_item_id FROM task_checklist_items WHERE id = $1 LIMIT 1`,
        [parent_item_id]
      );
      const parentItem = parentRes.rows[0];
      if (!parentItem || parentItem.checklist_id !== checklistId) {
        return res.status(400).send(new ServerResponse(false, null, "Parent item does not belong to this checklist"));
      }
      if (parentItem.parent_item_id !== null) {
        return res.status(400).send(new ServerResponse(false, null, "Checklist items support only 1 level of nesting"));
      }
      normalizedParentId = parent_item_id;
    }

    let normalizedAssigneeId: string | null = null;
    if (assignee_id !== undefined && assignee_id !== null) {
      if (!isValidUuid(assignee_id)) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid assignee_id"));
      }
      const isMember = await TaskChecklistsController.isProjectMember(
        assignee_id,
        taskContext.project_id,
        taskContext.team_id
      );
      if (!isMember) {
        return res.status(400).send(new ServerResponse(false, null, "Assignee must be a member of the project"));
      }
      normalizedAssigneeId = assignee_id;
    }

    const nextSortOrder =
      sort_order !== undefined
        ? sort_order
        : Number(
            (
              await db.query(
                `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
                 FROM task_checklist_items
                 WHERE checklist_id = $1 AND parent_item_id IS NOT DISTINCT FROM $2`,
                [checklistId, normalizedParentId]
              )
            ).rows[0]?.next_order ?? 0
          );

    const insertRes = await db.query(
      `INSERT INTO task_checklist_items
         (checklist_id, task_id, parent_item_id, title, resolved, assignee_id, sort_order, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        checklistId,
        taskId,
        normalizedParentId,
        trimmedTitle,
        resolved ?? false,
        normalizedAssigneeId,
        nextSortOrder,
        userId,
      ]
    );

    const createdItem = await TaskChecklistsController.getTaskChecklistItemWithAssignee(
      insertRes.rows[0].id
    );

    await TaskChecklistsController.touchTaskUpdatedAt(taskId);

    await ActivityLoggingService.logTaskActivity({
      taskId,
      teamId: taskContext.team_id,
      projectId: taskContext.project_id ?? undefined,
      userId,
      attributeType: IActivityLogAttributeTypes.CHECKLIST_ITEM,
      logType: IActivityLogChangeType.CREATE,
      i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_ITEM_CREATED,
      i18nParams: { itemTitle: trimmedTitle },
      newValue: trimmedTitle,
    });

    await DomainEventEmitter.emit({
      teamId: taskContext.team_id,
      projectId: taskContext.project_id,
      eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_CREATED,
      actor: DomainEventEmitter.buildActorFromRequest(req),
      data: {
        task_id: taskId,
        checklist_id: checklistId,
        item_id: createdItem?.id ?? insertRes.rows[0].id,
        parent_item_id: normalizedParentId,
        title: trimmedTitle,
        resolved: resolved ?? false,
        assignee_id: normalizedAssigneeId,
        sort_order: nextSortOrder,
      },
    });

    return res.status(201).send(new ServerResponse(true, createdItem));
  }

  @HandleExceptions()
  public static async updateItem(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { itemId } = req.params;
    const { title, resolved, assignee_id, sort_order, parent_item_id } = req.body ?? {};
    const userId = req.user?.id as string;

    if (!isValidUuid(itemId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid checklist item ID"));
    }

    const existingRes = await db.query(
      `SELECT id, checklist_id, task_id, parent_item_id, title, resolved, assignee_id, sort_order
       FROM task_checklist_items
       WHERE id = $1
       LIMIT 1`,
      [itemId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).send(new ServerResponse(false, null, "Checklist item not found"));
    }

    if (
      title === undefined &&
      resolved === undefined &&
      assignee_id === undefined &&
      sort_order === undefined &&
      parent_item_id === undefined
    ) {
      return res.status(400).send(new ServerResponse(false, null, "No fields to update"));
    }

    const taskContext = await DomainEventEmitter.resolveTaskContext(existing.task_id);
    if (!taskContext) {
      return res.status(404).send(new ServerResponse(false, null, "Task not found"));
    }

    let nextTitle = existing.title;
    if (title !== undefined) {
      const trimmed = typeof title === "string" ? title.trim() : "";
      if (!trimmed) {
        return res.status(400).send(new ServerResponse(false, null, "Checklist item title cannot be empty"));
      }
      nextTitle = trimmed;
    }

    let nextResolved = existing.resolved;
    if (resolved !== undefined) {
      if (typeof resolved !== "boolean") {
        return res.status(400).send(new ServerResponse(false, null, "resolved must be a boolean"));
      }
      nextResolved = resolved;
    }

    let nextSortOrder = existing.sort_order;
    if (sort_order !== undefined) {
      if (!Number.isInteger(sort_order) || sort_order < 0) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid sort_order"));
      }
      nextSortOrder = sort_order;
    }

    let nextAssigneeId: string | null = existing.assignee_id;
    if (assignee_id !== undefined) {
      if (assignee_id === null) {
        nextAssigneeId = null;
      } else {
        if (!isValidUuid(assignee_id)) {
          return res.status(400).send(new ServerResponse(false, null, "Invalid assignee_id"));
        }
        const isMember = await TaskChecklistsController.isProjectMember(
          assignee_id,
          taskContext.project_id,
          taskContext.team_id
        );
        if (!isMember) {
          return res.status(400).send(new ServerResponse(false, null, "Assignee must be a member of the project"));
        }
        nextAssigneeId = assignee_id;
      }
    }

    let nextParentItemId: string | null = existing.parent_item_id;
    if (parent_item_id !== undefined) {
      if (parent_item_id === null) {
        nextParentItemId = null;
      } else {
        if (!isValidUuid(parent_item_id)) {
          return res.status(400).send(new ServerResponse(false, null, "Invalid parent_item_id"));
        }
        if (parent_item_id === itemId) {
          return res.status(400).send(new ServerResponse(false, null, "Checklist item cannot be its own parent"));
        }
        const parentRes = await db.query(
          `SELECT id, checklist_id, parent_item_id FROM task_checklist_items WHERE id = $1 LIMIT 1`,
          [parent_item_id]
        );
        const parentItem = parentRes.rows[0];
        if (!parentItem || parentItem.checklist_id !== existing.checklist_id) {
          return res.status(400).send(new ServerResponse(false, null, "Parent item does not belong to this checklist"));
        }
        if (parentItem.parent_item_id !== null) {
          return res.status(400).send(new ServerResponse(false, null, "Checklist items support only 1 level of nesting"));
        }
        const childrenRes = await db.query(
          `SELECT 1 FROM task_checklist_items WHERE parent_item_id = $1 LIMIT 1`,
          [itemId]
        );
        if (childrenRes.rowCount && childrenRes.rowCount > 0) {
          return res.status(400).send(new ServerResponse(false, null, "Cannot nest an item that already has child items"));
        }
        nextParentItemId = parent_item_id;
      }
    }

    await db.query(
      `UPDATE task_checklist_items
       SET title = $2,
           resolved = $3,
           assignee_id = $4,
           sort_order = $5,
           parent_item_id = $6,
           updated_at = NOW()
       WHERE id = $1`,
      [itemId, nextTitle, nextResolved, nextAssigneeId, nextSortOrder, nextParentItemId]
    );

    const updatedItem = await TaskChecklistsController.getTaskChecklistItemWithAssignee(itemId);
    await TaskChecklistsController.touchTaskUpdatedAt(existing.task_id);

    const changes: Record<string, { old: unknown; new: unknown }> = {};
    if (existing.title !== nextTitle) changes.title = { old: existing.title, new: nextTitle };
    if (existing.resolved !== nextResolved) changes.resolved = { old: existing.resolved, new: nextResolved };
    if (existing.assignee_id !== nextAssigneeId) changes.assignee_id = { old: existing.assignee_id, new: nextAssigneeId };
    if (existing.sort_order !== nextSortOrder) changes.sort_order = { old: existing.sort_order, new: nextSortOrder };
    if (existing.parent_item_id !== nextParentItemId) {
      changes.parent_item_id = { old: existing.parent_item_id, new: nextParentItemId };
    }

    await ActivityLoggingService.logTaskActivity({
      taskId: existing.task_id,
      teamId: taskContext.team_id,
      projectId: taskContext.project_id ?? undefined,
      userId,
      attributeType: IActivityLogAttributeTypes.CHECKLIST_ITEM,
      logType: IActivityLogChangeType.UPDATE,
      i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_ITEM_UPDATED,
      i18nParams: { itemTitle: nextTitle, resolved: nextResolved },
      oldValue: String(existing.resolved !== nextResolved ? existing.resolved : existing.title),
      newValue: String(existing.resolved !== nextResolved ? nextResolved : nextTitle),
    });

    await DomainEventEmitter.emit({
      teamId: taskContext.team_id,
      projectId: taskContext.project_id,
      eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_UPDATED,
      actor: DomainEventEmitter.buildActorFromRequest(req),
      data: {
        task_id: existing.task_id,
        checklist_id: existing.checklist_id,
        item_id: itemId,
        parent_item_id: nextParentItemId,
        title: nextTitle,
        resolved: nextResolved,
        assignee_id: nextAssigneeId,
        sort_order: nextSortOrder,
      },
      changes: Object.keys(changes).length ? changes : null,
    });

    return res.status(200).send(new ServerResponse(true, updatedItem));
  }

  @HandleExceptions()
  public static async deleteItem(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { itemId } = req.params;
    const userId = req.user?.id as string;

    if (!isValidUuid(itemId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid checklist item ID"));
    }

    const delRes = await db.query(
      `DELETE FROM task_checklist_items
       WHERE id = $1
       RETURNING id, checklist_id, task_id, parent_item_id, title, resolved, assignee_id`,
      [itemId]
    );
    const deleted = delRes.rows[0];
    if (!deleted) {
      return res.status(404).send(new ServerResponse(false, null, "Checklist item not found"));
    }

    await TaskChecklistsController.touchTaskUpdatedAt(deleted.task_id);

    const taskContext = await DomainEventEmitter.resolveTaskContext(deleted.task_id);
    if (taskContext) {
      await ActivityLoggingService.logTaskActivity({
        taskId: deleted.task_id,
        teamId: taskContext.team_id,
        projectId: taskContext.project_id ?? undefined,
        userId,
        attributeType: IActivityLogAttributeTypes.CHECKLIST_ITEM,
        logType: IActivityLogChangeType.DELETE,
        i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_ITEM_DELETED,
        i18nParams: { itemTitle: deleted.title },
        oldValue: deleted.title,
      });

      await DomainEventEmitter.emit({
        teamId: taskContext.team_id,
        projectId: taskContext.project_id,
        eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_DELETED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id: deleted.task_id,
          checklist_id: deleted.checklist_id,
          item_id: deleted.id,
          parent_item_id: deleted.parent_item_id,
          title: deleted.title,
        },
      });
    }

    return res.status(200).send(new ServerResponse(true, deleted));
  }

  @HandleExceptions()
  public static async reorderItems(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const { checklistId } = req.params;
    const { item_ids, parent_item_id } = req.body ?? {};
    const userId = req.user?.id as string;

    if (!isValidUuid(checklistId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid checklist ID"));
    }

    if (!Array.isArray(item_ids) || !item_ids.length || item_ids.some((id) => !isValidUuid(id))) {
      return res.status(400).send(new ServerResponse(false, null, "item_ids must be a non-empty array of UUIDs"));
    }

    const uniqueIds = Array.from(new Set(item_ids));
    if (uniqueIds.length !== item_ids.length) {
      return res.status(400).send(new ServerResponse(false, null, "item_ids must not contain duplicates"));
    }

    const normalizedParentId = parent_item_id ?? null;
    if (normalizedParentId !== null && !isValidUuid(normalizedParentId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid parent_item_id"));
    }

    const checklistRes = await db.query(
      `SELECT id, task_id FROM task_checklists WHERE id = $1 LIMIT 1`,
      [checklistId]
    );
    const checklist = checklistRes.rows[0];
    if (!checklist) {
      return res.status(404).send(new ServerResponse(false, null, "Checklist not found"));
    }

    const existingRes = await db.query(
      `SELECT id
       FROM task_checklist_items
       WHERE checklist_id = $1
         AND parent_item_id IS NOT DISTINCT FROM $2
         AND id = ANY($3::UUID[])`,
      [checklistId, normalizedParentId, item_ids]
    );
    if (existingRes.rowCount !== item_ids.length) {
      return res.status(400).send(new ServerResponse(false, null, "All items must belong to the specified checklist and parent"));
    }

    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      for (let i = 0; i < item_ids.length; i += 1) {
        await client.query(
          `UPDATE task_checklist_items
           SET sort_order = $1, updated_at = NOW()
           WHERE id = $2 AND checklist_id = $3`,
          [i, item_ids[i], checklistId]
        );
      }
      await client.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1`, [checklist.task_id]);
      await client.query("COMMIT");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      client.release();
    }

    const taskContext = await DomainEventEmitter.resolveTaskContext(checklist.task_id);
    if (taskContext) {
      await ActivityLoggingService.logTaskActivity({
        taskId: checklist.task_id,
        teamId: taskContext.team_id,
        projectId: taskContext.project_id ?? undefined,
        userId,
        attributeType: IActivityLogAttributeTypes.CHECKLIST_ITEM,
        logType: IActivityLogChangeType.UPDATE,
        i18nKey: LOG_I18N_KEYS.TASK_CHECKLIST_ITEM_UPDATED,
        i18nParams: { reordered: true },
      });

      await DomainEventEmitter.emit({
        teamId: taskContext.team_id,
        projectId: taskContext.project_id,
        eventType: WEBHOOK_EVENTS.TASK_CHECKLIST_ITEM_UPDATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id: checklist.task_id,
          checklist_id: checklistId,
          parent_item_id: normalizedParentId,
          item_ids,
          reordered: true,
        },
      });
    }

    return res.status(200).send(
      new ServerResponse(true, {
        checklist_id: checklistId,
        parent_item_id: normalizedParentId,
        item_ids,
      })
    );
  }
}
