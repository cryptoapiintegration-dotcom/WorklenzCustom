export interface IChecklistItem {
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
  sub_items?: IChecklistItem[];
}

export interface ITaskChecklist {
  id: string;
  task_id: string;
  name: string;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items: IChecklistItem[];
  items_count: number;
  resolved_count: number;
}

export interface ICreateChecklistRequest {
  task_id: string;
  name: string;
  sort_order?: number;
}

export interface IUpdateChecklistRequest {
  id: string;
  task_id: string;
  name?: string;
  sort_order?: number;
}

export interface IDeleteChecklistRequest {
  id: string;
  task_id: string;
}

export interface IReorderChecklistsRequest {
  task_id: string;
  checklist_ids: string[];
}

export interface ICreateChecklistItemRequest {
  checklist_id: string;
  task_id: string;
  title: string;
  parent_item_id?: string | null;
  assignee_id?: string | null;
  sort_order?: number;
  resolved?: boolean;
}

export interface IUpdateChecklistItemRequest {
  item_id: string;
  task_id: string;
  title?: string;
  resolved?: boolean;
  assignee_id?: string | null;
  sort_order?: number;
  parent_item_id?: string | null;
}

export interface IDeleteChecklistItemRequest {
  item_id: string;
  task_id: string;
}

export interface IReorderChecklistItemsRequest {
  checklist_id: string;
  task_id: string;
  item_ids: string[];
  parent_item_id?: string | null;
}
