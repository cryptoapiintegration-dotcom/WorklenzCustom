import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import themeReducer from '@/features/theme/themeSlice';
import { HomeWidgetProvider } from '../home-widgets/HomeWidgetContext';
import { HomeAssignedByMeWidget } from './HomeAssignedByMeWidget';
import type { HomeColumn } from '../home-layout/homeLayout';

// No i18n instance in tests: resolve each key to its `defaultValue`, interpolating {{vars}}.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, string> = {}) =>
      (options.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name] ?? '')),
  }),
  // The completed tab's date helpers import the app's i18n setup, which registers this plugin.
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

const openTask = vi.hoisted(() => vi.fn());
vi.mock('../home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => openTask }));

const query = vi.hoisted(() => ({ tasks: [] as unknown[], total: 0, lastArg: undefined as unknown }));
const completed = vi.hoisted(() => ({
  result: {} as Record<string, unknown>,
  lastArg: undefined as unknown,
  refetch: vi.fn(),
}));
vi.mock('@/api/home-page/home-page.api.service', () => ({
  useGetCompletedAssignedByMeQuery: (arg: unknown) => {
    completed.lastArg = arg;
    return { isLoading: false, isError: false, refetch: completed.refetch, ...completed.result };
  },
  useGetMyTasksQuery: (arg: unknown) => {
    query.lastArg = arg;
    return { data: { body: { tasks: query.tasks, total: query.total } }, isLoading: false, isError: false, refetch: vi.fn() };
  },
  useGetTaskFilterOptionsQuery: () => ({
    data: {
      body: {
        projects: [{ project_id: 'p1', project_name: 'Website' }],
        statuses: [],
        assignees: [{ team_member_id: 'm1', name: 'Alice Smith' }],
      },
    },
  }),
}));

// The real picker edits the due date over a socket; here it only has to show it.
vi.mock('@/components/home-tasks/taskDatePicker/home-tasks-date-picker', () => ({
  default: ({ record }: { record: { end_date?: string | null } }) => <span>{record.end_date ? 'Jan 5' : 'Set Due Date'}</span>,
}));

// The real modal needs sockets and the team; the widget only has to open it.
vi.mock('../task-list/HomeAddTaskModal', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div role="dialog">New Task</div> : null),
}));

const makeTask = (i: number, over: Record<string, unknown> = {}) => ({
  id: `t${i}`,
  name: `Task ${i}`,
  project_id: 'p1',
  project_name: 'Website',
  project_color: '#1677ff',
  end_date: '2030-01-05',
  assignees: [{ team_member_id: `m${i}`, name: 'Alice Smith' }],
  ...over,
});

const renderWidget = (column: HomeColumn | null) => {
  const store = configureStore({ reducer: { themeReducer } });
  render(
    <Provider store={store}>
      <HomeWidgetProvider
        value={{
          id: 'assigned-by-me',
          title: 'Tasks assigned by me',
          column,
          actions: { otherColumn: 'side', canRemove: true, onMoveToOtherColumn: () => {}, onRemove: () => {} },
        }}
      >
        <HomeAssignedByMeWidget />
      </HomeWidgetProvider>
    </Provider>
  );
};

const COMPLETED_AT = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

const makeCompletedTask = (i: number, over: Record<string, unknown> = {}) => ({
  id: `c${i}`,
  name: `Done ${i}`,
  project_id: 'p1',
  project_name: 'Website',
  project_color: '#1677ff',
  completed_at: COMPLETED_AT,
  completed_by: { team_member_id: 'm9', name: 'Bob Jones', color_code: '#000000' },
  assignees: [{ team_member_id: 'm1', name: 'Alice Smith' }],
  ...over,
});

const showCompleted = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Recently completed' }));
  return user;
};

beforeEach(() => {
  vi.clearAllMocks();
  completed.result = {
    data: { body: { tasks: [makeCompletedTask(1), makeCompletedTask(2, { completed_by: null })], total: 2 } },
  };
  query.tasks = [makeTask(1), makeTask(2, { assignees: [], end_date: null })];
  query.total = 2;
});

describe('HomeAssignedByMeWidget', () => {
  it('asks for up to 50 tasks in one go, assigned by the user', () => {
    renderWidget('main');
    expect(query.lastArg).toMatchObject({ tasks_group_by: 1, index: 1, size: 50 });
  });

  it('in the main area, is a table with task, assignee, project and due date on one row', () => {
    renderWidget('main');
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual([
      'Task Name',
      'Assignee',
      'Project',
      'Due Date',
    ]);

    const first = screen.getByText('Task 1').closest('tr') as HTMLElement;
    expect(within(first).getByText('Alice Smith')).toBeInTheDocument();
    expect(within(first).getByText('Website')).toBeInTheDocument();
    expect(within(first).getByText('Jan 5')).toBeInTheDocument();

    // No assignee still leaves its cell, so the columns stay lined up.
    const second = screen.getByText('Task 2').closest('tr') as HTMLElement;
    expect(within(second).getAllByRole('cell')).toHaveLength(4);
    expect(within(second).getByText('—')).toBeInTheDocument();
  });

  it('never scrolls sideways: the table area clips instead of scrolling horizontally', () => {
    renderWidget('main');
    const scroller = screen.getByRole('table').closest('[data-widget-data]') as HTMLElement;
    expect(scroller.style.overflowX).toBe('hidden');
  });

  it('has the project filter of the priorities table, and an assignee one', async () => {
    const user = userEvent.setup();
    renderWidget('main');
    expect(document.querySelectorAll('.ant-table-filter-trigger')).toHaveLength(2);

    await user.click(within(screen.getByRole('columnheader', { name: /Project/ })).getByRole('button'));
    await user.click(await screen.findByText('Website', { selector: '.ant-dropdown-menu-title-content span, .ant-dropdown-menu-title-content, span' }));
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(query.lastArg).toMatchObject({ projectIds: ['p1'], tasks_group_by: 1, size: 50 });
  });

  it('sorts from the headings, and a cleared sort goes back to soonest due first', async () => {
    const user = userEvent.setup();
    renderWidget('main');
    expect(query.lastArg).toMatchObject({ sortField: 'end_date', sortOrder: 'asc' });

    const heading = () => screen.getByRole('columnheader', { name: /Project/ });
    await user.click(heading());
    expect(query.lastArg).toMatchObject({ sortField: 'project_name', sortOrder: 'asc' });
    await user.click(heading());
    expect(query.lastArg).toMatchObject({ sortField: 'project_name', sortOrder: 'desc' });
    await user.click(heading());
    expect(query.lastArg).toMatchObject({ sortField: 'end_date', sortOrder: 'asc' });
  });

  it.each([['side' as const], [null]])('in %s keeps the compact two-line list, with no table, filters or sorting', column => {
    renderWidget(column);
    expect(screen.queryByRole('table')).toBeNull();
    expect(query.lastArg).toMatchObject({ sortField: 'end_date', sortOrder: 'asc' });
    expect(query.lastArg).not.toHaveProperty('projectIds');
    const first = screen.getByText('Task 1').closest('button') as HTMLElement;
    expect(within(first).getByText('Website')).toBeInTheDocument();
    expect(within(first).getByText('Jan 5')).toBeInTheDocument();
  });

  it('opens the task when its row is clicked', async () => {
    const user = userEvent.setup();
    renderWidget('main');
    await user.click(screen.getByText('Task 1'));
    expect(openTask).toHaveBeenCalledWith('t1', 'p1');
  });

  it('has an Assign new task entry in its menu that opens the task form', async () => {
    const user = userEvent.setup();
    renderWidget('main');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tasks assigned by me options' }));
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      'Assign new task',
      'Move to side panel',
      'Remove widget',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Assign new task' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('New Task');
  });

  it('offers Assign new task from the empty state too', async () => {
    const user = userEvent.setup();
    query.tasks = [];
    query.total = 0;
    renderWidget('main');
    await user.click(screen.getByRole('button', { name: 'Assign new task' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('goes to My Tasks, on Assigned by me, from View all', async () => {
    const user = userEvent.setup();
    query.total = 31;
    renderWidget('main');
    await user.click(screen.getByRole('button', { name: 'View all assigned tasks (31)' }));
    expect(navigate).toHaveBeenCalledWith('/worklenz/home/my-tasks?filter=assigned-by-me');
  });

  it('opens on the Active tab', () => {
    renderWidget('main');
    expect(screen.getByRole('tab', { name: 'Active' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Task 1');
    expect(screen.queryByText('Done 1')).toBeNull();
  });

  it('in the main area, lists recently completed tasks as a table', async () => {
    renderWidget('main');
    await showCompleted();

    expect(completed.lastArg).toEqual({ index: 1, size: 50 });
    expect(screen.queryByText('Task 1')).toBeNull();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual([
      'Task Name',
      'Assignee',
      'Project',
      'Completed by',
      'Completed',
    ]);
    const first = screen.getByText('Done 1').closest('tr') as HTMLElement;
    expect(within(first).getByText('Alice Smith')).toBeInTheDocument();
    expect(within(first).getByText('Website')).toBeInTheDocument();
    expect(within(first).getByText('Bob Jones')).toBeInTheDocument();
    expect(within(first).getByText('2 hours ago')).toHaveAttribute('dateTime', COMPLETED_AT);
    // Nobody to name: the cell stays, without a name.
    const second = screen.getByText('Done 2').closest('tr') as HTMLElement;
    expect(within(second).queryByText('Bob Jones')).toBeNull();
    expect(within(second).getByText('—')).toBeInTheDocument();
  });

  it('in the side panel, lists them as rows and omits an unknown completer', async () => {
    renderWidget('side');
    await showCompleted();

    expect(screen.queryByRole('table')).toBeNull();
    const first = screen.getByText('Done 1').closest('button') as HTMLElement;
    expect(within(first).getByText('Website')).toBeInTheDocument();
    expect(within(first).getByText('Alice Smith')).toBeInTheDocument();
    expect(within(first).getByText('Completed by Bob Jones')).toBeInTheDocument();
    expect(within(first).getByText('2 hours ago')).toBeInTheDocument();
    const second = screen.getByText('Done 2').closest('button') as HTMLElement;
    expect(within(second).queryByText(/Completed by/)).toBeNull();
  });

  it('shows the exact completion time in a tooltip', async () => {
    renderWidget('side');
    const user = await showCompleted();
    await user.hover(screen.getAllByText('2 hours ago')[0]);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(String(new Date(COMPLETED_AT).getFullYear()));
  });

  it.each([['main' as const], ['side' as const]])('in %s opens a completed task on click', async column => {
    renderWidget(column);
    const user = await showCompleted();
    await user.click(screen.getByText('Done 1'));
    expect(openTask).toHaveBeenCalledWith('c1', 'p1');
  });

  it('goes to My Tasks, on the completed tab, from View all', async () => {
    renderWidget('main');
    const user = await showCompleted();
    await user.click(screen.getByRole('button', { name: 'View all completed tasks (2)' }));
    expect(navigate).toHaveBeenCalledWith('/worklenz/home/my-tasks?filter=assigned-by-me&tab=completed');
  });

  it('says so when nothing was completed recently', async () => {
    completed.result = { data: { body: { tasks: [], total: 0 } } };
    renderWidget('main');
    await showCompleted();
    expect(screen.getByText('No tasks you assigned to others were completed in the last 14 days.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the loader while the completed tasks load', async () => {
    completed.result = { isLoading: true };
    renderWidget('main');
    await showCompleted();
    expect(screen.getByRole('tabpanel').querySelector('[data-widget-data]')).not.toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('offers a retry when the completed tasks fail to load', async () => {
    completed.result = { isError: true };
    renderWidget('main');
    const user = await showCompleted();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(completed.refetch).toHaveBeenCalled();
  });
});
