import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Form } from 'antd';

const projectState = vi.hoisted(() => ({ projectType: 'standard' as string }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      projectReducer: { project: { project_type: projectState.projectType } },
      themeReducer: { mode: 'light' },
    }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ team_id: 'team-1' }) }),
}));
vi.mock('@/hooks/useTaskDrawerStatuses', () => ({ useTaskDrawerStatuses: () => [] }));
vi.mock('@/lib/project/software-project', () => ({
  isSoftwareProjectType: (type?: string) => type === 'software',
}));
vi.mock('@/config/theme.config', () => ({ getPropertyControlTheme: () => ({}) }));
vi.mock('@/components/avatars/avatars', () => ({
  default: ({ members }: { members: unknown[] }) => <span data-testid="avatars">{members.length}</span>,
}));

// Field components are covered by their own tests; stubs keep this test about the form wiring.
const stub = vi.hoisted(
  () => (testId: string) => ({ default: () => <div data-testid={testId} /> })
);
vi.mock('./notify-member-selector', () => stub('notify'));
vi.mock('./details/task-drawer-phase-selector/task-drawer-phase-selector', () => ({
  default: () => (
    <Form.Item label="Phase">
      <div data-testid="phase" />
    </Form.Item>
  ),
}));
vi.mock('./details/task-drawer-key/task-drawer-key', () => stub('task-key'));
vi.mock('./details/task-drawer-labels/task-drawer-labels', () => stub('labels'));
vi.mock('./details/task-drawer-assignee-selector/task-drawer-assignee-selector', () => ({
  default: ({ ariaLabel }: { ariaLabel?: string }) => (
    <button type="button" data-testid="assignee-trigger" aria-label={ariaLabel} />
  ),
}));
vi.mock('./details/task-drawer-due-date/task-drawer-due-date', async () => {
  const { DetailsField } = await import('./details/details-field');
  return {
    default: () => (
      <>
        <DetailsField name="dueDate"><div data-testid="due-date" /></DetailsField>
        <DetailsField name="dueTime"><div data-testid="due-time" /></DetailsField>
      </>
    ),
  };
});
vi.mock('./details/task-drawer-estimation/task-drawer-estimation', () => stub('estimation'));
vi.mock('./details/task-drawer-story-points/task-drawer-story-points', () => stub('story-points'));
vi.mock('./details/task-drawer-priority-selector/task-drawer-priority-selector', () => stub('priority'));
vi.mock('./details/task-drawer-billable/task-drawer-billable', () => stub('billable'));
vi.mock('./details/task-drawer-progress/task-drawer-progress', () => stub('progress'));
vi.mock('./details/task-drawer-recurring-config/task-drawer-recurring-config', () => stub('recurring'));
vi.mock('./details/task-drawer-epic-selector/task-drawer-epic-selector', () => stub('epic'));
vi.mock('./details/task-drawer-release-selector/task-drawer-release-selector', () => stub('release'));
vi.mock('./details/task-drawer-blocked/task-drawer-blocked', () => stub('blocked'));
vi.mock('@/components/task-drawer/task-drawer-status-dropdown/task-drawer-status-dropdown', () =>
  stub('status')
);

import TaskDetailsForm from './task-details-form';
import { getDetailsSummaryState } from './details/details-summary-state';

const viewModel = {
  task: {
    id: 'task-1',
    task_key: 'TAS-1',
    priority_id: 'high',
    assignee_names: [{ name: 'Ada Lovelace' }, { name: 'Alan Turing' }],
    labels: [],
    total_hours: 0,
    total_minutes: 0,
    billable: true,
    end_date: '2026-12-24',
    sub_tasks_count: 0,
  },
  priorities: [{ id: 'high', name: 'High', value: '2' }],
  phases: [],
} as any;

const summaryState = getDetailsSummaryState(viewModel.task, { priorities: viewModel.priorities });

const fieldOrder = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.wl-details-field')).map(element =>
    element.getAttribute('data-details-field')
  );

describe('TaskDetailsForm', () => {
  beforeEach(() => {
    projectState.projectType = 'standard';
  });

  it('keeps the original field order and the plain form class when expanded', () => {
    const { container } = render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="expanded" summaryState={summaryState} />
    );
    const form = container.querySelector('form') as HTMLElement;
    expect(form).toHaveClass('wl-task-details');
    expect(form).not.toHaveClass('wl-task-details--summary');
    expect(form).not.toHaveAttribute('role');
    expect(fieldOrder(container)).toEqual([
      'taskKey',
      'phase',
      'assignees',
      'dueDate',
      'dueTime',
      'estimation',
      'progress',
      'priority',
      'labels',
      'billable',
      'recurring',
      'notify',
    ]);
  });

  it('renders the same fields in chip order (= Tab order) in summary mode and flags the set ones', () => {
    const { container } = render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="summary" summaryState={summaryState} />
    );
    const form = container.querySelector('form') as HTMLElement;
    expect(form).toHaveClass('wl-task-details--summary');
    expect(form).toHaveAttribute('role', 'group');
    expect(form).toHaveAttribute('aria-label', 'Details summary');

    expect(fieldOrder(container)).toEqual([
      'priority',
      'assignees',
      'labels',
      'phase',
      'dueDate',
      'dueTime',
      'estimation',
      'billable',
      'recurring',
      'taskKey',
      'progress',
      'notify',
    ]);

    const isSet = (name: string) =>
      container.querySelector(`[data-details-field="${name}"]`)?.getAttribute('data-details-set');
    expect(isSet('priority')).toBe('true');
    expect(isSet('assignees')).toBe('true');
    expect(isSet('dueDate')).toBe('true');
    expect(isSet('billable')).toBe('true');
    expect(isSet('labels')).toBe('false');
    expect(isSet('estimation')).toBe('false');
    // Notify and Task Key never get a chip.
    expect(isSet('notify')).toBe('false');
    expect(isSet('taskKey')).toBe('false');
  });

  it('keeps every field mounted (hidden, not removed) while collapsed', () => {
    render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="summary" summaryState={summaryState} />
    );
    ['task-key', 'priority', 'labels', 'estimation', 'billable', 'recurring', 'notify'].forEach(id =>
      expect(screen.getByTestId(id)).toBeInTheDocument()
    );
  });

  it('re-uses the same DOM nodes when switching mode (no remount, no duplicate pickers)', () => {
    const { rerender } = render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="expanded" summaryState={summaryState} />
    );
    const before = ['priority', 'labels', 'billable', 'notify'].map(id => screen.getByTestId(id));

    rerender(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="summary" summaryState={summaryState} />
    );
    const after = ['priority', 'labels', 'billable', 'notify'].map(id => screen.getByTestId(id));
    after.forEach((node, index) => expect(node).toBe(before[index]));
    expect(screen.getAllByTestId('priority')).toHaveLength(1);
  });

  it('gives the assignee chip an accessible name listing every assignee', () => {
    render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="summary" summaryState={summaryState} />
    );
    expect(screen.getByTestId('assignee-trigger')).toHaveAttribute(
      'aria-label',
      'Assignees: Ada Lovelace, Alan Turing'
    );
  });

  it('keeps the plain assignee label outside summary mode', () => {
    render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="expanded" summaryState={summaryState} />
    );
    expect(screen.getByTestId('assignee-trigger')).toHaveAttribute('aria-label', 'Assignees');
  });

  it('uses the software field set and order in the software drawer', () => {
    projectState.projectType = 'software';
    const state = getDetailsSummaryState(viewModel.task, {
      priorities: viewModel.priorities,
      isSoftwareProject: true,
    });
    const { container } = render(
      <TaskDetailsForm taskFormViewModel={viewModel} canCreateTask mode="summary" summaryState={state} />
    );
    expect(fieldOrder(container)).toEqual([
      'status',
      'priority',
      'assignees',
      'labels',
      'phase',
      'epic',
      'release',
      'storyPoints',
      'blocked',
    ]);
    expect(
      container.querySelector('[data-details-field="status"]')?.getAttribute('data-details-set')
    ).toBe('true');
  });
});
