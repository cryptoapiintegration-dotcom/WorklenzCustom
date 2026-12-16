import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InputRef } from '@/shared/antd-imports';
import TaskDrawerTitleSection from './task-drawer-title-section';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  socketEmit: vi.fn(),
  state: {
    taskDrawerReducer: {
      taskFormViewModel: {
        task: { id: 'task-1', name: 'Chain 01 - L1', parent_task_id: null },
      },
      selectedTaskId: 'task-1',
      loadingTask: false,
    },
    projectReducer: {
      project: { name: 'Test Project', project_type: 'default' },
    },
    taskManagement: {
      entities: {
        'task-1': { id: 'task-1', title: 'Chain 01 - L1' },
      } as Record<string, { id: string; title?: string; name?: string } | undefined>,
    },
  },
}));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit: mocks.socketEmit }, connected: true }),
}));

vi.mock('@/app/store', () => ({
  store: {
    getState: () => mocks.state,
  },
}));

vi.mock('@/features/task-drawer/task-drawer.slice', () => ({
  updateSelectedTaskName: (payload: unknown) => ({
    type: 'taskDrawer/updateSelectedTaskName',
    payload,
  }),
}));

vi.mock('@/features/task-management/task-management.slice', () => ({
  updateTask: (payload: unknown) => ({
    type: 'taskManagement/updateTask',
    payload,
  }),
}));

vi.mock('../task-hierarchy-breadcrumb/task-hierarchy-breadcrumb', () => ({
  default: () => null,
}));

const t = ((key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key) as never;

describe('TaskDrawerTitleSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.taskDrawerReducer = {
      taskFormViewModel: {
        task: { id: 'task-1', name: 'Chain 01 - L1', parent_task_id: null },
      },
      selectedTaskId: 'task-1',
      loadingTask: false,
    };
    mocks.state.taskManagement.entities = {
      'task-1': { id: 'task-1', title: 'Chain 01 - L1' },
    };
  });

  it('keeps the title input mounted when cleared to empty string even if loadingTask becomes true', () => {
    const inputRef = createRef<InputRef | null>();
    const { container, rerender } = render(
      <TaskDrawerTitleSection inputRef={inputRef} t={t} canCreateTask={true} />
    );

    const display = container.querySelector('.task-name-display');
    expect(display).not.toBeNull();
    fireEvent.click(display!);

    const input = container.querySelector('.task-name-input input') as HTMLInputElement | null;
    expect(input).not.toBeNull();

    // Simulate clearing the name (e.g. Ctrl+A + Backspace) while a background fetchTask sets loadingTask=true
    fireEvent.change(input!, { target: { value: '' } });
    mocks.state.taskDrawerReducer = {
      taskFormViewModel: {
        task: { id: 'task-1', name: '', parent_task_id: null },
      },
      selectedTaskId: 'task-1',
      loadingTask: true,
    };
    mocks.state.taskManagement.entities['task-1'] = { id: 'task-1', title: '' };

    rerender(<TaskDrawerTitleSection inputRef={inputRef} t={t} canCreateTask={true} />);

    expect(container.querySelector('.task-name-input input')).not.toBeNull();
    expect(container.querySelector('.ant-skeleton')).toBeNull();

    fireEvent.change(container.querySelector('.task-name-input input')!, {
      target: { value: 'Chain 01 - L1 [E1]' },
    });
    expect((screen.getByDisplayValue('Chain 01 - L1 [E1]') as HTMLInputElement).value).toBe(
      'Chain 01 - L1 [E1]'
    );
  });
});
