import { PoolClient } from "pg";

import db from "../../config/db";
import { buildTaskVisibleToUserSql } from "../../shared/assignee-task-scope";
import { log_error, sanitizePlainText } from "../../shared/utils";
import { ICreateNotificationRequest } from "./interfaces";
import { NotificationTypes } from "./notification-types";
import { NotificationsService } from "./notifications.service";

/**
 * The in-app (bell) notifications for task events: status changes, blockers, assignments and
 * comments. Every write path of one of these events goes through here, so that the recipients are
 * the same wherever the change is made. The actor never receives a row, and neither does anyone
 * who is inactive. Those not addressed directly (assigners, thread participants) must also be able
 * to open the task. Nothing here sends email.
 */

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };
type Push = () => void;

interface IMember {
  user_id: string;
  team_id: string;
}

interface ITaskContext {
  task_id: string;
  task_name: string;
  project_id: string;
  team_id: string;
}

interface IAssignedTask extends ITaskContext {
  members: IMember[];
}

/**
 * The same rule as the completion guard (checkForCompletedDependencies): a blocker is open unless
 * its status category is done or cancelled.
 */
const isOpenSql = (task: string) => `(${task}.status_id IS NOT NULL AND NOT EXISTS (
  SELECT 1
  FROM task_statuses open_ts
  INNER JOIN sys_task_status_categories open_c ON open_c.id = open_ts.category_id
  WHERE open_ts.id = ${task}.status_id
    AND open_ts.project_id = ${task}.project_id
    AND (open_c.is_done IS TRUE OR open_c.is_cancelled IS TRUE)))`;

const unique = <T>(values: T[]): T[] => [...new Set(values)];

async function getUserName(queryable: Queryable, userId: string): Promise<string> {
  const result = await queryable.query("SELECT name FROM users WHERE id = $1;", [userId]);
  return sanitizePlainText(result.rows[0]?.name || "");
}

/** SQL boolean: the team member `tm` and their user `u` are active. */
const ACTIVE_MEMBER_SQL = "tm.active IS NOT FALSE AND u.is_deleted IS NOT TRUE";

/**
 * SQL boolean: the team member `tm` can open the project `p`, by the rule of
 * userHasProjectAccessInTeam: a team owner or admin, or a current member of the project.
 */
const PROJECT_ACCESS_SQL = `(is_owner(tm.user_id, p.team_id) OR is_admin(tm.user_id, p.team_id)
  OR is_member_of_project(p.id, tm.user_id, p.team_id))`;

/** The tasks with their active assignees. */
async function getTasks(queryable: Queryable, taskIds: string[]): Promise<Map<string, IAssignedTask>> {
  const tasks = new Map<string, IAssignedTask>();
  if (!taskIds.length) return tasks;
  // Assignees are project members: removing one from the project removes the assignment.
  const result = await queryable.query(
    `SELECT t.id AS task_id, t.name AS task_name, t.project_id, p.team_id, assignee.user_id
     FROM tasks t
     INNER JOIN projects p ON p.id = t.project_id
     LEFT JOIN (
       SELECT ta.task_id, tm.user_id
       FROM tasks_assignees ta
       INNER JOIN team_members tm ON tm.id = ta.team_member_id
       INNER JOIN users u ON u.id = tm.user_id
       WHERE ta.task_id = ANY($1::uuid[]) AND ${ACTIVE_MEMBER_SQL}
     ) assignee ON assignee.task_id = t.id
     WHERE t.id = ANY($1::uuid[]);`,
    [taskIds]
  );
  for (const { user_id, ...context } of result.rows) {
    const task = tasks.get(context.task_id) ?? { ...context, members: [] };
    if (user_id) task.members.push({ user_id, team_id: context.team_id });
    tasks.set(context.task_id, task);
  }
  return tasks;
}

/**
 * The recipients of a status change for each of the tasks: the assignees and, where asked for,
 * those who assigned somebody to the task (tasks_assignees.assigned_by) and can still open it.
 */
async function getTransitionRecipients(
  queryable: Queryable,
  taskIds: string[],
  withAssignerTaskIds: string[]
): Promise<Map<string, IMember[]>> {
  const result = await queryable.query(
    `SELECT ta.task_id, tm.user_id, tm.team_id
     FROM tasks_assignees ta
     INNER JOIN team_members tm ON tm.id = ta.team_member_id
     INNER JOIN users u ON u.id = tm.user_id
     WHERE ta.task_id = ANY($1::uuid[]) AND ${ACTIVE_MEMBER_SQL}
     UNION
     SELECT t.id, tm.user_id, tm.team_id
     FROM tasks_assignees ta
     INNER JOIN tasks t ON t.id = ta.task_id
     INNER JOIN projects p ON p.id = t.project_id
     INNER JOIN team_members tm ON tm.user_id = ta.assigned_by AND tm.team_id = p.team_id
     INNER JOIN users u ON u.id = tm.user_id
     WHERE ta.task_id = ANY($2::uuid[]) AND ${ACTIVE_MEMBER_SQL} AND ${PROJECT_ACCESS_SQL}
       AND ${buildTaskVisibleToUserSql("t.id", "u.id")};`,
    [taskIds, withAssignerTaskIds]
  );
  const recipients = new Map<string, IMember[]>();
  for (const row of result.rows) {
    recipients.set(row.task_id, [...(recipients.get(row.task_id) ?? []), row]);
  }
  return recipients;
}

/**
 * The active ones of the given people in the task's team, and with `mustOpenTask` only those who
 * can open it. Someone addressed directly (mentioned, or assigned a comment) is a recipient
 * regardless, as the mention email and picker reach any team member.
 */
async function getRecipients(
  queryable: Queryable,
  taskId: string,
  by: "user_id" | "id",
  ids: string[],
  { mustOpenTask = false }: { mustOpenTask?: boolean } = {}
): Promise<IMember[]> {
  if (!ids.length) return [];
  const result = await queryable.query(
    `SELECT tm.user_id, tm.team_id
     FROM tasks t
     INNER JOIN projects p ON p.id = t.project_id
     INNER JOIN team_members tm ON tm.team_id = p.team_id AND tm.${by} = ANY($2::uuid[])
     INNER JOIN users u ON u.id = tm.user_id
     WHERE t.id = $1 AND ${ACTIVE_MEMBER_SQL}
       AND ${mustOpenTask ? `${PROJECT_ACCESS_SQL} AND ${buildTaskVisibleToUserSql("t.id", "u.id")}` : "TRUE"};`,
    [taskId, ids]
  );
  return result.rows;
}

/** Writes one row per distinct recipient, skipping the actor. */
async function insertRows(
  queryable: Queryable,
  actorId: string,
  members: IMember[],
  notification: Omit<ICreateNotificationRequest, "userId" | "teamId">
): Promise<Push[]> {
  const pushes: Push[] = [];
  const seen = new Set<string>([actorId]);
  for (const member of members) {
    if (seen.has(member.user_id)) continue;
    seen.add(member.user_id);
    pushes.push(
      await NotificationsService.insertNotification(
        { ...notification, userId: member.user_id, teamId: member.team_id },
        queryable
      )
    );
  }
  return pushes;
}

export function publishNotifications(pushes: Push[]): void {
  for (const push of pushes) {
    try {
      push();
    } catch (error) {
      log_error(error);
    }
  }
}

/**
 * Runs notification statements inside the caller's transaction without letting their failure
 * undo the change that is being notified.
 */
async function inSavepoint(client: Queryable, work: () => Promise<Push[]>): Promise<Push[]> {
  await client.query("SAVEPOINT task_event_notifications");
  try {
    const pushes = await work();
    await client.query("RELEASE SAVEPOINT task_event_notifications");
    return pushes;
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT task_event_notifications");
    log_error(error);
    return [];
  }
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Locks the tasks an operation changes, and the tasks depending on them, which it may write a
 * notification about, in one pass in id order. Every operation here does this before anything
 * else, so that two of them cannot wait for each other's task rows. A dependant gets only what
 * the foreign key of its notification rows takes: a stronger lock would make a completion wait
 * for writers that update tasks in their own order, such as a bulk priority change, and deadlock.
 * The exception is a dependant that is also an ancestor of a changing task: the progress triggers
 * update it during the change, so it is locked like that from the start.
 */
export async function lockTasksAndDependants(
  client: Queryable,
  taskIds: string[],
  strength: "NO KEY UPDATE" | "UPDATE" = "NO KEY UPDATE"
): Promise<Array<{ id: string; status_id: string | null }>> {
  const found = await client.query(
    `WITH RECURSIVE ancestors AS (
       SELECT parent_task_id AS id FROM tasks WHERE id = ANY($1::uuid[]) AND parent_task_id IS NOT NULL
       UNION
       SELECT t.parent_task_id FROM tasks t INNER JOIN ancestors a ON t.id = a.id
       WHERE t.parent_task_id IS NOT NULL
     )
     SELECT id, id = ANY($1::uuid[]) AS is_changing, id IN (SELECT id FROM ancestors) AS is_ancestor
     FROM tasks
     WHERE id IN (
       SELECT UNNEST($1::uuid[])
       UNION
       SELECT task_id FROM task_dependencies WHERE related_task_id = ANY($1::uuid[]))
     ORDER BY id;`,
    [taskIds]
  );
  // A statement locks all its rows with one strength: neighbours sharing one are locked together.
  const runs: Array<{ strength: string; ids: string[] }> = [];
  for (const row of found.rows) {
    const needed = row.is_changing ? strength : row.is_ancestor ? "NO KEY UPDATE" : "KEY SHARE";
    const last = runs[runs.length - 1];
    if (last?.strength === needed) last.ids.push(row.id);
    else runs.push({ strength: needed, ids: [row.id] });
  }
  const locked: Array<{ id: string; status_id: string | null }> = [];
  for (const run of runs) {
    const result = await client.query(
      `SELECT id, status_id FROM tasks WHERE id = ANY($1::uuid[]) ORDER BY id FOR ${run.strength};`,
      [run.ids]
    );
    locked.push(...result.rows);
  }
  return locked;
}

/**
 * Serializes the blocker checks of one blocked task, so that two blockers completed at the same
 * time cannot each still see the other one open. Taken after lockTasksAndDependants.
 */
async function lockBlockedTasks(client: Queryable, taskIds: string[]): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('task_blockers'), hashtext(sorted.id))
     FROM (SELECT ids.id FROM UNNEST($1::text[]) AS ids(id) ORDER BY ids.id) AS sorted;`,
    [taskIds]
  );
}

/** The tasks and their subtasks, which a deletion takes along. */
async function getWithSubtasks(client: Queryable, taskIds: string[]): Promise<string[]> {
  const result = await client.query(
    `WITH RECURSIVE removed AS (
       SELECT id FROM tasks WHERE id = ANY($1::uuid[])
       UNION
       SELECT child.id FROM tasks child INNER JOIN removed r ON child.parent_task_id = r.id
     )
     SELECT id FROM removed;`,
    [taskIds]
  );
  return result.rows.map(row => row.id as string);
}

/** Those of the tasks that have at least one open blocker. */
async function getBlockedTaskIds(queryable: Queryable, taskIds: string[]): Promise<Set<string>> {
  const result = await queryable.query(
    `SELECT DISTINCT td.task_id
     FROM task_dependencies td
     INNER JOIN tasks b ON b.id = td.related_task_id
     WHERE td.task_id = ANY($1::uuid[]) AND ${isOpenSql("b")};`,
    [taskIds]
  );
  return new Set(result.rows.map(row => row.task_id as string));
}

/** TASK_BLOCKED for the assignees of each task, naming the blocker it is mapped to. */
async function insertBlocked(queryable: Queryable, actorId: string, blocked: Map<string, string>): Promise<Push[]> {
  const tasks = await getTasks(queryable, [...blocked.keys()]);
  const pushes: Push[] = [];
  for (const task of tasks.values()) {
    const name = sanitizePlainText(task.task_name);
    const blocker = sanitizePlainText(blocked.get(task.task_id) as string);
    pushes.push(...await insertRows(queryable, actorId, task.members, {
      taskId: task.task_id,
      projectId: task.project_id,
      message: `<b>${name}</b> is blocked by <b>${blocker}</b>`,
      messageKey: "notifications.taskBlocked",
      messageParams: { task: name, blocker },
      notificationTypeKey: NotificationTypes.TASK_BLOCKED,
    }));
  }
  return pushes;
}

async function insertUnblocked(queryable: Queryable, actorId: string, taskIds: string[]): Promise<Push[]> {
  const tasks = await getTasks(queryable, taskIds);
  const pushes: Push[] = [];
  for (const task of tasks.values()) {
    const name = sanitizePlainText(task.task_name);
    pushes.push(...await insertRows(queryable, actorId, task.members, {
      taskId: task.task_id,
      projectId: task.project_id,
      message: `<b>${name}</b> is no longer blocked`,
      messageKey: "notifications.taskUnblocked",
      messageParams: { task: name },
      notificationTypeKey: NotificationTypes.TASK_UNBLOCKED,
    }));
  }
  return pushes;
}

/**
 * Locks the tasks and returns their statuses, so that the change made next is seen by exactly one
 * of several concurrent writers (the board sends both a status and a sort order event).
 */
async function lockTaskStatuses(client: Queryable, taskIds: string[]): Promise<Map<string, string | null>> {
  const changing = new Set(taskIds.filter(Boolean));
  const rows = await lockTasksAndDependants(client, [...changing]);
  return new Map(rows.filter(row => changing.has(row.id)).map(row => [row.id, row.status_id]));
}

/**
 * Writes TASK_TRANSITION, TASK_BLOCKED and TASK_UNBLOCKED rows for the tasks whose status differs
 * from `before`. Call inside the transaction that changed them, and publish after its commit.
 */
export async function recordStatusChanges(
  client: Queryable,
  actorId: string,
  before: Map<string, string | null>
): Promise<Push[]> {
  if (!before.size) return [];
  return inSavepoint(client, async () => {
    const changes = await client.query(
      `SELECT t.id AS task_id, t.name AS task_name, t.project_id, p.team_id, t.status_id,
              old_s.name AS from_name, new_s.name AS to_name,
              COALESCE(old_c.is_done OR old_c.is_cancelled, FALSE) AS was_closed,
              COALESCE(new_c.is_done OR new_c.is_cancelled, FALSE) AS is_closed,
              COALESCE((new_c.is_doing OR new_c.is_done) AND NOT new_c.is_cancelled, FALSE) AS notifies_assigners
       FROM UNNEST($1::uuid[], $2::uuid[]) AS previous(task_id, status_id)
       INNER JOIN tasks t ON t.id = previous.task_id AND t.status_id IS DISTINCT FROM previous.status_id
       INNER JOIN projects p ON p.id = t.project_id
       LEFT JOIN task_statuses old_s ON old_s.id = previous.status_id
       LEFT JOIN sys_task_status_categories old_c ON old_c.id = old_s.category_id
       INNER JOIN task_statuses new_s ON new_s.id = t.status_id
       INNER JOIN sys_task_status_categories new_c ON new_c.id = new_s.category_id
       ORDER BY t.id;`,
      [[...before.keys()], [...before.values()]]
    );
    if (!changes.rows.length) return [];

    const actorName = await getUserName(client, actorId);
    const recipients = await getTransitionRecipients(
      client,
      changes.rows.map(change => change.task_id),
      changes.rows.filter(change => change.notifies_assigners).map(change => change.task_id)
    );
    const pushes: Push[] = [];

    for (const change of changes.rows) {
      const task = sanitizePlainText(change.task_name);
      const from = sanitizePlainText(change.from_name || "");
      const to = sanitizePlainText(change.to_name || "");
      pushes.push(...await insertRows(client, actorId, recipients.get(change.task_id) ?? [], {
        taskId: change.task_id,
        projectId: change.project_id,
        message: `<b>${actorName}</b> moved <b>${task}</b> from <b>${from}</b> to <b>${to}</b>`,
        messageKey: "notifications.taskStatusChanged",
        // status_id lets the "marked as done" subscriber notification recognize this move.
        messageParams: { user: actorName, task, from, to, status_id: change.status_id },
        notificationTypeKey: NotificationTypes.TASK_TRANSITION,
      }));
    }

    const reopened = changes.rows.filter(change => change.was_closed && !change.is_closed);
    const completed = changes.rows.filter(change => !change.was_closed && change.is_closed);
    const blockers = [...reopened, ...completed];
    if (!blockers.length) return pushes;

    const dependencies = await client.query(
      "SELECT task_id, related_task_id FROM task_dependencies WHERE related_task_id = ANY($1::uuid[]);",
      [blockers.map(change => change.task_id)]
    );
    const dependentIds = unique<string>(dependencies.rows.map(row => row.task_id));
    await lockBlockedTasks(client, dependentIds);
    const stillBlocked = await getBlockedTaskIds(client, dependentIds);

    const nowBlocked = new Map<string, string>();
    const nowUnblocked: string[] = [];
    for (const dependentId of dependentIds) {
      const blockerIds = dependencies.rows
        .filter(row => row.task_id === dependentId)
        .map(row => row.related_task_id);
      const reopenedBlocker = reopened.find(change => blockerIds.includes(change.task_id));
      if (reopenedBlocker) {
        nowBlocked.set(dependentId, reopenedBlocker.task_name);
      } else if (!stillBlocked.has(dependentId)) {
        nowUnblocked.push(dependentId);
      }
    }
    pushes.push(...await insertBlocked(client, actorId, nowBlocked));
    pushes.push(...await insertUnblocked(client, actorId, nowUnblocked));
    return pushes;
  });
}

/** Runs a write that may change the status of the given tasks, and notifies what it changed. */
export async function withStatusNotifications<T>(
  actorId: string,
  taskIds: string[],
  write: (client: PoolClient) => Promise<T>
): Promise<T> {
  const { result, pushes } = await inTransaction(async client => {
    const before = await lockTaskStatuses(client, taskIds);
    const written = await write(client);
    return { result: written, pushes: await recordStatusChanges(client, actorId, before) };
  });
  publishNotifications(pushes);
  return result;
}

/** Runs a write that adds a dependency; an open blocker notifies the assignees of the blocked task. */
export async function withBlockerAdded<T>(
  actorId: string,
  taskId: string,
  blockerId: string,
  write: (client: PoolClient) => Promise<T>
): Promise<T> {
  const { result, pushes } = await inTransaction(async client => {
    // Also waits for a status change of the blocker that has not committed yet.
    await lockTasksAndDependants(client, [taskId, blockerId]);
    await lockBlockedTasks(client, [taskId]);
    const written = await write(client);
    const notified = await inSavepoint(client, async () => {
      const blocker = await client.query(
        `SELECT b.name FROM tasks b WHERE b.id = $1 AND ${isOpenSql("b")};`,
        [blockerId]
      );
      return blocker.rows.length
        ? insertBlocked(client, actorId, new Map([[taskId, blocker.rows[0].name]]))
        : [];
    });
    return { result: written, pushes: notified };
  });
  publishNotifications(pushes);
  return result;
}

/**
 * Runs a write that removes dependencies or deletes tasks. A blocked task that had an open blocker
 * among `blockerIds` (or their subtasks, which a deletion takes along) and has none left afterwards
 * is reported as unblocked.
 */
export async function withBlockersRemoved<T>(
  actorId: string,
  blockerIds: string[],
  write: (client: PoolClient) => Promise<T>,
  options: { blockedTaskId?: string } = {}
): Promise<T> {
  const { result, pushes } = await inTransaction(async client => {
    const ids = unique(blockerIds.filter(Boolean));
    // A removed dependency (blockedTaskId) deletes no task, but touches both of its tasks.
    const removedIds = options.blockedTaskId ? ids : await getWithSubtasks(client, ids);
    if (options.blockedTaskId) await lockTasksAndDependants(client, [options.blockedTaskId, ...ids]);
    else await lockTasksAndDependants(client, removedIds, "UPDATE");
    const affected = await client.query(
      `SELECT DISTINCT td.task_id
       FROM task_dependencies td
       INNER JOIN tasks b ON b.id = td.related_task_id
       WHERE td.related_task_id = ANY($1::uuid[])
         AND ${isOpenSql("b")}
         AND CASE WHEN $2::uuid IS NULL THEN td.task_id <> ALL($1::uuid[]) ELSE td.task_id = $2::uuid END;`,
      [removedIds, options.blockedTaskId ?? null]
    );
    const dependentIds: string[] = affected.rows.map(row => row.task_id);
    await lockBlockedTasks(client, dependentIds);
    const written = await write(client);
    const notified = await inSavepoint(client, async () => {
      const stillBlocked = await getBlockedTaskIds(client, dependentIds);
      return insertUnblocked(client, actorId, dependentIds.filter(id => !stillBlocked.has(id)));
    });
    return { result: written, pushes: notified };
  });
  publishNotifications(pushes);
  return result;
}

/** TASK_ASSIGNMENT for the newly assigned people of each task. */
async function insertAssigned(
  queryable: Queryable,
  actorId: string,
  added: Array<IMember & { task_id: string }>
): Promise<Push[]> {
  if (!added.length) return [];
  const actorName = await getUserName(queryable, actorId);
  const tasks = await getTasks(queryable, unique(added.map(row => row.task_id)));
  const pushes: Push[] = [];
  for (const task of tasks.values()) {
    const name = sanitizePlainText(task.task_name);
    const members = added.filter(row => row.task_id === task.task_id);
    pushes.push(...await insertRows(queryable, actorId, members, {
      taskId: task.task_id,
      projectId: task.project_id,
      message: `<b>${actorName}</b> has assigned you to <b>${name}</b>`,
      messageKey: "notifications.taskAssigned",
      messageParams: { reporter: actorName, task: name },
      notificationTypeKey: NotificationTypes.TASK_ASSIGNMENT,
    }));
  }
  return pushes;
}

/**
 * For paths that assign people without going through the task update email queue: runs the write,
 * then writes one TASK_ASSIGNMENT row for every user and task that was not assigned before it.
 */
export async function withAssignmentNotifications<T>(
  actorId: string,
  taskIds: string[],
  write: () => Promise<T>
): Promise<T> {
  const before = await db.query(
    "SELECT task_id, team_member_id FROM tasks_assignees WHERE task_id = ANY($1::uuid[]);",
    [taskIds]
  );
  const known = new Set(before.rows.map((row: any) => `${row.task_id}:${row.team_member_id}`));
  try {
    return await write();
  } finally {
    // A write that fails part-way may have assigned some people already.
    await notifyAssignees(actorId, taskIds, known);
  }
}

/**
 * Writes TASK_ASSIGNMENT rows for the current assignees of the tasks, except those listed in
 * `alreadyAssigned` as "task_id:team_member_id".
 */
export async function notifyAssignees(
  actorId: string,
  taskIds: string[],
  alreadyAssigned: Set<string> = new Set()
): Promise<void> {
  try {
    if (!taskIds.length) return;
    const result = await db.query(
      `SELECT ta.task_id, ta.team_member_id, tm.user_id, tm.team_id
       FROM tasks_assignees ta
       INNER JOIN team_members tm ON tm.id = ta.team_member_id
       INNER JOIN users u ON u.id = tm.user_id
       WHERE ta.task_id = ANY($1::uuid[]) AND ${ACTIVE_MEMBER_SQL};`,
      [taskIds]
    );
    const added = result.rows.filter((row: any) => !alreadyAssigned.has(`${row.task_id}:${row.team_member_id}`));
    publishNotifications(await insertAssigned(db, actorId, added));
  } catch (error) {
    log_error(error);
  }
}

/** Reports the open blockers of newly created tasks, whose dependencies were copied with them. */
export async function notifyBlockedTasks(actorId: string, taskIds: string[]): Promise<void> {
  try {
    if (!taskIds.length) return;
    const result = await db.query(
      `SELECT DISTINCT ON (td.task_id) td.task_id, b.name
       FROM task_dependencies td
       INNER JOIN tasks b ON b.id = td.related_task_id
       WHERE td.task_id = ANY($1::uuid[]) AND ${isOpenSql("b")}
       ORDER BY td.task_id, td.created_at;`,
      [taskIds]
    );
    const blocked = new Map<string, string>(result.rows.map((row: any) => [row.task_id, row.name]));
    publishNotifications(await insertBlocked(db, actorId, blocked));
  } catch (error) {
    log_error(error);
  }
}

/**
 * After a duplication has committed: TASK_ASSIGNMENT and TASK_BLOCKED for the copied tasks and
 * their copied subtasks.
 */
export async function notifyDuplicatedTasks(actorId: string, rootTaskIds: string[]): Promise<void> {
  try {
    const result = await db.query(
      `WITH RECURSIVE copied AS (
         SELECT id FROM tasks WHERE id = ANY($1::uuid[])
         UNION
         SELECT child.id FROM tasks child INNER JOIN copied c ON child.parent_task_id = c.id
       )
       SELECT id FROM copied;`,
      [rootTaskIds]
    );
    const taskIds = result.rows.map((row: any) => row.id);
    await notifyAssignees(actorId, taskIds);
    await notifyBlockedTasks(actorId, taskIds);
  } catch (error) {
    log_error(error);
  }
}

export interface ICommentEvent {
  commentId: string;
  taskId: string;
  mentionedTeamMemberIds: string[];
  assigneeUserId: string | null;
  parentCommentId: string | null;
}

/**
 * One row per recipient of a new task comment. Precedence: mentioned, assigned the comment,
 * takes part in the thread, assigned to the task.
 */
export async function notifyNewComment(actorId: string, event: ICommentEvent): Promise<void> {
  try {
    const task = (await getTasks(db, [event.taskId])).get(event.taskId);
    if (!task) return;
    const actorName = await getUserName(db, actorId);
    const name = sanitizePlainText(task.task_name);

    const mentioned = await getRecipients(db, event.taskId, "id", event.mentionedTeamMemberIds);
    const assigned = await getRecipients(
      db, event.taskId, "user_id", event.assigneeUserId ? [event.assigneeUserId] : []
    );
    let participants: IMember[] = [];
    if (event.parentCommentId) {
      // The root author, the root assignee and whoever replied before.
      const thread = await db.query(
        `SELECT user_id FROM task_comments WHERE id = $1 AND is_deleted IS FALSE
         UNION
         SELECT assignee_id FROM task_comments WHERE id = $1 AND assignee_id IS NOT NULL
         UNION
         SELECT user_id FROM task_comments
         WHERE parent_comment_id = $1 AND id <> $2 AND is_deleted IS FALSE;`,
        [event.parentCommentId, event.commentId]
      );
      participants = await getRecipients(
        db, event.taskId, "user_id", thread.rows.map((row: any) => row.user_id), { mustOpenTask: true }
      );
    }
    const teamName = (await db.query("SELECT name FROM teams WHERE id = $1;", [task.team_id])).rows[0]?.name || "";

    const groups = [
      {
        members: mentioned,
        type: NotificationTypes.TASK_COMMENT_MENTION,
        key: "notifications.mentionedInComment",
        message: `<b>${actorName}</b> has mentioned you in a comment on <b>${name}</b>`,
      },
      {
        members: assigned,
        type: NotificationTypes.COMMENT_ASSIGNED,
        key: "notifications.commentAssigned",
        message: `<b>${actorName}</b> assigned you a comment on <b>${name}</b>`,
      },
      {
        members: participants,
        type: NotificationTypes.COMMENT_REPLY,
        key: "notifications.commentReply",
        message: `<b>${actorName}</b> replied in a comment thread on <b>${name}</b>`,
      },
      {
        members: task.members,
        type: NotificationTypes.COMMENT_ADDED,
        key: "notifications.commentAdded",
        message: `<b>${actorName}</b> added a comment on <b>${name}</b> (${sanitizePlainText(teamName)})`,
      },
    ];

    const notified = new Set<string>();
    for (const group of groups) {
      const members = group.members.filter(member => !notified.has(member.user_id));
      members.forEach(member => notified.add(member.user_id));
      publishNotifications(await insertRows(db, actorId, members, {
        taskId: event.taskId,
        projectId: task.project_id,
        commentId: event.commentId,
        message: group.message,
        messageKey: group.key,
        messageParams: { user: actorName, task: name },
        notificationTypeKey: group.type,
      }));
    }
  } catch (error) {
    log_error(error);
  }
}

/**
 * A later event on an existing comment (assigned, or mentioned by an edit). The new row replaces
 * the recipient's earlier one for that comment, so there is still one row per recipient per comment.
 */
async function replaceCommentRows(
  actorId: string,
  taskId: string,
  commentId: string,
  by: "user_id" | "id",
  ids: string[],
  type: string,
  key: string,
  message: (actorName: string, taskName: string) => string
): Promise<void> {
  try {
    const task = (await getTasks(db, [taskId])).get(taskId);
    if (!task) return;
    const members = (await getRecipients(db, taskId, by, ids))
      .filter(member => member.user_id !== actorId);
    if (!members.length) return;
    const actorName = await getUserName(db, actorId);
    const name = sanitizePlainText(task.task_name);

    const pushes = await inTransaction(async client => {
      await client.query("DELETE FROM user_notifications WHERE comment_id = $1 AND user_id = ANY($2::uuid[]);", [
        commentId,
        members.map(member => member.user_id),
      ]);
      return insertRows(client, actorId, members, {
        taskId,
        projectId: task.project_id,
        commentId,
        message: message(actorName, name),
        messageKey: key,
        messageParams: { user: actorName, task: name },
        notificationTypeKey: type,
      });
    });
    publishNotifications(pushes);
  } catch (error) {
    log_error(error);
  }
}

export async function notifyCommentAssigned(
  actorId: string,
  taskId: string,
  commentId: string,
  assigneeUserId: string
): Promise<void> {
  await replaceCommentRows(
    actorId,
    taskId,
    commentId,
    "user_id",
    [assigneeUserId],
    NotificationTypes.COMMENT_ASSIGNED,
    "notifications.commentAssigned",
    (actorName, taskName) => `<b>${actorName}</b> assigned you a comment on <b>${taskName}</b>`
  );
}

/** TASK_COMMENT_MENTION for the team members an edit added to a comment's mentions. */
export async function notifyAddedMentions(
  actorId: string,
  taskId: string,
  commentId: string,
  teamMemberIds: string[]
): Promise<void> {
  if (!teamMemberIds.length) return;
  await replaceCommentRows(
    actorId,
    taskId,
    commentId,
    "id",
    teamMemberIds,
    NotificationTypes.TASK_COMMENT_MENTION,
    "notifications.mentionedInComment",
    (actorName, taskName) => `<b>${actorName}</b> has mentioned you in a comment on <b>${taskName}</b>`
  );
}
