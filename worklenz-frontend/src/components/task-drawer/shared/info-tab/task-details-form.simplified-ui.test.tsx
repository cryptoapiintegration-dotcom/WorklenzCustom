import React from 'react';
import { render, screen } from '@testing-library/react';
import { getDetailsSummaryState } from './details/details-summary-state';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ITaskFormViewModel } from '@/types/tasks/task.types';

const state = vi.hoisted(() => ({ simplifiedUi: false }));

vi.mock('@/hooks/useSimplifiedUi', () => ({
  useIsSimplifiedUi: () => state.simplifiedUi,
  useSimplifiedUi: () => ({ simplifiedUi: state.simplifiedUi, loaded: true }),
}));

vi.mock('@/config/theme.config', () => ({ getPropertyControlTheme: () => ({}) }));
vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({
      projectReducer: { project: { id: 'p1', project_type: 'standard' } },
      themeReducer: { mode: 'light' },
    }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ team_id: 't1' }) }),
}));
vi.mock('@/hooks/useTaskDrawerStatuses', () => ({ useTaskDrawerStatuses: () => [] }));

vi.mock('./notify-member-selector', () => ({
  default: () => <div data-testid="notify" />,
}));
vi.mock('./details/task-drawer-phase-selector/task-drawer-phase-selector', () => ({
  default: () => <div data-testid="phase" />,
}));
vi.mock('./details/task-drawer-key/task-drawer-key', () => ({
  default: () => <div data-testid="key" />,
}));
vi.mock('./details/task-drawer-labels/task-drawer-labels', () => ({
  default: () => <div data-testid="labels" />,
}));
vi.mock('./details/task-drawer-assignee-selector/task-drawer-assignee-selector', () => ({
  default: () => <div data-testid="assignees" />,
})
);
vi.mock('@/components/avatars/avatars', () => ({
  default: () => <div data-testid="avatars" />,
}));
vi.mock('./details/task-drawer-due-date/task-drawer-due-date', () => ({
  default: () => <div data-testid="due-date" />,
}));
vi.mock('./details/task-drawer-estimation/task-drawer-estimation', () => ({
  default: () => <div data-testid="estimation" />,
}));
vi.mock('./details/task-drawer-story-points/task-drawer-story-points', () => ({
  default: () => <div data-testid="story-points" />,
}));
vi.mock('./details/task-drawer-priority-selector/task-drawer-priority-selector', () => ({
  default: () => <div data-testid="priority" />,
})
);
vi.mock('./details/task-drawer-billable/task-drawer-billable', () => ({
  default: () => <div data-testid="billable" />,
}));
vi.mock('./details/task-drawer-progress/task-drawer-progress', () => ({
  default: () => <div data-testid="progress" />,
}));
vi.mock('./details/task-drawer-recurring-config/task-drawer-recurring-config', () => ({
  default: () => <div data-testid="recurring" />,
})
);
vi.mock('./details/task-drawer-epic-selector/task-drawer-epic-selector', () => ({
  default: () => <div data-testid="epic" />,
}));
vi.mock('./details/task-drawer-release-selector/task-drawer-release-selector', () => ({
  default: () => <div data-testid="release" />,
})
);
vi.mock('./details/task-drawer-blocked/task-drawer-blocked', () => ({
  default: () => <div data-testid="blocked" />,
}));
vi.mock('@/components/task-drawer/task-drawer-status-dropdown/task-drawer-status-dropdown', () => ({
  default: () => <div data-testid="status" />,
})
);

import TaskDetailsForm from './task-details-form';

const viewModel = {
  task: { id: 'task-1', name: 'Task', sub_tasks_count: 0 },
  priorities: [],
  phases: [],
} as unknown as ITaskFormViewModel;

describe('TaskDetailsForm and WORKLENZ_SIMPLIFIED_UI', () => {
  beforeEach(() => {
    state.simplifiedUi = false;
  });

  it('flag off: shows Time Estimation, Billable and Recurring', () => {
    render(<TaskDetailsForm taskFormViewModel={viewModel} />);

    expect(screen.getByTestId('estimation')).toBeInTheDocument();
    expect(screen.getByTestId('billable')).toBeInTheDocument();
    expect(screen.getByTestId('recurring')).toBeInTheDocument();
    expect(screen.getByText('Billable')).toBeInTheDocument();
    expect(screen.getByText('Recurring')).toBeInTheDocument();
  });

  it('flag on: hides Time Estimation, Billable and Recurring, keeps the other details', () => {
    state.simplifiedUi = true;
    render(<TaskDetailsForm taskFormViewModel={viewModel} />);

    expect(screen.queryByTestId('estimation')).not.toBeInTheDocument();
    expect(screen.queryByTestId('billable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('recurring')).not.toBeInTheDocument();
    expect(screen.queryByText('Billable')).not.toBeInTheDocument();
    expect(screen.queryByText('Recurring')).not.toBeInTheDocument();

    ['key', 'phase', 'assignees', 'due-date', 'priority', 'labels', 'notify'].forEach(id =>
      expect(screen.getByTestId(id)).toBeInTheDocument()
    );
  });

  describe('collapsed Details summary chips', () => {
    const chipTask = {
      id: 'task-1',
      name: 'Task',
      sub_tasks_count: 0,
      total_hours: 2,
      total_minutes: 0,
      billable: true,
      schedule_id: 'schedule-1',
    };
    const chipModel = { ...viewModel, task: chipTask } as unknown as ITaskFormViewModel;
    const fields = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('.wl-details-field')).map(element =>
        element.getAttribute('data-details-field')
      );

    it('flag off: Time Estimation, Billable and Recurring are mounted and flagged as set', () => {
      const summaryState = getDetailsSummaryState(chipTask as any, { isSimplifiedUi: false });
      const { container } = render(
        <TaskDetailsForm taskFormViewModel={chipModel} mode="summary" summaryState={summaryState} />
      );

      expect(fields(container)).toEqual(
        expect.arrayContaining(['estimation', 'billable', 'recurring'])
      );
      ['estimation', 'billable', 'recurring'].forEach(name =>
        expect(container.querySelector(`[data-details-field="${name}"]`)).toHaveAttribute(
          'data-details-set',
          'true'
        )
      );
    });

    it('flag on: the three controls are not rendered in summary mode, even when set on the task', () => {
      state.simplifiedUi = true;
      const summaryState = getDetailsSummaryState(chipTask as any, { isSimplifiedUi: true });
      const { container } = render(
        <TaskDetailsForm taskFormViewModel={chipModel} mode="summary" summaryState={summaryState} />
      );

      expect(fields(container)).not.toContain('estimation');
      ['estimation', 'billable', 'recurring'].forEach(name =>
        expect(container.querySelector(`[data-details-field="${name}"]`)).toBeNull()
      );
      expect(screen.queryByTestId('estimation')).not.toBeInTheDocument();
      expect(screen.queryByTestId('billable')).not.toBeInTheDocument();
      expect(screen.queryByTestId('recurring')).not.toBeInTheDocument();
      expect(fields(container)).toEqual(expect.arrayContaining(['phase', 'assignees', 'labels']));
    });

    it('flag on: the expanded field order is the standard order minus the three controls', () => {
      state.simplifiedUi = true;
      const { container } = render(
        <TaskDetailsForm taskFormViewModel={chipModel} mode="expanded" />
      );
      const names = fields(container);
      ['estimation', 'billable', 'recurring'].forEach(name => expect(names).not.toContain(name));
      expect(names).toEqual(
        expect.arrayContaining(['taskKey', 'phase', 'assignees', 'priority', 'labels', 'notify'])
      );
    });
  });
});
