import taskManagementReducer, {
  resetTaskManagement,
  setIncludeClosed as setTaskManagementIncludeClosed,
  toggleIncludeClosed as toggleTaskManagementIncludeClosed,
} from './task-management.slice';
import enhancedKanbanReducer, {
  setIncludeClosed as setKanbanIncludeClosed,
  toggleIncludeClosed as toggleKanbanIncludeClosed,
} from '../enhanced-kanban/enhanced-kanban.slice';
import tasksReducer, {
  setIncludeClosed as setTasksIncludeClosed,
  toggleIncludeClosed as toggleTasksIncludeClosed,
} from '../tasks/tasks.slice';
import boardReducer, {
  setBoardIncludeClosed,
  toggleBoardIncludeClosed,
} from '../board/board-slice';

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
});
