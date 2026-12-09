import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Task } from '@/types/task-management.types';
import { MAX_TASK_LEVELS } from './constants/hierarchy';

interface TestState {
  taskManagement: { entities: Record<string, Task> };
  taskReducer: { priorities: string[] };
  priorityReducer: { priorities: Array<{ id: string; value: number }> };
}

const { state } = vi.hoisted(() => ({
  state: {
    taskManagement: { entities: {} },
    taskReducer: { priorities: [] },
    priorityReducer: { priorities: [] },
  } as TestState,
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: TestState) => unknown) => selector(state),
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => vi.fn(),
}));

vi.mock('@/features/task-management/task-management.selectors', () => ({
  selectTaskListMemberIds: () => [],
  selectTaskListLabelIds: () => [],
}));

vi.mock('@/features/task-management/task-management.slice', () => ({
  selectTaskById: (s: TestState, id: string) => s.taskManagement.entities[id],
  selectSubtaskLoading: () => false,
  createSubtask: vi.fn(),
  fetchSubTasks: vi.fn(),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: null, connected: false }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ id: 'user-1', name: 'Tester', team_id: 'team-1' }),
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  }),
}));

vi.mock('./TaskRow', () => ({
  default: ({ taskId, depth }: { taskId: string; depth?: number }) => (
    <div data-testid={`task-row-${taskId}`} data-depth={depth}>
      {taskId}
    </div>
  ),
}));

vi.mock('./SubtaskLoadingSkeleton', () => ({
  default: () => <div data-testid="subtask-skeleton" />,
}));

import TaskRowWithSubtasks from './TaskRowWithSubtasks';

const makeTask = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  name: id,
  title: id,
  status: 'todo',
  priority: 'medium',
  created_at: '',
  updated_at: '',
  sub_tasks: [],
  sub_tasks_count: 0,
  show_sub_tasks: false,
  ...overrides,
});

describe('TaskRowWithSubtasks 9-level hierarchy', () => {
  beforeEach(() => {
    state.taskManagement.entities = {};
  });

  it('allows level 8 (depth 7) to expand level 9 subtasks and show the add subtask row', () => {
    const level9Task = makeTask('level-9', {
      parent_task_id: 'level-8',
      show_sub_tasks: false,
    });
    const level8Task = makeTask('level-8', {
      parent_task_id: 'level-7',
      show_sub_tasks: true,
      sub_tasks_count: 1,
      sub_tasks: [level9Task],
    });
    state.taskManagement.entities = {
      'level-8': level8Task,
      'level-9': level9Task,
    };

    const { container } = render(
      <TaskRowWithSubtasks
        taskId="level-8"
        projectId="project-1"
        visibleColumns={[{ id: 'title', width: '350px' }]}
        depth={MAX_TASK_LEVELS - 2}
        canCreateTask={true}
      />
    );

    expect(screen.getByTestId('task-row-level-8')).toHaveAttribute('data-depth', '7');
    expect(screen.getByTestId('task-row-level-9')).toHaveAttribute('data-depth', '8');
    expect(screen.getByRole('button', { name: /addSubTaskText/i })).toBeInTheDocument();

    // Level 8 (depth 7 -> palette slot 1) and Level 9 (depth 8 -> palette slot 2) render flat
    // without nested wrappers so table columns stay aligned with the header.
    const wrappers = container.querySelectorAll('.subtask-row-wrapper');
    expect(wrappers).toHaveLength(2);
    expect(wrappers[0].querySelector('.subtask-row-wrapper')).toBeNull();
    expect(wrappers[1].className).toContain('tl-subtask-bg-2');
    expect(wrappers[1].querySelector('.bg-violet-400')).not.toBeNull();
  });

  it('hides the add subtask row and does not render children at level 9 (depth 8)', () => {
    const level10Task = makeTask('level-10', { parent_task_id: 'level-9' });
    const level9Task = makeTask('level-9', {
      parent_task_id: 'level-8',
      show_sub_tasks: true,
      sub_tasks_count: 1,
      sub_tasks: [level10Task],
    });
    state.taskManagement.entities = {
      'level-9': level9Task,
      'level-10': level10Task,
    };

    render(
      <TaskRowWithSubtasks
        taskId="level-9"
        projectId="project-1"
        visibleColumns={[{ id: 'title', width: '350px' }]}
        depth={MAX_TASK_LEVELS - 1}
        canCreateTask={true}
      />
    );

    expect(screen.getByTestId('task-row-level-9')).toHaveAttribute('data-depth', '8');
    expect(screen.queryByTestId('task-row-level-10')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /addSubTaskText/i })).not.toBeInTheDocument();
  });
});
