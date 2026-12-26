import { ITaskCommentViewModel } from '@/types/tasks/task-comments.types';

export interface ICommentThread {
  /** Root comment, or null when the root is missing from the list (e.g. 90-day history lock). */
  root: ITaskCommentViewModel | null;
  /** Id used for keys; the root id, or the missing parent id for orphan threads. */
  threadId: string;
  replies: ITaskCommentViewModel[];
  isOrphan: boolean;
  isResolved: boolean;
}

const byCreatedAt = (a: ITaskCommentViewModel, b: ITaskCommentViewModel) => {
  const left = a.created_at ? new Date(a.created_at).getTime() : 0;
  const right = b.created_at ? new Date(b.created_at).getTime() : 0;
  return left - right;
};

/**
 * Builds threads from the flat comment list. Threads are ordered by the root's
 * created_at (orphan threads by their first reply); replies by created_at.
 * Replies whose root is missing form an orphan thread instead of being dropped.
 */
export const buildCommentThreads = (comments: ITaskCommentViewModel[]): ICommentThread[] => {
  const roots = comments.filter(c => !c.parent_comment_id).sort(byCreatedAt);
  const rootIds = new Set(roots.map(r => r.id));
  const repliesByParent = new Map<string, ITaskCommentViewModel[]>();

  for (const comment of comments) {
    const parentId = comment.parent_comment_id;
    if (!parentId) continue;
    const list = repliesByParent.get(parentId) ?? [];
    list.push(comment);
    repliesByParent.set(parentId, list);
  }

  const threads: ICommentThread[] = roots.map(root => ({
    root,
    threadId: root.id as string,
    replies: (repliesByParent.get(root.id as string) ?? []).sort(byCreatedAt),
    isOrphan: false,
    isResolved: Boolean(root.resolved_at),
  }));

  for (const [parentId, replies] of repliesByParent) {
    if (rootIds.has(parentId)) continue;
    threads.push({
      root: null,
      threadId: parentId,
      replies: replies.sort(byCreatedAt),
      isOrphan: true,
      isResolved: false,
    });
  }

  const sortKey = (t: ICommentThread) =>
    new Date((t.root ?? t.replies[0])?.created_at ?? 0).getTime();
  return threads.sort((a, b) => sortKey(a) - sortKey(b));
};

/** Number of comments in a thread (root, when present, plus replies). */
export const countThreadComments = (thread: ICommentThread): number =>
  (thread.root ? 1 : 0) + thread.replies.length;
