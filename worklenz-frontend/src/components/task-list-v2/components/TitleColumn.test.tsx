import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/task-management.types';
import { MAX_TASK_LEVELS } from '../constants/hierarchy';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => vi.fn(),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: any) => unknown) =>
    selector({
      taskManagement: { groups: [] },
      projectReducer: { project: { project_type: 'standard' } },
      taskDrawerReducer: { showTaskDrawer: false, selectedTaskId: null },
    }),
}));

vi.mock('@/features/task-management/task-management.slice', () => ({
  toggleTaskExpansion: vi.fn(),
  fetchSubTasks: vi.fn(),
  selectGroups: () => [],
  duplicateTask: vi.fn(),
}));

vi.mock('@/features/task-drawer/task-drawer.slice', () => ({
  fetchTask: vi.fn(),
  setNavigationContext: vi.fn(),
  setSelectedTaskId: vi.fn(),
  setShowTaskDrawer: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

vi.mock('./TaskContextMenu', () => ({
  default: () => null,
}));

vi.mock('./CopyTaskToProjectModal', () => ({
  default: () => null,
}));

vi.mock('@/api/tasks/task-duplicate.api.service', () => ({
  default: {},
}));

vi.mock('@/components/projects/software/issue-type-badge', () => ({
  IssueTypeBadge: () => null,
}));

vi.mock('./IssueTypePicker', () => ({
  IssueTypePicker: () => null,
}));

import { TitleColumn } from './TitleColumn';

const baseTask: Task = {
  id: 'task-deep',
  name: 'Deep subtask',
  title: 'Deep subtask',
  status: 'todo',
  priority: 'medium',
  created_at: '',
  updated_at: '',
  parent_task_id: 'parent-task',
  sub_tasks_count: 2,
  show_sub_tasks: false,
};

describe('TitleColumn 9-level hierarchy', () => {
  it('shows expand toggle, subtask count badge, and 16px (w-4) indentation at level 8 (depth 7)', () => {
    const { container } = render(
      <TitleColumn
        width="350px"
        task={baseTask}
        projectId="project-1"
        isSubtask={true}
        taskDisplayName="Level 8 subtask"
        editTaskName={false}
        taskName="Level 8 subtask"
        onEditTaskName={vi.fn()}
        onTaskNameChange={vi.fn()}
        onTaskNameSave={vi.fn()}
        onCancelEdit={vi.fn()}
        depth={MAX_TASK_LEVELS - 2}
      />
    );

    expect(screen.getByRole('button', { name: 'taskInfoTab.subTasks.title' })).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(container.querySelectorAll('div.w-2.sm\\:w-4.flex-shrink-0')).toHaveLength(7);
    expect(container.querySelectorAll('div.w-6.flex-shrink-0')).toHaveLength(0);
  });

  it('hides expand toggle and subtask count badge at level 9 (depth 8)', () => {
    const { container } = render(
      <TitleColumn
        width="350px"
        task={baseTask}
        projectId="project-1"
        isSubtask={true}
        taskDisplayName="Level 9 subtask"
        editTaskName={false}
        taskName="Level 9 subtask"
        onEditTaskName={vi.fn()}
        onTaskNameChange={vi.fn()}
        onTaskNameSave={vi.fn()}
        onCancelEdit={vi.fn()}
        depth={MAX_TASK_LEVELS - 1}
      />
    );

    expect(screen.queryByRole('button', { name: 'taskInfoTab.subTasks.title' })).not.toBeInTheDocument();
    expect(screen.queryByText('2')).not.toBeInTheDocument();
    expect(container.querySelectorAll('div.w-2.sm\\:w-4.flex-shrink-0')).toHaveLength(8);
    expect(container.querySelector('[data-expand-placeholder="true"]')).toBeInTheDocument();
  });
});
