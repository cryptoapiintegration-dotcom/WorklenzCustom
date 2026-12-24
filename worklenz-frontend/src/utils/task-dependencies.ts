import { ITaskDependencies } from '@/types/tasks/task-dependency.types';

/**
 * Finds the id of the dependency row that makes `blockedTaskId` wait for `blockerTaskId`.
 * `dependencies` is the response of `GET /task-dependencies/:blockedTaskId`; only its `blocked_by`
 * side (rows where the requested task is the blocked one) can contain such a row.
 */
export const findBlockedByDependencyId = (
  dependencies: ITaskDependencies | null | undefined,
  blockerTaskId: string
): string | null =>
  dependencies?.blocked_by?.find(dependency => dependency.related_task_id === blockerTaskId)?.id ?? null;
