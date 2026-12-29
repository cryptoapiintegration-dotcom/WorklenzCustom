import { createContext, useContext } from 'react';
import { DetailsSummaryState } from './details-summary-state';

export type TaskDetailsMode = 'summary' | 'expanded';

export interface TaskDetailsModeValue {
  mode: TaskDetailsMode;
  /** Which fields are non-default (drives `data-details-set`). */
  summary: DetailsSummaryState | null;
}

export const DEFAULT_MODE_VALUE: TaskDetailsModeValue = {
  mode: 'expanded',
  summary: null,
};

export const TaskDetailsModeContext = createContext<TaskDetailsModeValue>(DEFAULT_MODE_VALUE);

export const useTaskDetailsMode = (): TaskDetailsModeValue => useContext(TaskDetailsModeContext);
