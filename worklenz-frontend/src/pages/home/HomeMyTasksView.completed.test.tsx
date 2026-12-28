import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import themeReducer from '@/features/theme/themeSlice';
import HomeMyTasksView from './HomeMyTasksView';

// No i18n instance in tests: resolve each key to its `defaultValue`, interpolating {{vars}}.
vi.mock('react-i18next', () => {
  const t = (key: string, options: Record<string, unknown> = {}) =>
    String(options.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
      String(options[name] ?? '')
    );
  return { useTranslation: () => ({ t }), initReactI18next: { type: '3rdParty', init: () => {} } };
});

const url = vi.hoisted(() => ({ search: '' }));
vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(url.search)],
  useNavigate: () => vi.fn(),
}));

const openTask = vi.hoisted(() => vi.fn());
vi.mock('./home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => openTask }));

const api = vi.hoisted(() => ({
  completed: {} as Record<string, unknown>,
  completedArg: undefined as unknown,
  activeSkipped: undefined as boolean | undefined,
  refetch: vi.fn(),
}));
vi.mock('@/api/home-page/home-page.api.service', () => ({
  useGetMyTasksQuery: (_: unknown, options: { skip?: boolean }) => {
    api.activeSkipped = options.skip;
    return { data: { body: { tasks: [], total: 0 } }, isLoading: false, refetch: vi.fn() };
  },
  useGetUnassignedTasksQuery: () => ({ isLoading: false, refetch: vi.fn() }),
  useGetTaskFilterOptionsQuery: () => ({}),
  useGetCompletedAssignedByMeQuery: (arg: unknown) => {
    api.completedArg = arg;
    const { data, ...state } = api.completed;
    return {
      data,
      currentData: data,
      isLoading: false,
      isError: false,
      refetch: api.refetch,
      ...state,
    };
  },
  useGetCompletedAssignedByMeFilterOptionsQuery: () => ({
    data: {
      body: {
        projects: [{ project_id: 'p1', project_name: 'Website' }],
        assignees: [{ team_member_id: 'm1', name: 'Alice Smith' }],
      },
    },
  }),
}));

// The page loads these lists for the Active view's editors; none of them matter here.
vi.mock('@/features/taskAttributes/taskLabelSlice', () => ({
  fetchLabels: () => ({ type: 'noop' }),
}));
vi.mock('@/features/taskAttributes/taskPrioritySlice', () => ({
  fetchPriorities: () => ({ type: 'noop' }),
}));
vi.mock('@/features/team-members/team-members.slice', () => ({
  getTeamMembers: () => ({ type: 'noop' }),
}));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({}));
vi.mock('@/features/project/project.slice', () => ({}));
vi.mock('@/components/home-tasks/statusDropdown/HomeTasksStatusDropdown', () => ({
  default: () => null,
}));
vi.mock('@/components/home-tasks/taskDatePicker/home-tasks-date-picker', () => ({
  default: () => null,
}));
vi.mock('@/components/AssigneeSelector', () => ({ default: () => null }));
vi.mock('./task-list/HomeAddTaskModal', () => ({ default: () => null }));

const task = {
  id: 'c1',
  name: 'Done 1',
  task_key: 'WEB-7',
  project_id: 'p1',
  project_name: 'Website',
  completed_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  completed_by: { team_member_id: 'm9', name: 'Bob Jones' },
  assignees: [{ team_member_id: 'm1', name: 'Alice Smith' }],
};
const page = (tasks: unknown[], total: number) => ({ data: { body: { tasks, total } } });

const renderView = (search: string) => {
  url.search = search;
  const store = configureStore({
    reducer: { themeReducer, priorityReducer: (state = { priorities: [] }) => state },
  });
  const user = userEvent.setup();
  render(
    <Provider store={store}>
      <HomeMyTasksView />
    </Provider>
  );
  return user;
};

const COMPLETED_URL = 'filter=assigned-by-me&tab=completed';
const headers = () => screen.getAllByRole('columnheader').map(h => h.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  api.completed = page([task], 1);
});

describe('My Tasks > Assigned by me > Recently completed', () => {
  it('has its own columns and filters, without stat cards, status, priority or due date', () => {
    renderView(COMPLETED_URL);

    expect(headers()).toEqual(['ID', 'Task', 'Project', 'Assignee', 'Completed by', 'Completed']);
    const row = screen.getByText('Done 1').closest('tr') as HTMLElement;
    for (const text of ['WEB-7', 'Website', 'Alice Smith', 'Bob Jones', '2 hours ago']) {
      expect(within(row).getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: /Projects/ })).toBeInTheDocument();
    for (const absent of ['Total Tasks', 'Status', 'Priority', 'Due Date']) {
      expect(screen.queryByText(absent)).toBeNull();
    }
    expect(api.activeSkipped).toBe(true);
  });

  it('opens on Active and switches to the completed list', async () => {
    const user = renderView('filter=assigned-by-me');
    expect(screen.getByRole('tab', { name: 'Active' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Total Tasks')).toBeInTheDocument();
    expect(api.activeSkipped).toBe(false);

    await user.click(screen.getByRole('tab', { name: 'Recently completed' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Done 1');
    expect(screen.queryByText('Total Tasks')).toBeNull();
  });

  it.each(['', 'filter=assigned-me', 'tab=completed'])(
    'has no switch outside Assigned by me (%s)',
    search => {
      renderView(search);
      expect(screen.queryByRole('tablist')).toBeNull();
      expect(screen.queryByText('Done 1')).toBeNull();
    }
  );

  it('opens the task from its name', async () => {
    const user = renderView(COMPLETED_URL);
    await user.click(screen.getByRole('button', { name: 'Done 1' }));
    expect(openTask).toHaveBeenCalledWith('c1', 'p1');
  });

  it('pages and searches on the server, going back to page 1 on a new search', async () => {
    api.completed = page([task], 25);
    const user = renderView(COMPLETED_URL);
    expect(api.completedArg).toMatchObject({ index: 1, size: 10 });

    await user.click(screen.getByRole('button', { name: '2' }));
    expect(api.completedArg).toMatchObject({ index: 2 });

    fireEvent.change(screen.getByPlaceholderText('Search tasks...'), { target: { value: 'report' } });
    await waitFor(() => expect(api.completedArg).toMatchObject({ index: 1, search: 'report' }));
  });

  it.each([
    [/Projects/, /Website/, { projects: ['p1'] }],
    [/Assignee/, /Alice Smith/, { assignees: ['m1'] }],
  ])('filters on the server by %s', async (filter, option, expected) => {
    const user = renderView(COMPLETED_URL);
    await user.click(screen.getByRole('button', { name: filter }));
    await user.click(await screen.findByRole('checkbox', { name: option }));
    expect(api.completedArg).toMatchObject(expected);
  });

  it('offers to clear filters that match nothing', async () => {
    api.completed = page([], 0);
    const user = renderView(COMPLETED_URL);
    expect(screen.getByText('Nothing completed recently')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search tasks...'), { target: { value: 'zzz' } });
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByText('Nothing completed recently')).toBeInTheDocument());
    expect(screen.getByPlaceholderText('Search tasks...')).toHaveValue('');
  });

  it('shows a skeleton while loading', () => {
    api.completed = { isLoading: true };
    renderView(COMPLETED_URL);
    expect(screen.getByTestId('my-tasks-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('offers a retry when loading fails', async () => {
    api.completed = { isError: true };
    const user = renderView(COMPLETED_URL);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(api.refetch).toHaveBeenCalled();
  });
});
