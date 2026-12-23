import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAvatars = vi.fn();
const mockGetSubTasks = vi.fn();
const mockDeleteTask = vi.fn();

const { mockTaskDrawerState } = vi.hoisted(() => ({
  mockTaskDrawerState: {
    taskFormViewModel: { task: { sub_tasks_count: 1 } },
    selectedTaskId: 'task-1',
    taskHierarchyDepth: 0 as number | null,
  },
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: any) => any) =>
    selector({
      themeReducer: { mode: 'light' },
      projectReducer: { projectId: 'project-1' },
      taskDrawerReducer: mockTaskDrawerState,
    }),
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => vi.fn(),
}));

vi.mock('@/hooks/useTabSearchParam', () => ({
  default: () => ({ projectView: 'list' }),
}));

vi.mock('@/utils/session-helper', () => ({
  getUserSession: () => ({ id: 'user-1', team_id: 'team-1' }),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: null, connected: true }),
}));

vi.mock('@/components/avatars/avatars', () => ({
  default: (props: any) => {
    mockAvatars(props);
    return <div data-testid="avatars">avatars</div>;
  },
}));

vi.mock('@/features/tasks/tasks.slice', () => ({
  getCurrentGroup: () => ({ value: 'status' }),
  GROUP_BY_STATUS_VALUE: 'status',
  GROUP_BY_PRIORITY_VALUE: 'priority',
  GROUP_BY_PHASE_VALUE: 'phase',
  removeSubTask: vi.fn(),
}));

vi.mock('@/features/task-drawer/task-drawer.slice', () => ({
  setShowTaskDrawer: vi.fn(),
  setSelectedTaskId: vi.fn(),
  fetchTask: vi.fn(),
}));

vi.mock('@/features/board/board-slice', () => ({
  updateSubtask: vi.fn(),
}));

vi.mock('@/features/enhanced-kanban/enhanced-kanban.slice', () => ({
  updateEnhancedKanbanSubtask: vi.fn(),
}));

vi.mock('@/features/task-management/task-management.slice', () => ({
  deleteTask: vi.fn(),
  reorderSubtasks: vi.fn(),
}));

vi.mock('@/api/tasks/subtasks.api.service', () => ({
  subTasksApiService: {
    getSubTasks: (...args: unknown[]) => mockGetSubTasks(...args),
  },
}));

vi.mock('@/api/tasks/tasks.api.service', () => ({
  tasksApiService: {
    deleteTask: (...args: unknown[]) => mockDeleteTask(...args),
  },
}));

import SubTaskTable from './subtask-table';

describe('SubTaskTable', () => {
  beforeEach(() => {
    mockAvatars.mockClear();
    mockGetSubTasks.mockReset();
    mockDeleteTask.mockReset();
    mockTaskDrawerState.taskHierarchyDepth = 0;
  });

  it('renders a calm row: status icon, no filled pills, glyph only for High/Critical, reserved actions', () => {
    const subTasks = [
      {
        id: 'st-high',
        name: 'High priority item',
        priority_name: 'High',
        priority_color: '#ff7875',
        status_name: 'In Progress',
        status_color: '#1890ff',
        phase_name: 'Phase A',
        names: [],
      },
      {
        id: 'st-low',
        name: 'Low priority item',
        priority_name: 'Low',
        priority_color: '#52c41a',
        status_name: 'Done',
        status_color: '#52c41a',
        completed_at: '2026-01-01T00:00:00Z',
        names: [],
      },
    ];

    const { container } = render(
      <SubTaskTable
        subTasks={subTasks as any}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    // No AntD Tag pills for status / priority / phase.
    expect(container.querySelector('.ant-tag')).toBeNull();
    // Status shown as an icon whose accessible name is the status name.
    expect(screen.getByRole('img', { name: 'In Progress' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Done' })).toBeInTheDocument();
    // Priority glyph only for High / Critical.
    expect(screen.getByRole('img', { name: 'High' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Low' })).toBeNull();
    // Actions column is always rendered (space reserved) and reachable by keyboard focus.
    const row = container.querySelector('[data-drawer-subtask-id="st-high"]')!;
    expect(row.querySelector('.wl-subtask-actions')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: 'Delete' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0);
    // No horizontal-scroll scaffolding.
    expect(container.querySelector('.has-right-overflow')).toBeNull();
  });

  it('caps multiple assignees in the subtask row to keep the action column clear', () => {
    const subTasks = [
      {
        id: 'subtask-1',
        name: 'Write release notes',
        priority_name: 'High',
        priority_color: '#ff7875',
        status_name: 'In Progress',
        status_color: '#1890ff',
        names: [
          { name: 'Alice', team_member_id: 'm1' },
          { name: 'Bob', team_member_id: 'm2' },
          { name: 'Carol', team_member_id: 'm3' },
        ],
      },
    ];

    render(
      <SubTaskTable
        subTasks={subTasks as any}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    expect(screen.getByTestId('avatars')).toBeInTheDocument();
    expect(mockAvatars).toHaveBeenCalledWith(
      expect.objectContaining({
        members: expect.arrayContaining([
          expect.objectContaining({ name: 'Alice' }),
          expect.objectContaining({ name: 'Bob' }),
          expect.objectContaining({ name: 'Carol' }),
        ]),
        maxCount: 2,
        size: 18,
      })
    );
  });

  it('disables the add sub task button when task creation is restricted', () => {
    render(
      <SubTaskTable
        subTasks={[]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={false}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    expect(screen.getByRole('button', { name: /add new sub task/i })).toBeDisabled();
  });

  it('shows the add sub task button when task creation is allowed', () => {
    render(
      <SubTaskTable
        subTasks={[]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    expect(screen.getByRole('button', { name: /add new sub task/i })).toBeEnabled();
  });

  it('shows the add sub task button for a level 8 task (hierarchy depth 7)', () => {
    mockTaskDrawerState.taskHierarchyDepth = 7;

    render(
      <SubTaskTable
        subTasks={[]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    expect(screen.getByRole('button', { name: /add new sub task/i })).toBeEnabled();
  });

  it('hides the add sub task button for a level 9 task (hierarchy depth 8)', () => {
    mockTaskDrawerState.taskHierarchyDepth = 8;

    render(
      <SubTaskTable
        subTasks={[]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    expect(screen.queryByRole('button', { name: /add new sub task/i })).not.toBeInTheDocument();
    expect(screen.getByText(/maximum nesting depth \(9 levels\) reached/i)).toBeInTheDocument();
  });

  it('lazily expands nested subtasks in a tree up to level 9 and hides expand on level 9', async () => {
    // Open a level 7 task (depth 6): direct child is level 8 (depth 7), its child is level 9 (depth 8)
    mockTaskDrawerState.taskHierarchyDepth = 6;
    mockGetSubTasks.mockResolvedValue({
      done: true,
      body: [
        {
          id: 'subtask-l9',
          name: 'Level 9 child',
          priority_name: 'Medium',
          priority_color: '#1890ff',
          status_name: 'To Do',
          status_color: '#cccccc',
          sub_tasks_count: 1,
          names: [],
        },
      ],
    });

    const { container } = render(
      <SubTaskTable
        subTasks={[
          {
            id: 'subtask-l8',
            name: 'Level 8 child',
            priority_name: 'High',
            priority_color: '#ff7875',
            status_name: 'To Do',
            status_color: '#cccccc',
            sub_tasks_count: 1,
            names: [],
          } as any,
        ]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    const expandL8 = container.querySelector('[data-drawer-subtask-expand="subtask-l8"]');
    expect(expandL8).not.toBeNull();
    fireEvent.click(expandL8!);

    await waitFor(() => {
      expect(screen.getByText('Level 9 child')).toBeInTheDocument();
    });
    expect(mockGetSubTasks).toHaveBeenCalledWith('subtask-l8');
    // Level 9 child (depth 8) must NOT render an expand button even if sub_tasks_count > 0
    expect(container.querySelector('[data-drawer-subtask-expand="subtask-l9"]')).toBeNull();
  });

  it('hides the add sub task button while hierarchy depth is unknown (fail closed)', () => {
    mockTaskDrawerState.taskHierarchyDepth = null;

    render(
      <SubTaskTable
        subTasks={[]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    expect(screen.queryByRole('button', { name: /add new sub task/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/maximum nesting depth/i)).not.toBeInTheDocument();
  });

  it('decrements parent sub_tasks_count and collapses expand control when deleting last nested child', async () => {
    mockTaskDrawerState.taskHierarchyDepth = 0;
    mockDeleteTask.mockResolvedValue({ done: true });
    mockGetSubTasks.mockResolvedValue({
      done: true,
      body: [
        {
          id: 'subtask-l3',
          name: 'Only nested child',
          priority_name: 'Low',
          priority_color: '#1890ff',
          status_name: 'To Do',
          status_color: '#cccccc',
          sub_tasks_count: 0,
          names: [],
        },
      ],
    });

    const { container } = render(
      <SubTaskTable
        subTasks={[
          {
            id: 'subtask-l2',
            name: 'Parent subtask',
            priority_name: 'High',
            priority_color: '#ff7875',
            status_name: 'To Do',
            status_color: '#cccccc',
            sub_tasks_count: 1,
            names: [],
          } as any,
        ]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    const expandL2 = container.querySelector('[data-drawer-subtask-expand="subtask-l2"]');
    expect(expandL2).not.toBeNull();
    fireEvent.click(expandL2!);

    await waitFor(() => {
      expect(screen.getByText('Only nested child')).toBeInTheDocument();
    });

    const childRow = container.querySelector('[data-drawer-subtask-id="subtask-l3"]');
    expect(childRow).not.toBeNull();
    const childDeleteTrigger = childRow!.querySelector('.anticon-delete')?.closest('button');
    expect(childDeleteTrigger).not.toBeNull();
    fireEvent.click(childDeleteTrigger!);

    const confirmBtn = await screen.findByRole('button', { name: /yes/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockDeleteTask).toHaveBeenCalledWith('subtask-l3');
      expect(screen.queryByText('Only nested child')).not.toBeInTheDocument();
      expect(container.querySelector('[data-drawer-subtask-expand="subtask-l2"]')).toBeNull();
    });
  });

  it('shows inline error with retry button when lazy nested subtask fetch fails', async () => {
    mockTaskDrawerState.taskHierarchyDepth = 0;
    mockGetSubTasks.mockRejectedValueOnce(new Error('Network error'));

    const { container } = render(
      <SubTaskTable
        subTasks={[
          {
            id: 'subtask-err',
            name: 'Parent with failing children',
            priority_name: 'High',
            priority_color: '#ff7875',
            status_name: 'To Do',
            status_color: '#cccccc',
            sub_tasks_count: 1,
            names: [],
          } as any,
        ]}
        loadingSubTasks={false}
        refreshSubTasks={vi.fn()}
        canCreateTask={true}
        t={(key: string, opts?: any) => opts?.defaultValue ?? key}
      />
    );

    const expandBtn = container.querySelector('[data-drawer-subtask-expand="subtask-err"]');
    expect(expandBtn).not.toBeNull();
    fireEvent.click(expandBtn!);

    await waitFor(() => {
      expect(container.querySelector('[data-drawer-subtask-error="subtask-err"]')).not.toBeNull();
    });
  });
});
