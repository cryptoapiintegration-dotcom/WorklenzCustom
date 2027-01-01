import { ITaskAttachment, ITaskAttachmentViewModel } from './task-attachment-view-model';

export interface ITaskCommentsCreateRequest {
  task_id?: string;
  content?: string;
  mentions?: any[];
  attachments?: ITaskAttachment[];
  /** Root comment id; replies are single-level. */
  parent_comment_id?: string | null;
  /** users.id of the assignee (not a team_member id). */
  assignee_id?: string | null;
}

export interface ITaskAttachmentCreateRequest {
  task_id?: string;
  attachments?: ITaskAttachment[];
}

export interface ITaskComment {
  id?: string;
  content?: string;
  rawContent?: string;
  user_id?: string;
  team_member_id?: string;
  task_id?: string;
  created_at?: string;
  updated_at?: string;
  mentions?: { team_member_id: string; name: string }[];
}

export interface ITaskCommentAssignee {
  id: string;
  team_member_id?: string | null;
  name: string;
  email?: string | null;
  avatar_url?: string | null;
}

export interface ITaskCommentResolvedBy {
  id: string;
  name: string;
}

export interface ITaskCommentViewModel extends ITaskComment {
  parent_comment_id?: string | null;
  assignee_id?: string | null;
  assignee?: ITaskCommentAssignee | null;
  resolved_at?: string | null;
  resolved_by?: ITaskCommentResolvedBy | null;
  raw_content?: string;
  edit?: boolean;
  is_edited?: boolean;
  is_deleted?: boolean;
  /** Present for session requests to the comment list only. */
  is_unread?: boolean;
  member_name?: string;
  team_member_id?: string;
  avatar_url?: string;
  reactions?: ITaskCommentReaction;
  attachments?: ITaskAttachmentViewModel[];
}

export interface ITaskCommentReadRequest {
  /** Root comment id to mark that thread's replies; null or omitted marks the root comments. */
  thread_root_id?: string | null;
  /** `created_at` of the newest comment shown; omitted means now. */
  read_until?: string;
}

export interface ITaskCommentReadState {
  thread_root_id: string | null;
  last_read_at: string;
}

export type ReactionKey = 'like' | 'love' | 'celebrate' | 'support' | 'insightful' | 'curious';
/** A stored reaction: one of the named keys, or the emoji itself. */
export type ReactionType = ReactionKey | (string & {});

export interface IReactionDetails {
  count: number;
  reacted_members: string[];
  reacted_member_ids: string[];
}

interface ITaskCommentReaction {
  [key: string]: IReactionDetails;
}
