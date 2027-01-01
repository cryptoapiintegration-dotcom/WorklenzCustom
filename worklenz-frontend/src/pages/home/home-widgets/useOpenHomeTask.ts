import { useCallback } from 'react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { setProjectId } from '@/features/project/project.slice';
import {
  fetchTask,
  setSelectedTaskId,
  setShowTaskDrawer,
  setTargetCommentId,
  setTaskAccessFrom,
} from '@/features/task-drawer/task-drawer.slice';

/**
 * Returns a function that opens a task in the task drawer, the way a task row on Home does. With a
 * comment id the drawer also scrolls to that comment, and the task is requested as a mention link,
 * which is what lets a mentioned user open a task they are not assigned to in a restricted project.
 * A caller that opens a task from a notification passes `accessFrom` to get the same exception
 * without a comment.
 */
export const useOpenHomeTask = () => {
  const dispatch = useAppDispatch();
  return useCallback(
    (
      taskId: string,
      projectId: string,
      commentId?: string,
      accessFrom?: 'notification' | 'mention'
    ) => {
      const from = accessFrom ?? (commentId ? ('mention' as const) : undefined);
      dispatch(setProjectId(projectId || ''));
      dispatch(setSelectedTaskId(taskId));
      if (from) {
        // After setSelectedTaskId, which clears it; the drawer's own refetches read it from the store.
        dispatch(setTaskAccessFrom(from));
        dispatch(setTargetCommentId(commentId ?? null));
      }
      dispatch(setShowTaskDrawer(true));
      dispatch(fetchTask({ taskId, projectId, from }));
    },
    [dispatch]
  );
};
