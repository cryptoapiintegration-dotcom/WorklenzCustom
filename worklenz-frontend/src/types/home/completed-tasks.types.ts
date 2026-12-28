export interface ICompletedTaskMember {
  team_member_id: string;
  name?: string;
  avatar_url?: string;
  color_code?: string;
}

/** Кто перевёл задачу в done-статус; `team_member_id` равен null, если его уже нет в команде. */
export interface ICompletedByMember {
  team_member_id: string | null;
  name: string;
  avatar_url?: string | null;
  color_code?: string;
}

export interface ICompletedAssignedByMeTask {
  id: string;
  name: string;
  task_key?: string;
  project_id: string;
  project_name: string;
  project_color?: string;
  completed_at: string;
  completed_by: ICompletedByMember | null;
  assignees: ICompletedTaskMember[];
}

export interface ICompletedAssignedByMeModel {
  tasks: ICompletedAssignedByMeTask[];
  total: number;
}

export interface ICompletedAssignedByMeParams {
  index: number;
  size: number;
  search?: string;
  projects?: string[];
  assignees?: string[];
}

export interface ICompletedAssignedByMeFilterOptions {
  projects: { project_id: string; project_name: string }[];
  assignees: { team_member_id: string; name?: string }[];
}
