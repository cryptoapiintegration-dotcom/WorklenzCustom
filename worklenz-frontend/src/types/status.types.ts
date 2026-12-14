export interface ITaskStatusCategory {
  id?: string;
  name?: string;
  color_code?: string;
  color_code_dark?: string;
  description?: string;
  is_todo?: boolean;
  is_doing?: boolean;
  is_done?: boolean;
  is_cancelled?: boolean;
}

export interface ITaskStatus {
  id?: string;
  name?: string;
  description?: string;
  order_index?: number;
  color_code?: string;
  color_code_dark?: string;
  category_id?: string;
  category_name?: string;
  category_color_code?: string;
  is_todo?: boolean;
  is_doing?: boolean;
  is_done?: boolean;
  is_cancelled?: boolean;
  is_closed?: boolean;
  team_id?: string;
  default_status?: boolean;
  date_created?: string;
  date_updated?: string;
}

export interface IKanbanTaskStatus extends ITaskStatus {
  category_id?: string;
}

export interface ICategorizedStatus {
  category_id: string;
  category_color: string;
  statuses: ITaskStatusCategory[];
}
