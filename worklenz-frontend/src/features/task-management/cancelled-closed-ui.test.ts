import { renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import { tasksApiService } from '@/api/tasks/tasks.api.service';
import taskManagementReducer, {
  fetchSubTasks,
  resetTaskManagement,
  setIncludeClosed as setTaskManagementIncludeClosed,
  toggleIncludeClosed as toggleTaskManagementIncludeClosed,
} from './task-management.slice';
import enhancedKanbanReducer, {
  fetchBoardSubTasks,
  setIncludeClosed as setKanbanIncludeClosed,
  toggleIncludeClosed as toggleKanbanIncludeClosed,
} from '../enhanced-kanban/enhanced-kanban.slice';
import tasksReducer, {
  getFiltersFromLocalStorage,
  persistFilters,
  setIncludeClosed as setTasksIncludeClosed,
  setTaskListProjectId,
  toggleIncludeClosed as toggleTasksIncludeClosed,
} from '../tasks/tasks.slice';
import boardReducer, {
  setBoardIncludeClosed,
  toggleBoardIncludeClosed,
} from '../board/board-slice';
import { useTaskStatusLabels } from '@/pages/client-portal/portal-projects/tabs/task-labels';

describe('Cancelled & Closed includeClosed state', () => {
  it('defaults includeClosed to false in taskManagementSlice and toggles/resets cleanly', () => {
    const initial = taskManagementReducer(undefined, { type: 'unknown' });
    expect(initial.includeClosed).toBe(false);

    const toggled = taskManagementReducer(initial, toggleTaskManagementIncludeClosed());
    expect(toggled.includeClosed).toBe(true);

    const setFalse = taskManagementReducer(toggled, setTaskManagementIncludeClosed(false));
    expect(setFalse.includeClosed).toBe(false);

    const setTrue = taskManagementReducer(setFalse, setTaskManagementIncludeClosed(true));
    const reset = taskManagementReducer(setTrue, resetTaskManagement());
    expect(reset.includeClosed).toBe(false);
  });

  it('defaults includeClosed to false in enhancedKanbanSlice and toggles cleanly', () => {
    const initial = enhancedKanbanReducer(undefined, { type: 'unknown' });
    expect(initial.includeClosed).toBe(false);

    const setTrue = enhancedKanbanReducer(initial, setKanbanIncludeClosed(true));
    expect(setTrue.includeClosed).toBe(true);

    const toggled = enhancedKanbanReducer(setTrue, toggleKanbanIncludeClosed());
    expect(toggled.includeClosed).toBe(false);
  });

  it('defaults includeClosed to false in tasksSlice and toggles cleanly', () => {
    const initial = tasksReducer(undefined, { type: 'unknown' });
    expect(initial.includeClosed).toBe(false);

    const toggled = tasksReducer(initial, toggleTasksIncludeClosed());
    expect(toggled.includeClosed).toBe(true);

    const setFalse = tasksReducer(toggled, setTasksIncludeClosed(false));
    expect(setFalse.includeClosed).toBe(false);
  });

  it('defaults includeClosed to false in boardSlice and toggles cleanly', () => {
    const initial = boardReducer(undefined, { type: 'unknown' });
    expect(initial.includeClosed).toBe(false);

    const toggled = boardReducer(initial, toggleBoardIncludeClosed());
    expect(toggled.includeClosed).toBe(true);

    const setFalse = boardReducer(toggled, setBoardIncludeClosed(false));
    expect(setFalse.includeClosed).toBe(false);
  });

  it('forwards include_closed in fetchSubTasks and fetchBoardSubTasks when includeClosed is enabled', async () => {
    const spy = vi
      .spyOn(tasksApiService, 'getTaskListV3')
      .mockResolvedValue({ body: { allTasks: [] } } as never);

    const runSubtasks = async (includeClosed: boolean) => {
      const dispatch = vi.fn();
      const getState = () => ({
        grouping: { currentGrouping: 'status' },
        taskReducer: {
          labels: [],
          taskAssignees: [],
          priorities: [],
          statuses: [],
          phases: [],
        },
        taskManagement: { search: '', archived: false, includeClosed },
        enhancedKanbanReducer: {
          labels: [],
          taskAssignees: [],
          priorities: [],
          search: '',
          archived: false,
          groupBy: 'status',
          includeClosed,
        },
      });

      await fetchSubTasks({ taskId: 't-1', projectId: 'p-1' })(dispatch, getState, undefined);
      await fetchBoardSubTasks({ taskId: 't-1', projectId: 'p-1' })(dispatch, getState, undefined);
    };

    await runSubtasks(true);
    expect(spy).toHaveBeenNthCalledWith(1, expect.objectContaining({ include_closed: true }));
    expect(spy).toHaveBeenNthCalledWith(2, expect.objectContaining({ include_closed: true }));

    spy.mockClear();
    await runSubtasks(false);
    expect(spy).toHaveBeenNthCalledWith(1, expect.objectContaining({ include_closed: undefined }));
    expect(spy).toHaveBeenNthCalledWith(2, expect.objectContaining({ include_closed: undefined }));

    spy.mockRestore();
  });

  it('does not persist half-baked includeClosed in tasks.slice persistFilters', () => {
    localStorage.clear();
    let state = tasksReducer(undefined, setTaskListProjectId('proj-persist'));
    state = tasksReducer(state, setTasksIncludeClosed(true));
    tasksReducer(state, persistFilters());

    const persisted = getFiltersFromLocalStorage('proj-persist');
    expect(persisted).not.toBeNull();
    expect(persisted).not.toHaveProperty('includeClosed');
  });

  it('supports cancelled status in client portal task status labels', () => {
    const { result } = renderHook(() => useTaskStatusLabels());
    expect(result.current.internal.cancelled).toBe('Cancelled');
    expect(result.current.client.cancelled).toBe('Cancelled');
  });
});
