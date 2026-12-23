import { createContext, useContext } from 'react';
import {
  DetailsChipField,
  DetailsSummaryState,
} from './details-summary-state';

export type TaskDetailsMode = 'summary' | 'expanded';

export interface TaskDetailsModeValue {
  mode: TaskDetailsMode;
  /** Which fields are non-default (drives `data-details-set`). */
  summary: DetailsSummaryState | null;
  /** Expand Details and optionally focus a field (used by icon-only chips that cannot edit in place). */
  requestExpand?: (field?: DetailsChipField) => void;
}

export const DEFAULT_MODE_VALUE: TaskDetailsModeValue = {
  mode: 'expanded',
  summary: null,
};

export const TaskDetailsModeContext = createContext<TaskDetailsModeValue>(DEFAULT_MODE_VALUE);

export const useTaskDetailsMode = (): TaskDetailsModeValue => useContext(TaskDetailsModeContext);
