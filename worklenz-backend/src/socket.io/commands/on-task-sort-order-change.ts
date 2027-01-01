import {Server, Socket} from "socket.io";
import db from "../../config/db";
import {SocketEvents} from "../events";
import {getLoggedInUserIdFromSocket, log_error, notifyProjectUpdates} from "../util";
import { withStatusNotifications } from "../../services/notifications/task-event-notifications.service";
import {logPhaseChange, logPriorityChange, logStatusChange} from "../../services/activity-logs/activity-logs.service";
import {GroupBy} from "../../controllers/tasks-controller-base";
import {UNMAPPED} from "../../shared/constants";
import TasksControllerV2 from "../../controllers/tasks-controller-v2";
import { verifyNonGuestProjectAccessSocket, logUnauthorizedSocketAccess } from "../authorization";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import { canUserEditTask, isAssigneeScopeEditRestrictedForTask } from "../../shared/assignee-task-scope";
import { ISocketSession } from "../../interfaces/socket-session";
import { IPassportSession } from "../../interfaces/passport-session";

interface ChangeRequest {
  from_index: number; // from sort_order
  to_index: number; // to sort_order
  project_id: string;
  from_group: string | null;
  to_group: string | null;
  group_by: string;
  to_last_index: boolean;
  task: {
    id: string;
    project_id: string;
    status: string;
    priority: string;
  };
  team_id: string;
  // New simplified approach
  task_updates?: Array<{
    task_id: string;
    sort_order: number;
    status_id?: string;
    priority_id?: string | null;
    phase_id?: string;
  }>;
}

interface Config {
  from_index: number;
  to_index: number;
  task_id: string;
  from_group: string | null;
  to_group: string | null;
  project_id: string;
  group_by: string;
  to_last_index: boolean;
}

async function emitSortOrderChange(data: ChangeRequest, socket: Socket) {
  // Determine which sort column to use based on group_by
  let sortColumn = "sort_order";
  switch (data.group_by) {
    case "status":
      sortColumn = "status_sort_order";
      break;
    case "priority":
      sortColumn = "priority_sort_order";
      break;
    case "phase":
      sortColumn = "phase_sort_order";
      break;
    default:
      sortColumn = "sort_order";
  }

  const q = `
    SELECT id, sort_order, ${sortColumn} as current_sort_order, completed_at
    FROM tasks
    WHERE project_id = $1
    ORDER BY ${sortColumn};
  `;
  const tasks = await db.query(q, [data.project_id]);
  socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), tasks.rows);
}

// The "No priority" group is addressed by the UNMAPPED key; the database stores NULL
function normalizeNoPriorityGroup(data: ChangeRequest) {
  if (data.group_by !== GroupBy.PRIORITY) return;
  if (data.to_group === UNMAPPED) data.to_group = null;
  if (data.from_group === UNMAPPED) data.from_group = null;
  for (const update of data.task_updates || []) {
    if (update.priority_id === UNMAPPED) update.priority_id = null;
  }
}

function updateUnmappedStatus(config: Config) {
  if (config.to_group === UNMAPPED)
    config.to_group = null;
  if (config.from_group === UNMAPPED)
    config.from_group = null;
}

export async function on_task_sort_order_change(_io: Server, socket: Socket, data: ChangeRequest) {
  try {
    if (!(await verifyNonGuestProjectAccessSocket(socket, data.project_id, PROJECT_ROLE_PERMISSIONS.EDIT_TASKS))) {
      logUnauthorizedSocketAccess(socket, "TASK_SORT_ORDER_CHANGE", "project", data.project_id);
      return;
    }

    const userId = getLoggedInUserIdFromSocket(socket);
    if (data.task?.id && await isAssigneeScopeEditRestrictedForTask(userId, data.task.id)) {
      return;
    }

    normalizeNoPriorityGroup(data);

    // New simplified approach - use bulk updates if provided
    if (data.task_updates && data.task_updates.length > 0) {
      // Every task named in the bulk payload must be individually editable —
      // the array can carry task IDs beyond the single dragged task, so
      // checking only data.task.id above is not enough (TVR-13).
      const { session } = socket.request as ISocketSession;
      const sessionUser = session?.passport?.user as IPassportSession | undefined;
      for (const update of data.task_updates) {
        const mayEdit = await canUserEditTask(userId, update.task_id, sessionUser);
        if (!mayEdit) {
          logUnauthorizedSocketAccess(socket, "TASK_SORT_ORDER_CHANGE", "task", update.task_id);
          return;
        }
      }

      // Check dependencies for status changes
      if (data.group_by === GroupBy.STATUS && data.to_group) {
        const canContinue = await TasksControllerV2.checkForCompletedDependencies(data.task.id, data.to_group);
        if (!canContinue) {
          return socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), {
            completed_deps: canContinue
          });
        }
      }

      // Use the simple bulk update function with group_by parameter
      const q = `SELECT update_task_sort_orders_bulk($1, $2);`;
      const params = [JSON.stringify(data.task_updates), data.group_by || "status"];
      const toStatusId = data.group_by === GroupBy.STATUS ? data.to_group : null;
      // Every grouping goes through here: it locks the tasks in id order, while the function
      // updates them in list order and could otherwise deadlock with a dependency change.
      await withStatusNotifications(userId as string, data.task_updates.map(u => u.task_id), async client => {
        await client.query(q, params);
        if (toStatusId) {
          await client.query("SELECT handle_on_task_status_change($1, $2, $3);", [userId, data.task.id, toStatusId]);
        }
      });
      await emitSortOrderChange(data, socket);
    } else {
      // Fallback to old complex method
      const q = `SELECT handle_task_list_sort_order_change($1);`;

      const config: Config = {
        from_index: data.from_index,
        to_index: data.to_index,
        task_id: data.task.id,
        from_group: data.from_group,
        to_group: data.to_group,
        project_id: data.project_id,
        group_by: data.group_by,
        to_last_index: Boolean(data.to_last_index)
      };

      if ((config.group_by === GroupBy.STATUS) && config.to_group) {
        const canContinue = await TasksControllerV2.checkForCompletedDependencies(config.task_id, config?.to_group);
        if (!canContinue) {
          return socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), {
            completed_deps: canContinue
          });
        }

      }

      if (config.group_by === GroupBy.PHASE) {
        updateUnmappedStatus(config);
      }

      if (config.group_by === GroupBy.STATUS && config.to_group) {
        const toStatusId = config.to_group;
        await withStatusNotifications(userId as string, [config.task_id], async client => {
          await client.query("SELECT handle_on_task_status_change($1, $2, $3);", [userId, config.task_id, toStatusId]);
          await client.query(q, [JSON.stringify(config)]);
        });
      } else {
        await db.query(q, [JSON.stringify(config)]);
      }
      await emitSortOrderChange(data, socket);
    }

    if (data.group_by === GroupBy.PHASE) {
      void logPhaseChange({
        task_id: data.task.id,
        socket,
        new_value: data.to_group,
        old_value: data.from_group
      });
    }

    if (data.group_by === GroupBy.STATUS) {
      void logStatusChange({
        task_id: data.task.id,
        socket,
        new_value: data.to_group,
        old_value: data.from_group
      });
    }

    if (data.group_by === GroupBy.PRIORITY) {
      void logPriorityChange({
        task_id: data.task.id,
        socket,
        new_value: data.to_group,
        old_value: data.from_group
      });
    }

    void notifyProjectUpdates(socket, data.task.id);
    return;
  } catch (error) {
    log_error(error);
  }

  socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), []);
}
