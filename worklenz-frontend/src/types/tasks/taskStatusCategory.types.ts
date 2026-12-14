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
