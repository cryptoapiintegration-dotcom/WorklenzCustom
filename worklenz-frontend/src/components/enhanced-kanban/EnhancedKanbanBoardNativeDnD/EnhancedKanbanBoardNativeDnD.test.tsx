import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { describe, expect, it, vi } from 'vitest';
import enhancedKanbanReducer, {
  fetchEnhancedKanbanGroups,
  setShowBlocked,
  toggleIncludeClosed,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { statusApiService } from '@/api/taskAttributes/status/status.api.service';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue || key,
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ team_id: 'team-1' }),
  }),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: null }),
}));

vi.mock('@/hooks/useTaskSocketHandlers', () => ({
  useTaskSocketHandlers: vi.fn(),
}));

vi.mock('./KanbanGroup', () => ({
  default: ({
    group,
    onGroupDragStart,
    onGroupDrop,
  }: {
    group: { id: string; name: string };
    onGroupDragStart: (e: React.DragEvent, groupId: string) => void;
    onGroupDrop: (e: React.DragEvent, groupId: string) => void;
  }) => (
    <div
      data-testid={`kanban-group-${group.id}`}
      draggable
      onDragStart={e => onGroupDragStart(e, group.id)}
      onDrop={e => onGroupDrop(e, group.id)}
    >
      {group.name}
    </div>
  ),
}));

vi.mock('@/api/taskAttributes/status/status.api.service', () => ({
  statusApiService: { updateStatusOrder: vi.fn().mockResolvedValue({ done: true }) },
}));

vi.mock('../EnhancedKanbanCreateSection', () => ({
  default: () => null,
}));

vi.mock('../../task-management/improved-task-filters', async () => {
  const { useDispatch, useSelector } = await import('react-redux');
  return {
    default: () => {
      const dispatch = useDispatch();
      const includeClosed = useSelector(
        (state: { enhancedKanbanReducer: { includeClosed: boolean } }) =>
          state.enhancedKanbanReducer.includeClosed
      );
      return (
        <button
          type="button"
          role="switch"
          aria-checked={includeClosed}
          onClick={() => dispatch(toggleIncludeClosed())}
        >
          {includeClosed ? 'Hide closed' : 'Show closed'}
        </button>
      );
    },
  };
});

import EnhancedKanbanBoardNativeDnD from './EnhancedKanbanBoardNativeDnD';

const initialKanbanState = enhancedKanbanReducer(undefined, { type: 'unknown' });

const createTestStore = () =>
  configureStore({
    reducer: {
      enhancedKanbanReducer: (
        state = {
          ...initialKanbanState,
          projectId: 'proj-1',
          loadedProjectId: 'proj-1',
          groupBy: 'status',
          includeClosed: false,
          statuses: [],
          taskGroups: [
            { id: 'st-open', name: 'Open', tasks: [] },
            { id: 'st-done', name: 'Done', tasks: [] },
            { id: 'st-closed', name: 'Closed', is_closed: true, tasks: [] },
            { id: 'st-cancelled', name: 'Cancelled', is_cancelled: true, tasks: [] },
          ],
          loadingGroups: false,
          error: null,
        },
        action
      ) => enhancedKanbanReducer(state, action),
      taskStatusReducer: (
        state = {
          status: [
            { id: 'st-open', name: 'Open', category_id: 'cat-todo' },
            { id: 'st-done', name: 'Done', category_id: 'cat-done', is_closed: false },
            { id: 'st-closed', name: 'Closed', category_id: 'cat-done', is_closed: true },
            { id: 'st-cancelled', name: 'Cancelled', category_id: 'cat-cancelled', is_cancelled: true },
          ],
          statusCategories: [{ id: 'cat-todo', name: 'To Do' }],
        }
      ) => state,
      phaseReducer: (state = { phaseList: [] }) => state,
      themeReducer: (state = { mode: 'light' }) => state,
      projectReducer: (
        state = {
          project: { id: 'proj-1', project_type: 'general', status_category_order: [] },
        }
      ) => state,
    },
  });

describe('EnhancedKanbanBoardNativeDnD', () => {
  it('renders board without runtime errors and toggles Closed/Cancelled columns via includeClosed switch', () => {
    const store = createTestStore();

    render(
      <Provider store={store}>
        <EnhancedKanbanBoardNativeDnD projectId="proj-1" />
      </Provider>
    );

    expect(screen.getByTestId('kanban-group-st-open')).toHaveTextContent('Open');
    expect(screen.getByTestId('kanban-group-st-done')).toHaveTextContent('Done');
    expect(screen.queryByTestId('kanban-group-st-closed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kanban-group-st-cancelled')).not.toBeInTheDocument();

    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('kanban-group-st-closed')).toHaveTextContent('Closed');
    expect(screen.getByTestId('kanban-group-st-cancelled')).toHaveTextContent('Cancelled');

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('kanban-group-st-closed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kanban-group-st-cancelled')).not.toBeInTheDocument();
  });

  it('hides terminal columns when a non-terminal status filter is active, and shows only explicitly selected terminal columns', () => {
    const storeWithOpenFilter = configureStore({
      reducer: {
        enhancedKanbanReducer: (
          state = {
            ...initialKanbanState,
            projectId: 'proj-1',
            loadedProjectId: 'proj-1',
            groupBy: 'status',
            includeClosed: false,
            statuses: [{ id: 'st-open', name: 'Open' }],
            taskGroups: [
              { id: 'st-open', name: 'Open', tasks: [] },
              { id: 'st-done', name: 'Done', tasks: [] },
              { id: 'st-closed', name: 'Closed', is_closed: true, tasks: [] },
              { id: 'st-cancelled', name: 'Cancelled', is_cancelled: true, tasks: [] },
            ],
            loadingGroups: false,
            error: null,
          },
          action
        ) => enhancedKanbanReducer(state, action),
        taskStatusReducer: (
          state = {
            status: [
              { id: 'st-open', name: 'Open', category_id: 'cat-todo' },
              { id: 'st-done', name: 'Done', category_id: 'cat-done', is_closed: false },
              { id: 'st-closed', name: 'Closed', category_id: 'cat-done', is_closed: true },
              { id: 'st-cancelled', name: 'Cancelled', category_id: 'cat-cancelled', is_cancelled: true },
            ],
            statusCategories: [{ id: 'cat-todo', name: 'To Do' }],
          }
        ) => state,
        phaseReducer: (state = { phaseList: [] }) => state,
        themeReducer: (state = { mode: 'light' }) => state,
        projectReducer: (
          state = {
            project: { id: 'proj-1', project_type: 'general', status_category_order: [] },
          }
        ) => state,
      },
    });

    const { unmount } = render(
      <Provider store={storeWithOpenFilter}>
        <EnhancedKanbanBoardNativeDnD projectId="proj-1" />
      </Provider>
    );

    expect(screen.getByTestId('kanban-group-st-open')).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-group-st-closed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kanban-group-st-cancelled')).not.toBeInTheDocument();
    unmount();

    const storeWithClosedFilter = configureStore({
      reducer: {
        enhancedKanbanReducer: (
          state = {
            ...initialKanbanState,
            projectId: 'proj-1',
            loadedProjectId: 'proj-1',
            groupBy: 'status',
            includeClosed: false,
            statuses: [{ id: 'st-closed', name: 'Closed' }],
            taskGroups: [
              { id: 'st-open', name: 'Open', tasks: [] },
              { id: 'st-closed', name: 'Closed', is_closed: true, tasks: [] },
              { id: 'st-cancelled', name: 'Cancelled', is_cancelled: true, tasks: [] },
            ],
            loadingGroups: false,
            error: null,
          },
          action
        ) => enhancedKanbanReducer(state, action),
        taskStatusReducer: (
          state = {
            status: [
              { id: 'st-open', name: 'Open', category_id: 'cat-todo' },
              { id: 'st-closed', name: 'Closed', category_id: 'cat-done', is_closed: true },
              { id: 'st-cancelled', name: 'Cancelled', category_id: 'cat-cancelled', is_cancelled: true },
            ],
            statusCategories: [{ id: 'cat-todo', name: 'To Do' }],
          }
        ) => state,
        phaseReducer: (state = { phaseList: [] }) => state,
        themeReducer: (state = { mode: 'light' }) => state,
        projectReducer: (
          state = {
            project: { id: 'proj-1', project_type: 'general', status_category_order: [] },
          }
        ) => state,
      },
    });

    render(
      <Provider store={storeWithClosedFilter}>
        <EnhancedKanbanBoardNativeDnD projectId="proj-1" />
      </Provider>
    );

    expect(screen.getByTestId('kanban-group-st-closed')).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-group-st-cancelled')).not.toBeInTheDocument();
  });
});

describe('EnhancedKanbanBoardNativeDnD Blocked column', () => {
  const groups = [
    { id: 'st-open', name: 'Open', tasks: [] },
    { id: 'st-blocked', name: 'Blocked', tasks: [] },
    { id: 'st-done', name: 'Done', tasks: [] },
  ];

  const renderBoard = (selectedStatuses: Array<{ id: string; name: string }> = []) => {
    const store = configureStore({
      reducer: {
        enhancedKanbanReducer: (
          state = {
            ...initialKanbanState,
            projectId: 'proj-1',
            loadedProjectId: 'proj-1',
            groupBy: 'status',
            includeClosed: false,
            statuses: selectedStatuses,
            taskGroups: groups,
            loadingGroups: false,
            error: null,
          },
          action
        ) => enhancedKanbanReducer(state, action),
        taskStatusReducer: (state = { status: [], statusCategories: [{ id: 'cat-todo' }] }) =>
          state,
        phaseReducer: (state = { phaseList: [] }) => state,
        themeReducer: (state = { mode: 'light' }) => state,
        projectReducer: (
          state = {
            project: { id: 'proj-1', project_type: 'general', status_category_order: [] },
          }
        ) => state,
      },
    });
    render(
      <Provider store={store}>
        <EnhancedKanbanBoardNativeDnD projectId="proj-1" />
      </Provider>
    );
    return store;
  };

  const blockedColumn = () => screen.queryByTestId('kanban-group-st-blocked');

  it('is hidden by default, also with Closed & Cancelled on', () => {
    renderBoard();
    expect(blockedColumn()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch'));
    expect(blockedColumn()).not.toBeInTheDocument();
  });

  it('is shown when ticked and remembers the choice for the project', () => {
    const store = renderBoard();

    act(() => {
      store.dispatch(setShowBlocked({ projectId: 'proj-1', show: true }));
    });

    expect(blockedColumn()).toBeInTheDocument();
    expect(localStorage.setItem).toHaveBeenCalledWith('worklenz.kanban.show_blocked.proj-1', 'true');
  });

  it('restores the remembered choice when the columns of a project are loaded', () => {
    vi.mocked(localStorage.getItem).mockReturnValueOnce('true');

    const state = enhancedKanbanReducer(
      initialKanbanState,
      fetchEnhancedKanbanGroups.pending('request-1', 'proj-2')
    );

    expect(localStorage.getItem).toHaveBeenLastCalledWith('worklenz.kanban.show_blocked.proj-2');
    expect(state.showBlocked).toBe(true);
  });

  it('is shown when selected in the status filter', () => {
    renderBoard([{ id: 'st-blocked', name: 'Blocked' }]);
    expect(blockedColumn()).toBeInTheDocument();
  });

  it('keeps the hidden column in the saved column order', async () => {
    renderBoard();

    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(screen.getByTestId('kanban-group-st-done'), { dataTransfer });
    fireEvent.drop(screen.getByTestId('kanban-group-st-open'), { dataTransfer });

    await waitFor(() =>
      expect(statusApiService.updateStatusOrder).toHaveBeenCalledWith(
        { status_order: ['st-done', 'st-open', 'st-blocked'] },
        'proj-1'
      )
    );
  });
});
