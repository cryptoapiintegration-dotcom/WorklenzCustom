import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCompleteSprint = vi.fn();

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts?.defaultValue && typeof opts.defaultValue === 'string') {
        return opts.defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts[k] ?? ''));
      }
      return key;
    },
    i18n: { language: 'en' },
  }),
}));

vi.mock('@/shared/antd-imports', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
  DatePicker: { RangePicker: () => null },
  Dropdown: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  PlusOutlined: () => null,
  Tooltip: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  theme: {
    useToken: () => ({
      token: {
        colorTextSecondary: '#666',
        colorBorderSecondary: '#d9d9d9',
        colorPrimaryBg: '#e6f4ff',
        colorFillQuaternary: '#fafafa',
        colorBgContainer: '#fff',
        colorPrimary: '#1677ff',
        colorText: '#000',
      },
    }),
  },
}));

vi.mock('@heroicons/react/24/outline', () => ({
  ChevronRightIcon: () => null,
  EllipsisHorizontalIcon: () => null,
  PencilIcon: () => null,
}));

vi.mock('@/features/task-management/task-management.slice', () => ({
  selectAllTasksArray: (state: { taskManagement: { ids: string[]; entities: Record<string, unknown> } }) =>
    state.taskManagement.ids.map(id => state.taskManagement.entities[id]),
}));

vi.mock('@/features/projects/singleProject/phase/phases.slice', () => ({
  updateSprintDetails: vi.fn(),
}));

vi.mock('@/components/task-management/sprint-form-modal', () => ({
  SprintFormModal: () => null,
  SprintStatusChip: ({ status }: { status: string }) => <span>{status}</span>,
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => vi.fn(),
}));

vi.mock('@/hooks/useSprintActions', () => ({
  useSprintActions: () => ({
    completeSprint: (...args: unknown[]) => mockCompleteSprint(...args),
    createSprint: vi.fn(),
    sprintModalContextHolder: null,
  }),
}));

vi.mock('@/hooks/useProjectTabNavigation', () => ({
  useProjectTabNavigation: () => ({ goToProjectTab: vi.fn() }),
}));

let mockEntities: Record<string, { id: string; status: string; story_points?: number; assignees: string[] }> = {
  't-todo': { id: 't-todo', status: 'st-todo', story_points: 5, assignees: [] },
  't-done': { id: 't-done', status: 'st-done', story_points: 3, assignees: ['u1'] },
  't-cancelled': {
    id: 't-cancelled',
    status: 'st-cancelled',
    story_points: 8,
    assignees: [],
  },
};

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      taskManagement: {
        ids: ['t-todo', 't-done', 't-cancelled'],
        entities: mockEntities,
      },
      taskStatusReducer: {
        status: [
          { id: 'st-todo', name: 'To Do', is_done: false, is_cancelled: false },
          { id: 'st-done', name: 'Done', is_done: true, is_cancelled: false },
          { id: 'st-cancelled', name: 'Cancelled', is_done: false, is_cancelled: true },
        ],
      },
      phaseReducer: {
        phaseList: [{ id: 'sprint-1', name: 'Sprint 1', sprint_status: 'active' }],
      },
    }),
}));

import { SprintSectionHeader } from './SprintSectionHeader';

describe('SprintSectionHeader Cancelled status exclusion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEntities = {
      't-todo': { id: 't-todo', status: 'st-todo', story_points: 5, assignees: [] },
      't-done': { id: 't-done', status: 'st-done', story_points: 3, assignees: ['u1'] },
      't-cancelled': {
        id: 't-cancelled',
        status: 'st-cancelled',
        story_points: 8,
        assignees: [],
      },
    };
  });

  it('excludes Cancelled tasks from totalPoints and incomplete count on Complete sprint', () => {
    render(
      <SprintSectionHeader
        sprint={{
          id: 'sprint-1',
          name: 'Sprint 1',
          color_code: '#1890ff',
          sort_index: 0,
          sprint_status: 'active',
        }}
        taskIds={['t-todo', 't-done', 't-cancelled']}
        isCollapsed={false}
        onToggle={vi.fn()}
        projectId="proj-1"
        canManage
      />
    );

    // 3 done pts out of 8 total pts (5 todo + 3 done; 8 cancelled pts excluded)
    expect(screen.getByText('3/8 pts completed')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Complete sprint' }));
    // Only t-todo (1 task) is incomplete; t-done and t-cancelled are excluded
    expect(mockCompleteSprint).toHaveBeenCalledWith('sprint-1', 1);
  });

  it('excludes Cancelled tasks from completed count when totalPoints is 0', () => {
    mockEntities = {
      't-todo': { id: 't-todo', status: 'st-todo', story_points: 0, assignees: [] },
      't-done': { id: 't-done', status: 'st-done', story_points: 0, assignees: ['u1'] },
      't-cancelled': { id: 't-cancelled', status: 'st-cancelled', story_points: 0, assignees: [] },
    };

    render(
      <SprintSectionHeader
        sprint={{
          id: 'sprint-1',
          name: 'Sprint 1',
          color_code: '#1890ff',
          sort_index: 0,
          sprint_status: 'active',
        }}
        taskIds={['t-todo', 't-done', 't-cancelled']}
        isCollapsed={false}
        onToggle={vi.fn()}
        projectId="proj-1"
        canManage
      />
    );

    // 1 done out of 2 active tasks (t-cancelled excluded)
    expect(screen.getByText('1/2 completed')).toBeInTheDocument();
  });
});
