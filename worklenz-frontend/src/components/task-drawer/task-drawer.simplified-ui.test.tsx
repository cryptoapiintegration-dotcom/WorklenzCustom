import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  simplifiedUi: false,
  dispatch: vi.fn(),
  drawer: {
    showTaskDrawer: true,
    targetDrawerTab: null as string | null,
    selectedTaskId: 'task-1' as string | null,
  },
}));

vi.mock('@/hooks/useSimplifiedUi', () => ({
  useIsSimplifiedUi: () => mocks.simplifiedUi,
  useSimplifiedUi: () => ({ simplifiedUi: mocks.simplifiedUi, loaded: true }),
}));

vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
    ready: true,
  }),
}));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({
      taskDrawerReducer: {
        showTaskDrawer: mocks.drawer.showTaskDrawer,
        timeLogEditing: { isEditing: false, logBeingEdited: null },
        taskAccessDenied: false,
        taskAccessFrom: undefined,
        targetDrawerTab: mocks.drawer.targetDrawerTab,
        lastDeletedTaskId: null,
        taskFormViewModel: { task: { id: 'task-1', name: 'Task' } },
        selectedTaskId: mocks.drawer.selectedTaskId,
      },
      projectReducer: { projectId: 'p1', project: { id: 'p1', project_type: 'standard' } },
      priorityReducer: { priorities: [{ id: 'x' }] },
      taskLabelsReducer: { labels: [{ id: 'x' }] },
      teamMembersReducer: { teamMembers: { data: [{ id: 'x' }] } },
    }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ subscription_type: 'PAID' }) }),
}));
vi.mock('@/hooks/useTaskCreationPermission', () => ({
  default: () => ({ canCreateTask: true }),
}));
vi.mock('@/hooks/useTaskDrawerUrlSync', () => ({
  default: () => ({ clearTaskFromUrl: vi.fn() }),
}));
vi.mock('@/hooks/useTaskDrawerNavigation', () => ({ default: () => undefined }));

vi.mock('@/components/task-list-v2/components/DeferredMount', () => ({
  DeferredMount: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./task-drawer-header/task-drawer-header', () => ({ default: () => <div /> }));
vi.mock('./task-drawer-title-section/task-drawer-title-section', () => ({
  default: () => <div />,
}));
vi.mock('./shared/activity-log/task-drawer-activity-log', () => ({ default: () => <div /> }));
vi.mock('./shared/info-tab/task-drawer-info-tab', () => ({
  default: () => <div data-testid="info-tab" />,
}));
vi.mock('./shared/time-log/task-drawer-time-log', () => ({
  default: () => <div data-testid="time-log-tab" />,
}));
vi.mock('./shared/time-log/time-log-form', () => ({ default: () => <div /> }));
vi.mock('./shared/info-tab/info-tab-footer', () => ({ default: () => <div /> }));
vi.mock(
  '@/pages/projects/projectView/taskList/task-list-table/custom-columns/custom-column-modal/custom-column-modal',
  () => ({ default: () => null })
);
vi.mock('@/features/admin-center/admin-center.slice', () => ({
  toggleUpgradeModal: () => ({ type: 'toggleUpgradeModal' }),
}));
vi.mock('@/features/taskAttributes/taskPrioritySlice', () => ({
  fetchPriorities: () => ({ type: 'fetchPriorities' }),
}));
vi.mock('@/features/taskAttributes/taskLabelSlice', () => ({
  fetchLabels: () => ({ type: 'fetchLabels' }),
}));
vi.mock('@/features/team-members/team-members.slice', () => ({
  getTeamMembers: () => ({ type: 'getTeamMembers' }),
}));
vi.mock('@/features/projects/singleProject/phase/phases.slice', () => ({
  fetchPhasesByProjectId: () => ({ type: 'fetchPhases' }),
}));
vi.mock('@/features/project/project.slice', () => ({
  getProject: () => ({ type: 'getProject' }),
}));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({
  setSelectedTaskId: (v: unknown) => ({ type: 'setSelectedTaskId', payload: v }),
  setShowTaskDrawer: (v: unknown) => ({ type: 'setShowTaskDrawer', payload: v }),
  setTaskFormViewModel: (v: unknown) => ({ type: 'setTaskFormViewModel', payload: v }),
  setTaskSubscribers: (v: unknown) => ({ type: 'setTaskSubscribers', payload: v }),
  setTimeLogEditing: (v: unknown) => ({ type: 'setTimeLogEditing', payload: v }),
  setTargetDrawerTab: (v: unknown) => ({ type: 'setTargetDrawerTab', payload: v }),
  fetchTask: () => ({ type: 'fetchTask' }),
  setTaskAccessFrom: (v: unknown) => ({ type: 'setTaskAccessFrom', payload: v }),
}));

import TaskDrawer from './task-drawer';

describe('TaskDrawer tabs and WORKLENZ_SIMPLIFIED_UI', () => {
  beforeEach(() => {
    mocks.simplifiedUi = false;
    mocks.drawer.targetDrawerTab = null;
    mocks.dispatch.mockClear();
  });

  it('flag off: Info, Time Log and Activity Log tabs are shown', () => {
    render(<TaskDrawer />);

    expect(screen.getByRole('tab', { name: 'Info' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Time Log' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Activity Log' })).toBeInTheDocument();
  });

  it('flag on: no Time Log tab, Info and Activity Log stay', () => {
    mocks.simplifiedUi = true;
    render(<TaskDrawer />);

    expect(screen.getByRole('tab', { name: 'Info' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Activity Log' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Time Log' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('time-log-tab')).not.toBeInTheDocument();
  });

  it('flag on: a timeLog deep link is dropped and the Info tab stays active', () => {
    mocks.simplifiedUi = true;
    mocks.drawer.targetDrawerTab = 'timeLog';
    render(<TaskDrawer />);

    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'setTargetDrawerTab', payload: null });
    expect(screen.getByRole('tab', { name: 'Info' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Time Log' })).not.toBeInTheDocument();
  });

  it('flag off: a timeLog deep link still opens the Time Log tab', () => {
    mocks.drawer.targetDrawerTab = 'timeLog';
    render(<TaskDrawer />);

    expect(screen.getByRole('tab', { name: 'Time Log' })).toHaveAttribute('aria-selected', 'true');
  });
});
