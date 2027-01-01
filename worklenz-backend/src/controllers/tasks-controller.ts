import { PoolClient } from "pg";
import { parseUpdatedAfter, rejectInvalidUpdatedAfter } from "../shared/updated-after";
import moment from "moment";

import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";

import { ServerResponse } from "../models/server-response";
import {
  PriorityColorCodes,
  PriorityColorCodesDark,
  TASK_STATUS_COLOR_ALPHA,
  UNMAPPED,
} from "../shared/constants";
import { advanceBacklogIssuesToTodo } from "../shared/software-sprint-utils";
import {
  getDates,
  getMinMaxOfTaskDates,
  getMonthRange,
  getWeekRange,
} from "../shared/tasks-controller-utils";
import {
  getColor,
  getRandomColorCode,
  humanFileSize,
  log_error,
  toMinutes,
} from "../shared/utils";
import {
  buildMultiProjectAssigneeScopeClause,
  isAssigneeScopeReadonlyForTask,
  isAssigneeScopeSessionExempt,
} from "../shared/assignee-task-scope";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { NotificationsService } from "../services/notifications/notifications.service";
import {
  publishNotifications,
  lockTasksAndDependants,
  recordStatusChanges,
  withAssignmentNotifications,
  withBlockersRemoved,
  withStatusNotifications,
} from "../services/notifications/task-event-notifications.service";
import { getTaskCompleteInfo } from "../socket.io/commands/on-quick-task";
import {
  getAssignees,
  getTeamMembers,
} from "../socket.io/commands/on-quick-assign-or-remove";
import TasksControllerV2 from "./tasks-controller-v2";
import { checkPhaseCompletionGuard } from "../shared/phase-completion-guard";
import { IO } from "../shared/io";
import { SocketEvents } from "../socket.io/events";
import TasksControllerBase from "./tasks-controller-base";
import { insertToActivityLogs } from "../services/activity-logs/activity-logs.service";
import { syncTaskDescriptionLinks } from "../shared/url-extractor";
import { DomainEventEmitter } from "../services/webhooks/domain-event-emitter";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";

import {
  IActivityLog,
  IActivityLogAttributeTypes,
  IActivityLogChangeType,
} from "../services/activity-logs/interfaces";
import { getKey, getPublicUrl, getRootDir, uploadUserBase64 } from "../shared/storage";
import { isRestrictedFromProPlanFeatures } from "../middlewares/subscription-middleware";
import { isEnforceMode, teamCanUseFeature } from "../shared/entitlements/gates";
import { isValidUuid } from "../shared/validation-helpers";

export default class TasksController extends TasksControllerBase {
  private static async getTaskDrawerCustomColumns(projectId: string | null) {
    if (!projectId) return [];

    const q = `
      WITH column_data AS (
        SELECT 
          cc.id,
          cc.key,
          cc.name,
          cc.field_type,
          cc.width,
          cc.is_visible,
          cc.created_at,
          cf.field_title,
          cf.number_type,
          cf.decimals,
          cf.label,
          cf.label_position,
          cf.preview_value,
          cf.expression,
          cf.first_numeric_column_key,
          cf.second_numeric_column_key,
          (
            SELECT json_agg(
              json_build_object(
                'selection_id', so.selection_id,
                'selection_name', so.selection_name,
                'selection_color', so.selection_color
              )
              ORDER BY so.selection_order
            )
            FROM cc_selection_options so
            WHERE so.column_id = cc.id
          ) as selections_list,
          (
            SELECT json_agg(
              json_build_object(
                'label_id', lo.label_id,
                'label_name', lo.label_name,
                'label_color', lo.label_color
              )
              ORDER BY lo.label_order
            )
            FROM cc_label_options lo
            WHERE lo.column_id = cc.id
          ) as labels_list
        FROM cc_custom_columns cc
        LEFT JOIN cc_column_configurations cf ON cf.column_id = cc.id
        WHERE cc.project_id = $1
      )
      SELECT COALESCE(
        json_agg(
          json_build_object(
            'key', cd.key,
            'id', cd.id,
            'name', cd.name,
            'width', cd.width,
            'pinned', cd.is_visible,
            'custom_column', true,
            'custom_column_obj', json_build_object(
              'fieldType', cd.field_type,
              'fieldTitle', cd.field_title,
              'numberType', cd.number_type,
              'decimals', cd.decimals,
              'label', cd.label,
              'labelPosition', cd.label_position,
              'previewValue', cd.preview_value,
              'expression', cd.expression,
              'firstNumericColumnKey', cd.first_numeric_column_key,
              'secondNumericColumnKey', cd.second_numeric_column_key,
              'selectionsList', COALESCE(cd.selections_list, '[]'::json),
              'labelsList', COALESCE(cd.labels_list, '[]'::json)
            )
          )
          ORDER BY cd.created_at
        ),
        '[]'::json
      ) AS columns
      FROM column_data cd;
    `;

    const result = await db.query(q, [projectId]);
    return result.rows[0]?.columns || [];
  }

  private static async getTaskDrawerCustomColumnValues(
    taskId: string | null,
    projectId: string | null,
  ) {
    if (!taskId || !projectId) return {};

    const q = `
      SELECT COALESCE(
        jsonb_object_agg(custom_cols.key, custom_cols.value),
        '{}'::jsonb
      ) AS custom_column_values
      FROM (
        SELECT
          cc.key,
          CASE
            WHEN ccv.text_value IS NOT NULL THEN to_jsonb(ccv.text_value)
            WHEN ccv.number_value IS NOT NULL THEN to_jsonb(ccv.number_value)
            WHEN ccv.boolean_value IS NOT NULL THEN to_jsonb(ccv.boolean_value)
            WHEN ccv.date_value IS NOT NULL THEN to_jsonb(ccv.date_value)
            WHEN ccv.json_value IS NOT NULL THEN ccv.json_value
            ELSE NULL::jsonb
          END AS value
        FROM cc_column_values ccv
        JOIN cc_custom_columns cc ON ccv.column_id = cc.id
        WHERE ccv.task_id = $1
          AND cc.project_id = $2
      ) AS custom_cols
      WHERE custom_cols.value IS NOT NULL;
    `;

    const result = await db.query(q, [taskId, projectId]);
    return result.rows[0]?.custom_column_values || {};
  }

  private static notifyProjectUpdates(socketId: string, projectId: string, notifySender = true) {
    const event = SocketEvents.PROJECT_UPDATES_AVAILABLE.toString();
    // Room fan-out must not depend on resolving the sender socket — after a
    // reconnect users.socket_id / session socket_id can be stale while peers
    // are still correctly joined to the project room.
    if (notifySender && socketId) {
      IO.getSocketById(socketId)?.emit(event);
    }
    IO.emitToProjectRoom(projectId, event, undefined, {
      excludeSocketId: socketId || undefined,
    });
  }

  public static async uploadAttachment(
    attachments: any,
    teamId: string,
    userId: string,
  ) {
    try {
      const promises = attachments.map(async (attachment: any) => {
        const { file, file_name, project_id, size } = attachment;
        const type = file_name.split(".").pop();

        const q = `
        INSERT INTO task_attachments (name, task_id, team_id, project_id, uploaded_by, size, type)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, name, size, type, created_at, CONCAT($8::TEXT, '/', team_id, '/', project_id, '/', id, '.', type) AS url;
      `;

        const result = await db.query(q, [
          file_name,
          null,
          teamId,
          project_id,
          userId,
          size,
          type,
          getPublicUrl(getRootDir()),
        ]);

        const [data] = result.rows;
        await uploadUserBase64(
          file,
          getKey(teamId, project_id, data.id, data.type),
        );
        return data.id;
      });

      const attachmentIds = await Promise.all(promises);
      return attachmentIds;
    } catch (error) {
      log_error(error);
    }
  }

  @HandleExceptions()
  public static async create(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const teamId = req.user?.team_id as string;

    // Check restrict_task_creation (Business Plan feature)
    const projectId = req.body.project_id;
    if (userId && projectId) {
      const restrictResult = await db.query(
        "SELECT is_task_creation_restricted($1, $2) AS restricted;",
        [userId, projectId]
      );
      if (restrictResult.rows[0]?.restricted === true) {
        return res.status(403).send(
          new ServerResponse(false, null, "Task creation is restricted. Please contact admin for access.")
        );
      }
    }

    // Check if user is trying to set billable and if they're restricted
    if (req.body.billable === true) {
      // Matrix: billable marking is available on every plan. Until ENTITLEMENTS_ENFORCE is on,
      // keep the legacy Pro/AppSumo restriction.
      const isRestricted = isEnforceMode()
        ? !(await teamCanUseFeature(teamId, "billable_marking"))
        : await isRestrictedFromProPlanFeatures(teamId);

      if (isRestricted) {
        return res
          .status(200)
          .send(
            new ServerResponse(
              false,
              null,
              "Billable feature is not available for Pro Plan and AppSumo users. Please upgrade to Business plan to access this feature.",
            ),
          );
      }
    }

    if (req.body.attachments_raw) {
      req.body.attachments = await this.uploadAttachment(
        req.body.attachments_raw,
        teamId,
        userId,
      );
    }

    const q = `SELECT create_task($1) AS task;`;
    const result = await db.query(q, [JSON.stringify(req.body)]);
    const [data] = result.rows;

    for (const member of data?.task.assignees || []) {
      NotificationsService.createTaskUpdate(
        "ASSIGN",
        userId,
        data.task.task.id,
        member.user_id,
        member.team_id,
      );
    }

    if (data?.task?.task?.id && teamId) {
      await DomainEventEmitter.emit({
        teamId,
        projectId: data.task.task.project_id ?? projectId ?? null,
        eventType: WEBHOOK_EVENTS.TASK_CREATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task: data.task.task,
          assignees: data.task.assignees || [],
          parent_task_id: data.task.task.parent_task_id ?? req.body.parent_task_id ?? null,
        },
      });
    }

    return res.status(200).send(new ServerResponse(true, data.task));
  }

  @HandleExceptions()
  public static async getGanttTasks(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT get_gantt_tasks($1) AS gantt_tasks;`;
    const result = await db.query(q, [req.user?.id ?? null]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data.gantt_tasks));
  }

  private static sendAssignmentNotifications(task: any, userId: string) {
    const newMembers = task.new_assignees.filter((member1: any) => {
      return !task.old_assignees.some((member2: any) => {
        return member1.team_member_id === member2.team_member_id;
      });
    });
    const removedMembers = task.old_assignees.filter((member1: any) => {
      return !task.new_assignees.some((member2: any) => {
        return member1.team_member_id === member2.team_member_id;
      });
    });

    for (const member of newMembers) {
      NotificationsService.createTaskUpdate(
        "ASSIGN",
        userId,
        task.id,
        member.user_id,
        member.team_id,
      );
    }

    for (const member of removedMembers) {
      NotificationsService.createTaskUpdate(
        "UNASSIGN",
        userId,
        task.id,
        member.user_id,
        member.team_id,
      );
    }
  }

  public static async notifyStatusChange(
    userId: string,
    taskId: string,
    statusId: string,
  ) {
    try {
      await withStatusNotifications(userId, [taskId], client =>
        this.applyStatusChange(client, userId, taskId, statusId));
    } catch (error) {
      log_error(error);
    }
  }

  private static async applyStatusChange(
    queryable: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
    userId: string,
    taskId: string,
    statusId: string,
  ) {
    const q = "SELECT handle_on_task_status_change($1, $2, $3) AS res;";
    await queryable.query(q, [userId, taskId, statusId]);
  }

  /** Runs `work` in one transaction, committing only when it returns a result. */
  private static async inTransaction<T>(work: (client: PoolClient) => Promise<T | null>): Promise<T | null> {
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query(result ? "COMMIT" : "ROLLBACK");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @HandleExceptions()
  public static async update(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    // Access was checked against the URL id, so nothing below may act on a different one.
    req.body.id = req.params.id;

    const q = `SELECT update_task($1) AS task;`;
    const { expected_updated_at: expectedUpdatedAt, expected_assignees: expectedAssignees, ...body } = req.body;
    let prevTask: any = null;
    try {
      const prevTaskRes = await db.query(
        `SELECT t.id, t.name, t.description, t.status_id, t.priority_id, t.phase_id,
                t.start_date, t.end_date, t.project_id, t.parent_task_id, p.team_id
         FROM tasks t
         INNER JOIN projects p ON p.id = t.project_id
         WHERE t.id = $1::UUID
         LIMIT 1`,
        [req.params.id],
      );
      prevTask = prevTaskRes?.rows?.[0] ?? null;
    } catch {
      prevTask = null;
    }
    let rows: any[];
    // The status this write replaces, recorded in the activity log below.
    let oldStatusId: string | null = null;

    if (typeof expectedUpdatedAt === "string") {
      // The caller sends every field back, so refuse the write if the task changed since it was read.
      const guarded = await this.inTransaction(async (client) => {
        await lockTasksAndDependants(client, [req.params.id as string], "UPDATE");
        const unchanged = await client.query(
          "SELECT status_id FROM tasks WHERE id = $1 AND updated_at = $2::TIMESTAMPTZ FOR UPDATE;",
          [req.params.id, expectedUpdatedAt],
        );
        if (!unchanged.rows.length) return null;
        // Assigning someone leaves updated_at alone. New assignments wait on the row lock above,
        // so the list read here stays complete until commit.
        if (Array.isArray(expectedAssignees)) {
          const current = await client.query("SELECT team_member_id FROM tasks_assignees WHERE task_id = $1;", [req.params.id]);
          const ids = current.rows.map((row: { team_member_id: string }) => row.team_member_id);
          if (ids.sort().join() !== [...expectedAssignees].sort().join()) return null;
        }
        const before = new Map([[req.params.id as string, unchanged.rows[0].status_id as string | null]]);
        await this.applyStatusChange(client, userId, req.params.id, body.status_id);
        const updated = await client.query(q, [JSON.stringify(body)]);
        const pushes = await recordStatusChanges(client, userId, before);
        return { pushes, rows: updated.rows, oldStatusId: unchanged.rows[0].status_id as string | null };
      });
      if (!guarded) {
        return res.status(200).send(new ServerResponse(false, null, "The task changed while it was being updated. Fetch it again and retry."));
      }
      publishNotifications(guarded.pushes);
      rows = guarded.rows;
      oldStatusId = guarded.oldStatusId;
    } else {
      // prevTask already holds the status; read it again only if that lookup failed.
      oldStatusId =
        prevTask?.status_id ??
        (await db.query("SELECT status_id FROM tasks WHERE id = $1;", [req.params.id])).rows[0]?.status_id ??
        null;
      await this.notifyStatusChange(userId, body.id, body.status_id);
      rows = (await db.query(q, [JSON.stringify(body)])).rows;
    }

    const [data] = rows;
    const task = data.task || null;

    if (task) {
      if (body.status_id && oldStatusId && oldStatusId !== body.status_id) {
        await insertToActivityLogs({
          task_id: req.params.id,
          user_id: userId,
          attribute_type: IActivityLogAttributeTypes.STATUS,
          log_type: IActivityLogChangeType.UPDATE,
          old_value: oldStatusId,
          new_value: body.status_id,
        });
      }

      this.sendAssignmentNotifications(task, userId);

      const teamId = (req.user?.team_id as string | undefined) || prevTask?.team_id || null;
      const resolvedProjectId = task.project_id ?? body.project_id ?? prevTask?.project_id ?? null;
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const parentTaskId = task.parent_task_id ?? prevTask?.parent_task_id ?? null;

      if (teamId) {
        const normalizeDateValue = (val: unknown): string | null => {
          if (val === null || val === undefined || val === "") return null;
          const ms = Date.parse(String(val));
          return Number.isNaN(ms) ? String(val) : new Date(ms).toISOString();
        };

        const changes: Record<string, { old: unknown; new: unknown }> = {};
        const trackedFields = ["name", "description", "priority_id", "phase_id"] as const;
        for (const field of trackedFields) {
          if (!(field in body) || !prevTask) continue;
          if (prevTask[field] !== body[field]) {
            changes[field] = { old: prevTask[field] ?? null, new: body[field] ?? null };
          }
        }
        if (prevTask && "start" in body) {
          const oldNorm = normalizeDateValue(prevTask.start_date);
          const newNorm = normalizeDateValue(body.start);
          if (oldNorm !== newNorm) {
            changes.start_date = { old: oldNorm, new: newNorm };
          }
        }
        if (prevTask && "end" in body) {
          const oldNorm = normalizeDateValue(prevTask.end_date);
          const newNorm = normalizeDateValue(body.end);
          if (oldNorm !== newNorm) {
            changes.end_date = { old: oldNorm, new: newNorm };
          }
        }

        const statusChanged = Boolean(
          prevTask && "status_id" in body && body.status_id && prevTask.status_id !== body.status_id,
        );
        if (statusChanged) {
          await DomainEventEmitter.emit({
            teamId,
            projectId: resolvedProjectId,
            eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
            actor,
            data: {
              task_id: task.id,
              project_id: resolvedProjectId,
              parent_task_id: parentTaskId,
              status_id: body.status_id,
            },
            changes: {
              status_id: { old: prevTask.status_id ?? null, new: body.status_id },
            },
          });
        }

        let assigneesChanged = false;
        if (Array.isArray(task.new_assignees) && Array.isArray(task.old_assignees)) {
          const oldIds = task.old_assignees.map((m: any) => m.team_member_id).sort();
          const newIds = task.new_assignees.map((m: any) => m.team_member_id).sort();
          if (oldIds.join(",") !== newIds.join(",")) {
            assigneesChanged = true;
            await DomainEventEmitter.emit({
              teamId,
              projectId: resolvedProjectId,
              eventType: WEBHOOK_EVENTS.TASK_ASSIGNED,
              actor,
              data: {
                task_id: task.id,
                project_id: resolvedProjectId,
                parent_task_id: parentTaskId,
                assignees: task.new_assignees,
              },
              changes: {
                assignees: { old: oldIds, new: newIds },
              },
            });
          }
        }

        if (Object.keys(changes).length > 0 || (!statusChanged && !assigneesChanged)) {
          await DomainEventEmitter.emit({
            teamId,
            projectId: resolvedProjectId,
            eventType: WEBHOOK_EVENTS.TASK_UPDATED,
            actor,
            data: { task, parent_task_id: parentTaskId },
            changes: Object.keys(changes).length > 0 ? changes : null,
          });
        }
      }
    }

    if ("description" in req.body) {
      const teamId = req.user?.team_id as string;
      void syncTaskDescriptionLinks(req.body.project_id, req.body.id, teamId, req.body.description || "", userId);
    }

    return res.status(200).send(new ServerResponse(true, rows));
  }

  @HandleExceptions()
  public static async updateDuration(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const { id } = req.params;
    const { start, end } = req.body;

    const prevCtx = await db.query(
      `SELECT t.start_date, t.end_date, t.project_id, p.team_id
       FROM tasks t
       INNER JOIN projects p ON p.id = t.project_id
       WHERE t.id = $1::UUID
       LIMIT 1`,
      [id],
    );
    const prevRow = prevCtx.rows[0] ?? null;

    const q = `
      UPDATE tasks
      SET start_date = ($1)::TIMESTAMP,
          end_date   = ($2)::TIMESTAMP
      WHERE id = ($3)::UUID
      RETURNING id;
    `;
    const result = await db.query(q, [start, end, id]);
    const [data] = result.rows;
    if (data?.id) {
      const teamId = (req.user?.team_id as string | undefined) || prevRow?.team_id;
      if (teamId) {
        await DomainEventEmitter.emit({
          teamId,
          projectId: prevRow?.project_id ?? null,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor: DomainEventEmitter.buildActorFromRequest(req),
          data: { task_id: id, start_date: start ?? null, end_date: end ?? null },
          changes: {
            start_date: { old: prevRow?.start_date ?? null, new: start ?? null },
            end_date: { old: prevRow?.end_date ?? null, new: end ?? null },
          },
        });
      }
      return res.status(200).send(new ServerResponse(true, {}));
    }
    return res
      .status(200)
      .send(new ServerResponse(false, {}, "Task update failed!"));
  }

  @HandleExceptions()
  public static async updateStatus(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const { status_id, task_id } = req.params;
    const { project_id, from_index, to_index } = req.body;
    const userId = req.user?.id as string;

    const canContinue = await TasksControllerV2.checkForCompletedDependencies(task_id, status_id);
    if (!canContinue) {
      return res.status(200).send(new ServerResponse(false, { completed_deps: false }, "Task has incomplete dependencies and cannot be marked as done."));
    }

    // The task and the status must both belong to this project.
    const pairResult = await db.query(
      `SELECT t.parent_task_id
         FROM tasks t
         INNER JOIN task_statuses ts ON ts.id = $2 AND ts.project_id = t.project_id
        WHERE t.id = $1 AND t.project_id = $3;`,
      [task_id, status_id, project_id]
    );
    if (!pairResult.rows.length) {
      return res.status(200).send(new ServerResponse(false, {}, "Task or status not found in this project."));
    }

    const q = `SELECT update_task_status($1, $2, $3, $4, $5) AS status;`;
    const persisted = await this.inTransaction(async (client) => {
      // Lock the row so the activity log records the status this write actually replaces.
      // The project is checked again in case the task was moved since the check above.
      await lockTasksAndDependants(client, [task_id as string], "UPDATE");
      const locked = await client.query("SELECT status_id FROM tasks WHERE id = $1 AND project_id = $2 FOR UPDATE;", [task_id, project_id]);
      if (!locked.rows.length) return null;
      const oldStatusId: string | null = locked.rows[0].status_id ?? null;
      const before = new Map([[task_id as string, oldStatusId]]);
      await this.applyStatusChange(client, userId, task_id, status_id);
      const result = await client.query(q, [
        task_id,
        project_id,
        status_id,
        from_index,
        to_index,
      ]);
      if (!result.rows[0]?.status) return null;
      return { oldStatusId, pushes: await recordStatusChanges(client, userId, before) };
    });
    if (persisted) {
      publishNotifications(persisted.pushes);
      void insertToActivityLogs({
        task_id,
        user_id: userId,
        attribute_type: IActivityLogAttributeTypes.STATUS,
        log_type: IActivityLogChangeType.UPDATE,
        old_value: persisted.oldStatusId,
        new_value: status_id,
      }).catch(log_error);

      const teamId = (req.user?.team_id as string | undefined) || await DomainEventEmitter.resolveTeamIdByProject(project_id);
      if (teamId) {
        await DomainEventEmitter.emit({
          teamId,
          projectId: project_id ?? null,
          eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
          actor: DomainEventEmitter.buildActorFromRequest(req),
          data: {
            task_id,
            project_id,
            parent_task_id: pairResult.rows[0]?.parent_task_id ?? null,
            status_id,
          },
          changes: {
            status_id: { old: persisted.oldStatusId, new: status_id },
          },
        });
      }

      return res.status(200).send(new ServerResponse(true, {}));
    }

    return res
      .status(200)
      .send(new ServerResponse(false, {}, "Task update failed!"));
  }

  @HandleExceptions()
  public static async updateTaskGroup(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const { id: taskId } = req.params;
    const { group_type, group_value, project_id } = req.body;

    // Validate input
    if (!taskId || !group_type || !project_id) {
      return res.status(400).send(
        new ServerResponse(false, null, "Missing required fields: taskId, group_type, project_id")
      );
    }

    const validGroupTypes = ['status', 'priority', 'phase'];
    if (!validGroupTypes.includes(group_type)) {
      return res.status(400).send(
        new ServerResponse(false, null, `Invalid group_type: ${group_type}`)
      );
    }

    try {
      // For phase changes, use handle_on_task_phase_change to trigger cascade
      if (group_type === 'phase') {
        // Convert group_value to UUID (or null if unmapping)
        const newPhaseId = group_value === 'null' || !group_value ? null : group_value;

        // Call handle_on_task_phase_change to update task AND cascade to subtasks
        const phaseChangeQ = `SELECT handle_on_task_phase_change($1, $2) AS result;`;
        const phaseResult = await db.query(phaseChangeQ, [taskId, newPhaseId]);

        if (!phaseResult.rows[0]) {
          return res.status(500).send(
            new ServerResponse(false, null, "Failed to update phase")
          );
        }

        const phaseChangeResult = phaseResult.rows[0].result || {};
        const MAX_CASCADED_PHASE_SOCKET_EMITS = 100;
        const cascadedSubtasks = Array.isArray(phaseChangeResult.cascaded_subtasks)
          ? phaseChangeResult.cascaded_subtasks
          : [];

        // Emit socket event for phase change
        if (newPhaseId) {
          // Get phase info for socket event
          const phaseQ = `SELECT name, color_code FROM project_phases WHERE id = $1;`;
          const phaseInfoResult = await db.query(phaseQ, [newPhaseId]);
          const phaseInfo = phaseInfoResult.rows[0];

          IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
            id: newPhaseId,
            task_id: taskId,
            color_code: phaseInfo?.color_code || null,
            name: phaseInfo?.name || null,
          });

          for (const cascadedTask of cascadedSubtasks.slice(0, MAX_CASCADED_PHASE_SOCKET_EMITS)) {
            IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
              id: cascadedTask.phase_id,
              task_id: cascadedTask.task_id,
              color_code: cascadedTask.phase_color || null,
              name: cascadedTask.phase_name || null,
              is_cascaded: true,
            });
          }
        } else {
          // Phase cleared
          IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
            id: null,
            task_id: taskId,
            color_code: null,
          });

          for (const cascadedTask of cascadedSubtasks.slice(0, MAX_CASCADED_PHASE_SOCKET_EMITS)) {
            IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
              id: null,
              task_id: cascadedTask.task_id,
              color_code: null,
              is_cascaded: true,
            });
          }
        }

        if (cascadedSubtasks.length > MAX_CASCADED_PHASE_SOCKET_EMITS) {
          IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
            id: newPhaseId,
            task_id: taskId,
            is_cascaded: true,
            cascade_truncated: true,
            cascaded_count: cascadedSubtasks.length,
          });
        }

        const teamId = (req.user?.team_id as string | undefined) || await DomainEventEmitter.resolveTeamIdByProject(project_id);
        if (teamId) {
          await DomainEventEmitter.emit({
            teamId,
            projectId: project_id,
            eventType: WEBHOOK_EVENTS.TASK_UPDATED,
            actor: DomainEventEmitter.buildActorFromRequest(req),
            data: { task_id: taskId, project_id, phase_id: newPhaseId },
            changes: { phase_id: { old: null, new: newPhaseId } },
          });
        }

        return res.status(200).send(new ServerResponse(true, { done: true }));
      }

      // Not through update_task: it needs the whole task and fails on a status on its own.
      if (group_type === 'status') {
        const canContinue = await TasksControllerV2.checkForCompletedDependencies(taskId, group_value);
        if (!canContinue) {
          return res.status(200).send(new ServerResponse(false, { completed_deps: false }, "Task has incomplete dependencies and cannot be marked as done."));
        }
        const phaseGuard = await checkPhaseCompletionGuard(userId, taskId, group_value);
        if (phaseGuard.blocked) {
          return res.status(200).send(new ServerResponse(false, { phase_guard_blocked: true }, "Only the phase assignee can complete this task."));
        }

        const { oldStatusId, change } = await withStatusNotifications(userId, [taskId], async client => {
          const current = await client.query("SELECT status_id FROM tasks WHERE id = $1;", [taskId]);
          const result = await client.query("SELECT handle_on_task_status_change($1, $2, $3) AS res;", [userId, taskId, group_value]);
          return { oldStatusId: current.rows[0]?.status_id ?? null, change: result.rows[0]?.res };
        });

        void insertToActivityLogs({
          task_id: taskId,
          user_id: userId,
          attribute_type: IActivityLogAttributeTypes.STATUS,
          log_type: IActivityLogChangeType.UPDATE,
          old_value: oldStatusId,
          new_value: group_value,
        }).catch(log_error);

        IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_STATUS_CHANGE.toString(), {
          id: taskId,
          status_id: group_value,
          color_code: change?.color_code ? change.color_code + TASK_STATUS_COLOR_ALPHA : undefined,
          color_code_dark: change?.color_code_dark,
          completed_at: change?.completed_at,
          statusCategory: change?.status_category,
        });
        const teamId = (req.user?.team_id as string | undefined) || await DomainEventEmitter.resolveTeamIdByProject(project_id);
        if (teamId) {
          await DomainEventEmitter.emit({
            teamId,
            projectId: project_id,
            eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
            actor: DomainEventEmitter.buildActorFromRequest(req),
            data: { task_id: taskId, project_id, status_id: group_value },
            changes: { status_id: { old: oldStatusId, new: group_value } },
          });
        }
        return res.status(200).send(new ServerResponse(true, { done: true }));
      }

      // For priority changes, use standard update path
      const updateTaskQ = `SELECT update_task($1) AS task;`;
      const taskUpdateBody: any = {
        id: taskId,
        project_id,
      };

      if (group_type === 'priority') {
        taskUpdateBody.priority_id = group_value;
      }

      const result = await db.query(updateTaskQ, [JSON.stringify(taskUpdateBody)]);
      const [data] = result.rows;

      if (group_type === 'priority') {
        IO.getInstance()?.to(project_id).emit(SocketEvents.TASK_PRIORITY_CHANGE.toString(), data?.task);
        const teamId = (req.user?.team_id as string | undefined) || await DomainEventEmitter.resolveTeamIdByProject(project_id);
        if (teamId) {
          await DomainEventEmitter.emit({
            teamId,
            projectId: project_id,
            eventType: WEBHOOK_EVENTS.TASK_UPDATED,
            actor: DomainEventEmitter.buildActorFromRequest(req),
            data: { task_id: taskId, project_id, priority_id: group_value },
            changes: { priority_id: { old: null, new: group_value } },
          });
        }
      }

      return res.status(200).send(new ServerResponse(true, { done: true }));
    } catch (error) {
      log_error('Update Task Group Error:', error);
      return res.status(500).send(
        new ServerResponse(false, null, 'Failed to update task group')
      );
    }
  }

  @HandleExceptions()
  public static async getTasksByProject(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const { id } = req.params;
    const q = `SELECT get_project_gantt_tasks($1) AS gantt_tasks;`;
    const result = await db.query(q, [id]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data?.gantt_tasks));
  }

  @HandleExceptions()
  public static async getTasksBetweenRange(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const { project_id, start_date, end_date } = req.query;
    const q = `
      SELECT pm.id,
             (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]' ::JSON)
              FROM (SELECT t.id,
                           t.name,
                           t.start_date,
                           t.project_id,
                           t.priority_id,
                           t.done,
                           t.end_date,
                           (SELECT color_code
                            FROM projects
                            WHERE projects.id = t.project_id) AS color_code,
                           (SELECT name FROM task_statuses WHERE id = t.status_id) AS status
                    FROM tasks_assignees ta,
                         tasks t
                    WHERE t.archived IS FALSE
                      AND ta.project_member_id = pm.id
                      AND t.id = ta.task_id
                      AND start_date IS NOT NULL
                      AND end_date IS NOT NULL
                    ORDER BY start_date) rec) AS tasks
      FROM project_members pm
      WHERE project_id = $1;
    `;
    const result = await db.query(q, [project_id]);
    const obj: any = {};

    const minMaxDates: { min_date: string; max_date: string } =
      await getMinMaxOfTaskDates(project_id as string);

    const dates = await getDates(
      minMaxDates.min_date || (start_date as string),
      minMaxDates.max_date || (end_date as string),
    );
    const months = await getWeekRange(dates);

    for (const element of result.rows) {
      obj[element.id] = element.tasks;
      for (const task of element.tasks) {
        const min: number = dates.findIndex((date) =>
          moment(task.start_date).isSame(date.date, "days"),
        );
        const max: number = dates.findIndex((date) =>
          moment(task.end_date).isSame(date.date, "days"),
        );
        task.min = min + 1;
        task.max = max > 0 ? max + 2 : max;
      }
    }

    return res
      .status(200)
      .send(new ServerResponse(true, { tasks: [obj], dates, months }));
  }

  @HandleExceptions()
  public static async getGanttTasksByProject(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `
      SELECT id,
             name,
             start_date,
             project_id,
             priority_id,
             done,
             end_date,
             (SELECT color_code
              FROM projects
              WHERE projects.id = project_id) AS color_code,
             (SELECT name FROM task_statuses WHERE id = tasks.status_id) AS status,
             parent_task_id,
             parent_task_id IS NOT NULL AS is_sub_task,
             (SELECT name FROM tasks WHERE id = tasks.parent_task_id) AS parent_task_name,
             (SELECT COUNT('*')::INT FROM tasks WHERE parent_task_id = tasks.id) AS sub_tasks_count
      FROM tasks
      WHERE archived IS FALSE
        AND project_id = $1
        AND parent_task_id IS NULL
      ORDER BY start_date;
    `;
    const result = await db.query(q, [req.query.project_id]);

    const minMaxDates: {
      min_date: string;
      max_date: string;
    } = await getMinMaxOfTaskDates(req.query.project_id as string);

    if (!minMaxDates.max_date && !minMaxDates.min_date) {
      minMaxDates.min_date = moment().format();
      minMaxDates.max_date = moment().add(45, "days").format();
    }

    const dates = await getDates(minMaxDates.min_date, minMaxDates.max_date);
    const weeks = await getWeekRange(dates);
    const months = await getMonthRange(dates);

    for (const task of result.rows) {
      const min: number = dates.findIndex((date) =>
        moment(task.start_date).isSame(date.date, "days"),
      );
      const max: number = dates.findIndex((date) =>
        moment(task.end_date).isSame(date.date, "days"),
      );
      task.show_sub_tasks = false;
      task.sub_tasks = [];
      task.min = min + 1;
      task.max = max > 0 ? max + 2 : max;
    }

    return res
      .status(200)
      .send(
        new ServerResponse(true, { tasks: result.rows, dates, weeks, months }),
      );
  }

  @HandleExceptions()
  public static async getProjectTasksByTeam(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT get_resource_gantt_tasks($1) AS gantt_tasks;`;
    const result = await db.query(q, [req.user?.id ?? null]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data?.gantt_tasks));
  }

  @HandleExceptions()
  public static async quickSearch(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const invalidUpdatedAfter = rejectInvalidUpdatedAfter(req, res);
    if (invalidUpdatedAfter) return invalidUpdatedAfter;

    const queryParams: any[] = [req.user?.team_id || null, req.user?.id || null];
    let paramOffset = 3;

    let filterByMember = "";
    if (!req.user?.owner && !req.user?.is_admin) {
      queryParams.push(req.user?.id || null);
      filterByMember = ` AND is_member_of_project(p.id, $${paramOffset}, $1) `;
      paramOffset++;
    }

    const { searchQuery, searchParams, size, offset } = this.toPaginationOptions(
      req.query,
      ["t.name", "(p.key || '-' || t.task_no::text)"],
      false,
      paramOffset,
    );
    queryParams.push(...searchParams);
    paramOffset += searchParams.length;

    // Reconciliation cursor: `updated_at >= cursor`, ordered by (updated_at, id) ascending.
    const updatedAfter = parseUpdatedAfter(req.query.updated_after);
    const updatedAfterValue = updatedAfter.present && updatedAfter.valid ? updatedAfter.value : null;
    let updatedAfterClause = "";
    if (updatedAfterValue) {
      queryParams.push(updatedAfterValue);
      updatedAfterClause = ` AND t.updated_at >= $${paramOffset}::timestamptz `;
      paramOffset++;
    }

    const assigneeScopeClause = buildMultiProjectAssigneeScopeClause(
      "t.id",
      2,
      isAssigneeScopeSessionExempt(req.user)
    );

    const q = `
      SELECT t.id, t.name, t.task_no,
             p.id AS project_id, p.name AS project_name, p.key AS project_key${updatedAfterValue ? ",\n             t.updated_at" : ""}
      FROM tasks t
             INNER JOIN projects p ON p.id = t.project_id
      WHERE p.team_id = $1
        AND t.archived IS FALSE
        AND NOT EXISTS (SELECT 1 FROM archived_projects ap WHERE ap.project_id = p.id AND ap.user_id = $2)
        ${filterByMember} ${assigneeScopeClause} ${searchQuery} ${updatedAfterClause}
      ORDER BY ${updatedAfterValue ? "t.updated_at ASC, t.id ASC" : "t.updated_at DESC"}
      LIMIT $${paramOffset} OFFSET $${paramOffset + 1};
    `;
    queryParams.push(size, offset);

    const result = await db.query(q, queryParams);

    return res.status(200).send(new ServerResponse(true, { total: result.rowCount, data: result.rows }));
  }

  @HandleExceptions()
  public static async getSelectedTasksByProject(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT get_selected_tasks($1) AS tasks`;
    const result = await db.query(q, [req.params.id]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data?.tasks));
  }

  @HandleExceptions()
  public static async getUnselectedTasksByProject(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT get_unselected_tasks($1) AS tasks`;
    const result = await db.query(q, [req.params.id]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data?.tasks));
  }

  /** Should migrate getProjectTasksByStatus to this */
  @HandleExceptions()
  public static async getProjectTasksByStatusV2(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    // Get all statuses
    const q1 = `
      SELECT task_statuses.id, task_statuses.name, stsc.color_code
      FROM task_statuses
             INNER JOIN sys_task_status_categories stsc ON task_statuses.category_id = stsc.id
      WHERE project_id = $1
        AND team_id = $2
      ORDER BY task_statuses.sort_order;
    `;
    const result1 = await db.query(q1, [req.query.project, req.user?.team_id]);
    const statuses = result1.rows;

    const dataset = [];

    // Query tasks of statuses
    for (const status of statuses) {
      const q2 = `SELECT get_tasks_by_status($1, $2) AS tasks`;
      const result2 = await db.query(q2, [req.params.id, status]);
      const [data] = result2.rows;

      for (const task of data.tasks) {
        task.name_color = getColor(task.name);
        task.names = this.createTagList(task.assignees);
        task.names.map((a: any) => (a.color_code = getColor(a.name)));
      }
      dataset.push(data);
    }

    return res.status(200).send(new ServerResponse(true, dataset));
  }

  private static async attachChecklistProgressToTasks(tasks: any[]): Promise<void> {
    const taskIds = tasks
      .map((t) => t?.id)
      .filter((id): id is string => typeof id === "string" && isValidUuid(id));

    if (!taskIds.length) {
      for (const task of tasks) {
        if (task) {
          task.checklist_items_count = 0;
          task.checklist_resolved_count = 0;
        }
      }
      return;
    }

    const res = await db.query(
      `SELECT task_id,
              COUNT(*)::INT AS checklist_items_count,
              COUNT(*) FILTER (WHERE resolved)::INT AS checklist_resolved_count
       FROM task_checklist_items
       WHERE task_id = ANY($1::UUID[])
       GROUP BY task_id`,
      [taskIds]
    );

    const countsByTaskId = new Map<string, { total: number; resolved: number }>();
    for (const row of res.rows) {
      countsByTaskId.set(row.task_id, {
        total: Number(row.checklist_items_count || 0),
        resolved: Number(row.checklist_resolved_count || 0),
      });
    }

    for (const task of tasks) {
      if (!task) continue;
      const counts = countsByTaskId.get(task.id);
      task.checklist_items_count = counts?.total ?? 0;
      task.checklist_resolved_count = counts?.resolved ?? 0;
    }
  }

  @HandleExceptions()
  public static async getProjectTasksByStatus(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT get_tasks_by_status($1,$2) AS tasks`;
    const result = await db.query(q, [req.params.id, req.query.status]);
    const [data] = result.rows;

    for (const task of data.tasks) {
      task.name_color = getColor(task.name);
      task.names = this.createTagList(task.assignees);
      task.all_labels = task.labels;
      task.labels = this.createTagList(task.labels, 3);
      task.names.map((a: any) => (a.color_code = getColor(a.name)));
    }

    await TasksController.attachChecklistProgressToTasks(data.tasks || []);

    return res.status(200).send(new ServerResponse(true, data?.tasks));
  }

  @HandleExceptions()
  public static async deleteById(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const taskId = req.params.id;
    const userId = req.user?.id as string;

    // First, get task details before deletion to log the activity
    const taskDetailsQuery = `
      SELECT t.id, t.project_id, p.team_id, t.name, t.parent_task_id
      FROM tasks t
      INNER JOIN projects p ON t.project_id = p.id
      WHERE t.id = $1;
    `;
    const taskDetailsResult = await db.query(taskDetailsQuery, [taskId]);

    if (taskDetailsResult.rows.length === 0) {
      return res
        .status(404)
        .send(new ServerResponse(false, null, "Task not found"));
    }

    const taskDetails = taskDetailsResult.rows[0];

    // Log the task deletion activity
    const activityLog: IActivityLog = {
      task_id: undefined,
      team_id: taskDetails.team_id,
      project_id: taskDetails.project_id,
      attribute_type: IActivityLogAttributeTypes.NAME,
      user_id: userId,
      log_type: IActivityLogChangeType.DELETE,
      old_value: taskDetails.name,
      new_value: null,
    };

    // Now delete the task
    const q = `DELETE
               FROM tasks
               WHERE id = $1;`;
    const result = await withBlockersRemoved(userId, [taskId], client => client.query(q, [taskId]));

    await insertToActivityLogs(activityLog);

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      taskDetails.project_id,
      false,
    );

    await DomainEventEmitter.emit({
      teamId: taskDetails.team_id,
      projectId: taskDetails.project_id,
      eventType: WEBHOOK_EVENTS.TASK_DELETED,
      actor: DomainEventEmitter.buildActorFromRequest(req),
      data: {
        task_id: taskId,
        project_id: taskDetails.project_id,
        name: taskDetails.name,
        parent_task_id: taskDetails.parent_task_id ?? null,
      },
    });

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async getById(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT get_task_form_view_model($1, $2, $3, $4) AS view_model;`;
    const result = await db.query(q, [
      req.user?.id ?? null,
      req.user?.team_id ?? null,
      req.query.task_id ?? null,
      (req.query.project_id as string) || null,
    ]);
    const [data] = result.rows;

    const default_model = {
      task: {},
      priorities: [],
      projects: [],
      statuses: [],
      team_members: [],
      custom_columns: [],
    };

    const task = data.view_model.task || null;

    if (!task)
      return res.status(200).send(new ServerResponse(true, default_model));

    if (data.view_model && task) {
      task.assignees.map((a: any) => {
        a.color_code = getColor(a.name);
        return a;
      });

      task.names = WorklenzControllerBase.createTagList(task.assignees);
      task.assignee_names = task.names;

      const planningResult = await db.query(
        "SELECT story_points, epic_id, release_id, is_blocked, issue_type FROM tasks WHERE id = $1;",
        [task.id]
      );
      task.story_points = planningResult.rows[0]?.story_points ?? null;
      task.epic_id = planningResult.rows[0]?.epic_id ?? null;
      task.release_id = planningResult.rows[0]?.release_id ?? null;
      task.is_blocked = planningResult.rows[0]?.is_blocked === true;
      task.issue_type = planningResult.rows[0]?.issue_type || "task";

      const totalMinutes = task.total_minutes;
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;

      task.total_hours = hours;
      task.total_minutes = minutes;
      task.assignees = (task.assignees || []).map((i: any) => i.team_member_id);

      task.timer_start_time = moment(task.timer_start_time).valueOf();

      task.status_color = task.status_color + TASK_STATUS_COLOR_ALPHA;
    }

    const projectId =
      ((req.query.project_id as string) || task?.project_id || null);
    const [customColumns, customColumnValues] = await Promise.all([
      TasksController.getTaskDrawerCustomColumns(projectId),
      TasksController.getTaskDrawerCustomColumnValues(task?.id || null, projectId),
    ]);

    data.view_model.custom_columns = customColumns;

    // `get_task_form_view_model` returns priorities as `{ id, name }` only. The drawer needs the numeric
    // `value` (and colors) to resolve `task.priority_id` for the collapsed Details chips on first render.
    const priorityRows = await db.query(
      "SELECT id, name, value FROM task_priorities ORDER BY value;"
    );
    data.view_model.priorities = priorityRows.rows.map((priority: any) => ({
      ...priority,
      color_code: PriorityColorCodes[priority.value] || PriorityColorCodes["0"],
      color_code_dark: PriorityColorCodesDark[priority.value] || PriorityColorCodesDark["0"],
    }));

    if (task) {
      task.custom_column_values = customColumnValues;
      if (projectId) {
        const projDates = await db.query(
          "SELECT start_date, end_date FROM projects WHERE id = $1 LIMIT 1;",
          [projectId]
        );
        task.project_start_date = projDates.rows[0]?.start_date ?? null;
        task.project_end_date = projDates.rows[0]?.end_date ?? null;
      }
    }

    for (const member of data.view_model?.team_members || []) {
      member.color_code = getColor(member.name);
    }

    const t = await getTaskCompleteInfo(task);
    const info = await TasksControllerV2.getTaskCompleteRatio(
      t.parent_task_id || t.id,
    );

    if (info) {
      t.complete_ratio = info.ratio;
      t.completed_count = info.total_completed;
      t.total_tasks_count = info.total_tasks;
    }

    // Ensure task drawer always receives the latest custom column values
    // even if helper transformations overwrite task properties.
    t.custom_column_values = customColumnValues;

    // TVR-13: parent of assigned-only subtask is viewable but not editable
    t.assignee_scope_readonly = await isAssigneeScopeReadonlyForTask(
      req.user?.id,
      t.id,
      req.user
    );

    await TasksController.attachChecklistProgressToTasks([t]);

    data.view_model.task = t;

    return res
      .status(200)
      .send(new ServerResponse(true, data.view_model || default_model));
  }

  @HandleExceptions()
  public static async createQuickTask(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT create_quick_task($1) AS task_id;`;
    req.body.reporter_id = req.user?.id ?? null;
    req.body.team_id = req.user?.team_id ?? null;
    req.body.total_minutes = toMinutes(
      req.body.total_hours,
      req.body.total_minutes,
    );
    const result = await db.query(q, [JSON.stringify(req.body)]);
    const [data] = result.rows;

    const createdTaskId = typeof data?.task_id === "string" ? data.task_id : data?.task_id?.id;
    if (req.user?.team_id && createdTaskId) {
      await DomainEventEmitter.emit({
        teamId: req.user.team_id,
        projectId: req.body.project_id ?? null,
        eventType: WEBHOOK_EVENTS.TASK_CREATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id: createdTaskId,
          name: req.body.name,
          project_id: req.body.project_id ?? null,
          parent_task_id: req.body.parent_task_id ?? null,
        },
      });
    }

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async createHomeTask(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT create_home_task($1);`;
    let endDate = req.body.end_date;
    switch (endDate) {
      case "Today":
        endDate = moment().format();
        break;
      case "Tomorrow":
        endDate = moment().add(1, "days").format();
        break;
      case "Next Week":
        endDate = moment().add(1, "weeks").endOf("isoWeek").format();
        break;
      case "Next Month":
        endDate = moment().add(1, "months").endOf("month").format();
        break;
      case "No Due Date":
        endDate = null;
        break;
      default:
        endDate = null;
    }
    req.body.end_date = endDate;
    req.body.reporter_id = req.user?.id ?? null;
    req.body.team_id = req.user?.team_id ?? null;
    const result = await db.query(q, [JSON.stringify(req.body)]);
    const [data] = result.rows;
    const homeTask = data?.create_home_task?.task;
    if (req.user?.team_id && homeTask?.id) {
      await DomainEventEmitter.emit({
        teamId: req.user.team_id,
        projectId: homeTask.project_id ?? req.body.project_id ?? null,
        eventType: WEBHOOK_EVENTS.TASK_CREATED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: { task: homeTask, parent_task_id: homeTask.parent_task_id ?? null },
      });
    }
    return res
      .status(200)
      .send(new ServerResponse(true, data.create_home_task.task));
  }

  @HandleExceptions()
  public static async bulkChangeStatus(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT bulk_change_tasks_status($1, $2) AS task;`;
    const taskIds: string[] = Array.isArray(req.body.tasks) ? req.body.tasks.map((t: any) => t?.id) : [];
    const result = await withStatusNotifications(req.user?.id as string, taskIds, client =>
      client.query(q, [JSON.stringify(req.body), req.user?.id]));
    const [data] = result.rows;

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
      false,
    );

    if (req.user?.team_id && Array.isArray(req.body.tasks)) {
      const failedIds = new Set(Array.isArray(data.task) ? data.task.map((t: any) => t.id) : []);
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || req.body.project_id || null;
      for (const task of req.body.tasks) {
        if (!task?.id || failedIds.has(task.id)) continue;
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_STATUS_CHANGED,
          actor,
          data: { task_id: task.id, project_id: projectId, status_id: req.body.status_id },
          changes: { status_id: { old: null, new: req.body.status_id } },
        });
      }
    }

    return res
      .status(200)
      .send(new ServerResponse(true, { failed_tasks: data.task }));
  }

  @HandleExceptions()
  public static async bulkChangePriority(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT bulk_change_tasks_priority($1, $2) AS task;`;
    const result = await db.query(q, [JSON.stringify(req.body), req.user?.id]);
    const [data] = result.rows;

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );

    if (req.user?.team_id && Array.isArray(req.body.tasks)) {
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || req.body.project_id || null;
      for (const task of req.body.tasks) {
        if (!task?.id) continue;
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor,
          data: { task_id: task.id, project_id: projectId, priority_id: req.body.priority_id },
          changes: { priority_id: { old: null, new: req.body.priority_id } },
        });
      }
    }

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async bulkChangePhase(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT bulk_change_tasks_phase($1, $2) AS task;`;
    const result = await db.query(q, [JSON.stringify(req.body), req.user?.id]);
    const [data] = result.rows;

    if (req.body.phase_id && req.body.phase_id !== UNMAPPED) {
      const taskIds = (req.body.tasks as Array<{ id: string }>).map(task => task.id);
      await advanceBacklogIssuesToTodo(taskIds);
    }

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );

    if (req.user?.team_id && Array.isArray(req.body.tasks)) {
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || req.body.project_id || null;
      for (const task of req.body.tasks) {
        if (!task?.id) continue;
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor,
          data: { task_id: task.id, project_id: projectId, phase_id: req.body.phase_id },
          changes: { phase_id: { old: null, new: req.body.phase_id } },
        });
      }
    }

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async bulkChangeStartDate(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT bulk_change_tasks_start_date($1, $2) AS result;`;
    const result = await db.query(q, [JSON.stringify(req.body), req.user?.id]);
    const [data] = result.rows;

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );

    if (req.user?.team_id && Array.isArray(req.body.tasks)) {
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || req.body.project_id || null;
      for (const task of req.body.tasks) {
        if (!task?.id) continue;
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor,
          data: { task_id: task.id, project_id: projectId, start_date: req.body.start_date ?? null },
          changes: { start_date: { old: null, new: req.body.start_date ?? null } },
        });
      }
    }

    return res
      .status(200)
      .send(new ServerResponse(true, data?.result || { updated_count: 0 }));
  }

  @HandleExceptions()
  public static async bulkDelete(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const taskIds = req.body.tasks.map((t: any) => t.id);

    // Step 1: fetch task details BEFORE deleting (task row won't exist after delete)
    const detailsQ = `
      SELECT t.id, t.name, t.project_id, t.parent_task_id, p.team_id
      FROM tasks t
      INNER JOIN projects p ON t.project_id = p.id
      WHERE t.id = ANY($1::uuid[]);
    `;
    const detailsResult = await db.query(detailsQ, [taskIds]);
    const taskDetailsList = detailsResult.rows;

    // Step 2: delete the tasks via Postgres function
    const bodyWithUser = {
      ...req.body,
      user_id: userId,
    };
    const q = `SELECT bulk_delete_tasks($1) AS task;`;
    await withBlockersRemoved(userId, taskIds, client => client.query(q, [JSON.stringify(bodyWithUser)]));

    // Step 3: write one activity log per task AFTER delete
    // task_id: undefined (NULL) so FK cascade cannot wipe these rows
    for (const task of taskDetailsList) {
      await insertToActivityLogs({
        task_id: undefined,
        team_id: task.team_id,
        project_id: task.project_id,
        attribute_type: IActivityLogAttributeTypes.NAME,
        user_id: userId,
        log_type: IActivityLogChangeType.DELETE,
        old_value: task.name,
        new_value: null,
      });
      await DomainEventEmitter.emit({
        teamId: task.team_id,
        projectId: task.project_id,
        eventType: WEBHOOK_EVENTS.TASK_DELETED,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        data: {
          task_id: task.id,
          project_id: task.project_id,
          name: task.name,
          parent_task_id: task.parent_task_id ?? null,
        },
      });
    }

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
      false,
    );
    return res.status(200).send(new ServerResponse(true, { deleted_tasks: taskIds }));
  }

  @HandleExceptions()
  public static async bulkArchive(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const archived = req.query.type === "archive";
    const tasks = req.body.tasks.map((t: any) => t.id);
    // Selected tasks and all their descendants; only rows whose `archived` value changes.
    const q = `
      WITH RECURSIVE selected_and_descendants AS (
        SELECT id FROM tasks WHERE id = ANY($1::UUID[])
        UNION
        SELECT t.id
        FROM tasks t
               INNER JOIN selected_and_descendants sd ON t.parent_task_id = sd.id
      )
      UPDATE tasks
      SET archived = $2
      WHERE id IN (SELECT id FROM selected_and_descendants)
        AND archived IS DISTINCT FROM $2
      RETURNING id, project_id, parent_task_id;
    `;
    const changed = await db.query(q, [tasks, archived]);
    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );
    if (req.user?.team_id) {
      await DomainEventEmitter.emitTaskArchiveChanges({
        teamId: req.user.team_id,
        actor: DomainEventEmitter.buildActorFromRequest(req),
        tasks: changed.rows,
        archived,
      });
    }
    return res.status(200).send(new ServerResponse(true, tasks));
  }

  @HandleExceptions()
  public static async bulkAssignMe(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    req.body.team_id = req.user?.team_id;
    req.body.user_id = req.user?.id;

    const [task] = req.body.tasks || [];

    const q = `SELECT bulk_assign_to_me($1) AS task;`;
    await db.query(q, [JSON.stringify(req.body)]);

    const assignees = await getAssignees(task.id);
    const members = await getTeamMembers(req.body.team_id);
    // for inline display
    const names = WorklenzControllerBase.createTagList(assignees);

    const data = { id: task.id, members, assignees, names };

    const activityLog: IActivityLog = {
      task_id: task.id,
      attribute_type: "assignee",
      user_id: req.user?.id,
      log_type: "assign",
      old_value: null,
      new_value: req.user?.id,
      next_string: req.user?.name,
    };

    insertToActivityLogs(activityLog);

    const tasksList = Array.isArray(req.body.tasks) ? req.body.tasks : [];
    if (req.user?.team_id && tasksList.length > 0) {
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || null;
      for (const t of tasksList) {
        if (!t?.id) continue;
        const tAssignees = t.id === task.id ? assignees : await getAssignees(t.id);
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_ASSIGNED,
          actor,
          data: { task_id: t.id, assignees: tAssignees },
        });
      }
    }

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async bulkAssignLabel(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    if (req.body.text) {
      const q0 = `SELECT bulk_assign_or_create_label($1) AS label;`;

      req.body.team_id = req.user?.team_id;
      req.body.color = getRandomColorCode();

      await db.query(q0, [JSON.stringify(req.body)]);
    } else {
      const q = `SELECT bulk_assign_label($1, $2) AS task;`;
      await db.query(q, [JSON.stringify(req.body), req.user?.id as string]);
    }

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );
    if (req.user?.team_id && Array.isArray(req.body.tasks)) {
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || req.body.project_id || null;
      for (const task of req.body.tasks) {
        if (!task?.id) continue;
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor,
          data: { task_id: task.id, project_id: projectId, label_id: req.body.label_id ?? null },
        });
      }
    }
    return res.status(200).send(new ServerResponse(true, null));
  }

  @HandleExceptions()
  public static async bulkAssignMembers(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const { tasks, members, project_id } = req.body;
    try {
      const taskIds: string[] = tasks.map((task: any) => task?.id).filter(Boolean);
      await withAssignmentNotifications(req.user?.id as string, taskIds, async () => {
        for (const task of tasks) {
          for (const member of members) {
            await TasksController.createTaskBulkAssignees(
              member.id,
              project_id,
              task.id,
              req.user?.id as string,
            );
          }
          if (req.user?.team_id && task?.id) {
            await DomainEventEmitter.emit({
              teamId: req.user.team_id,
              projectId: project_id ?? null,
              eventType: WEBHOOK_EVENTS.TASK_ASSIGNED,
              actor: DomainEventEmitter.buildActorFromRequest(req),
              data: { task_id: task.id, project_id, added_member_ids: members.map((m: any) => m.id) },
            });
          }
        }
      });
      TasksController.notifyProjectUpdates(
        req.user?.socket_id as string,
        project_id as string,
      );
      return res.status(200).send(new ServerResponse(true, null));
    } catch (error) {
      return res
        .status(500)
        .send(new ServerResponse(false, "An error occurred"));
    }
  }

  public static async createTaskAssignee(
    memberId: string,
    projectId: string,
    taskId: string,
    userId: string,
  ) {
    const q = `SELECT create_task_assignee($1,$2,$3,$4)`;
    const result = await db.query(q, [memberId, projectId, taskId, userId]);
    return result.rows;
  }

  public static async createTaskBulkAssignees(
    memberId: string,
    projectId: string,
    taskId: string,
    userId: string,
  ) {
    const q = `SELECT create_bulk_task_assignees($1,$2,$3,$4)`;
    const result = await db.query(q, [memberId, projectId, taskId, userId]);
    return result.rows;
  }

  @HandleExceptions()
  public static async getProjectTaskAssignees(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `
      SELECT DISTINCT project_members.team_member_id AS id,
             tmiv.name,
             tmiv.email,
             tmiv.avatar_url
      FROM project_members
             LEFT JOIN team_member_info_view tmiv ON project_members.team_member_id = tmiv.team_member_id
      WHERE project_id = $1
        AND EXISTS(SELECT 1 FROM tasks_assignees WHERE project_member_id = project_members.id)
        AND NOT EXISTS(
          -- Exclude members who are ONLY guests (only have GUEST access, no other access)
          SELECT 1
          FROM project_members pm_guest
          WHERE pm_guest.team_member_id = project_members.team_member_id
            AND pm_guest.project_access_level_id = (
                SELECT id FROM project_access_levels WHERE key = 'GUEST'
            )
            AND NOT EXISTS(
                SELECT 1
                FROM project_members pm_non_guest
                WHERE pm_non_guest.team_member_id = project_members.team_member_id
                  AND pm_non_guest.project_access_level_id != (
                      SELECT id FROM project_access_levels WHERE key = 'GUEST'
                  )
            )
        );
    `;
    const result = await db.query(q, [req.params.id]);

    for (const member of result.rows) {
      member.color_code = getColor(member.name);
    }

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async bulkChangeDueDate(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse,
  ): Promise<IWorkLenzResponse> {
    const q = `SELECT bulk_change_tasks_due_date($1, $2) AS result;`;
    const result = await db.query(q, [JSON.stringify(req.body), req.user?.id]);
    const [data] = result.rows;

    TasksController.notifyProjectUpdates(
      req.user?.socket_id as string,
      req.query.project as string,
    );

    if (req.user?.team_id && Array.isArray(req.body.tasks)) {
      const actor = DomainEventEmitter.buildActorFromRequest(req);
      const projectId = (req.query.project as string) || req.body.project_id || null;
      for (const task of req.body.tasks) {
        if (!task?.id) continue;
        await DomainEventEmitter.emit({
          teamId: req.user.team_id,
          projectId,
          eventType: WEBHOOK_EVENTS.TASK_UPDATED,
          actor,
          data: { task_id: task.id, project_id: projectId, end_date: req.body.end_date ?? null },
          changes: { end_date: { old: null, new: req.body.end_date ?? null } },
        });
      }
    }

    return res
      .status(200)
      .send(new ServerResponse(true, data?.result || { updated_count: 0 }));
  }
}
