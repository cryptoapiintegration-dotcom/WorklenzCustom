export interface ITaskDependency {
  id?: string;
  task_id?: string;
  task_name?: string | null;
  dependency_type?: IDependencyType;
  related_task_id?: string;
  related_task_name?: string;
  task_key?: string | null;
}

/**
 * Response body of `GET /task-dependencies/:id`.
 * Every item describes the OTHER task (`related_task_id`, `task_name`, `task_key`):
 * the blocker in `blocked_by`, the blocked task in `blocks`. `task_name` / `task_key` are `null`
 * when the other task belongs to a project the viewer cannot access.
 */
export interface ITaskDependencies {
  blocked_by: ITaskDependency[];
  blocks: ITaskDependency[];
}

export enum IDependencyType {
  BLOCKED_BY = 'blocked_by',
}
