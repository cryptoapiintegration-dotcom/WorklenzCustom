/**
 * For tests with a mocked database that are about something other than notifications:
 * `jest.mock(".../task-event-notifications.service")` keeps every write, run on the mocked
 * `db.query` without a transaction, and writes no rows.
 */
import db from "../../../config/db";

type Write<T> = (client: { query: (text: string, values?: unknown[]) => any }) => Promise<T>;

const passThrough = <T>(write: Write<T>) => write({ query: (...args) => (db.query as any)(...args) });

export const publishNotifications = () => undefined;
export const lockTaskStatuses = async () => new Map<string, string | null>();
export const recordStatusChanges = async () => [];
export const withStatusNotifications = <T>(_actorId: string, _taskIds: string[], write: Write<T>) => passThrough(write);
export const withBlockerAdded = <T>(_actorId: string, _taskId: string, _blockerId: string, write: Write<T>) =>
  passThrough(write);
export const withBlockersRemoved = <T>(_actorId: string, _blockerIds: string[], write: Write<T>) => passThrough(write);
export const withAssignmentNotifications = <T>(_actorId: string, _taskIds: string[], write: () => Promise<T>) => write();
export const notifyAssignees = async () => undefined;
export const notifyBlockedTasks = async () => undefined;
export const notifyDuplicatedTasks = async () => undefined;
export const notifyNewComment = async () => undefined;
export const notifyCommentAssigned = async () => undefined;
export const notifyAddedMentions = async () => undefined;
