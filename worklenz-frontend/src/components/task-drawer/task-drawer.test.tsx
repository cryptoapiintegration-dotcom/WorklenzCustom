import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  clearTaskFromUrl: vi.fn(),
  headerProps: { current: null as null | Record<string, any> },
}));

const state = vi.hoisted(() => ({
  task: {
    id: 'sub-2',
    name: 'Nested subtask',
    is_sub_task: true,
    parent_task_id: 'sub-1',
  } as Record<string, any>,
}));

const { action } = vi.hoisted(() => ({
  action: (type: string) => (payload?: unknown) => ({ type, payload }),
}));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({
      taskDrawerReducer: {
        showTaskDrawer: true,
        timeLogEditing: { isEditing: false, logBeingEdited: null },
        taskAccessDenied: false,
        taskAccessFrom: null,
        targetDrawerTab: null,
        lastDeletedTaskId: null,
        taskFormViewModel: { task: state.task },
        selectedTaskId: state.task.id,
      },
      projectReducer: { projectId: 'project-1', project: { id: 'project-1', project_type: 'standard' } },
      priorityReducer: { priorities: [{ id: 'p' }] },
      taskLabelsReducer: { labels: [{ id: 'l' }] },
      teamMembersReducer: { teamMembers: { data: [{ id: 'm' }] } },
    }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuthService: () => ({ getCurrentSession: () => ({}) }) }));
vi.mock('@/utils/subscription-utils', () => ({ isFreeUser: () => false }));
vi.mock('@/lib/project/software-project', () => ({ isSoftwareProjectType: () => false }));
vi.mock('@/hooks/useTaskCreationPermission', () => ({ default: () => ({ canCreateTask: true }) }));
vi.mock('@/hooks/useTaskDrawerUrlSync', () => ({
  default: () => ({ clearTaskFromUrl: mocks.clearTaskFromUrl }),
}));
vi.mock('@/hooks/useTaskDrawerNavigation', () => ({ default: () => undefined }));

vi.mock('@/components/task-list-v2/components/DeferredMount', () => ({
  DeferredMount: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('./task-drawer-header/task-drawer-header', () => ({
  default: (props: Record<string, any>) => {
    mocks.headerProps.current = props;
    return (
      <button type="button" data-testid="header-back" onClick={props.onBack} disabled={!props.onBack}>
        back
      </button>
    );
  },
}));
vi.mock('./task-drawer-title-section/task-drawer-title-section', () => ({ default: () => null }));
vi.mock('./shared/activity-log/task-drawer-activity-log', () => ({ default: () => null }));
vi.mock('./shared/info-tab/task-drawer-info-tab', () => ({ default: () => <div>info tab</div> }));
vi.mock('./shared/time-log/task-drawer-time-log', () => ({ default: () => null }));
vi.mock('./shared/time-log/time-log-form', () => ({ default: () => null }));
vi.mock('./shared/info-tab/info-tab-footer', () => ({ default: () => null }));
vi.mock(
  '@/pages/projects/projectView/taskList/task-list-table/custom-columns/custom-column-modal/custom-column-modal',
  () => ({ default: () => null })
);
vi.mock('@/features/admin-center/admin-center.slice', () => ({
  toggleUpgradeModal: action('adminCenter/toggleUpgradeModal'),
}));
vi.mock('@/features/taskAttributes/taskPrioritySlice', () => ({ fetchPriorities: action('priorities/fetch') }));
vi.mock('@/features/taskAttributes/taskLabelSlice', () => ({ fetchLabels: action('labels/fetch') }));
vi.mock('@/features/team-members/team-members.slice', () => ({ getTeamMembers: action('members/get') }));
vi.mock('@/features/projects/singleProject/phase/phases.slice', () => ({
  fetchPhasesByProjectId: action('phases/fetch'),
}));
vi.mock('@/features/project/project.slice', () => ({ getProject: action('project/get') }));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({
  setSelectedTaskId: action('taskDrawer/setSelectedTaskId'),
  setShowTaskDrawer: action('taskDrawer/setShowTaskDrawer'),
  setTaskFormViewModel: action('taskDrawer/setTaskFormViewModel'),
  setTaskSubscribers: action('taskDrawer/setTaskSubscribers'),
  setTimeLogEditing: action('taskDrawer/setTimeLogEditing'),
  setTargetDrawerTab: action('taskDrawer/setTargetDrawerTab'),
  fetchTask: action('taskDrawer/fetchTask'),
  setTaskAccessFrom: action('taskDrawer/setTaskAccessFrom'),
}));

import TaskDrawer from './task-drawer';

const closeAction = { type: 'taskDrawer/setShowTaskDrawer', payload: false };
const typesDispatched = () => mocks.dispatch.mock.calls.map(([dispatched]) => dispatched?.type);

describe('TaskDrawer closing (TAS-118)', () => {
  beforeEach(() => {
    mocks.dispatch.mockReset();
    mocks.clearTaskFromUrl.mockReset();
    mocks.headerProps.current = null;
    state.task = { id: 'sub-2', name: 'Nested subtask', is_sub_task: true, parent_task_id: 'sub-1' };
  });

  it('closes the whole drawer when the backdrop is clicked on a nested subtask', async () => {
    render(<TaskDrawer />);
    const mask = await waitFor(() => {
      const element = document.querySelector('.ant-drawer-mask');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });

    // Click-outside works without dimming the page behind the drawer.
    expect(mask.style.background).toBe('transparent');

    fireEvent.click(mask);

    expect(mocks.dispatch).toHaveBeenCalledWith(closeAction);
    expect(typesDispatched()).not.toContain('taskDrawer/fetchTask');
    expect(mocks.clearTaskFromUrl).toHaveBeenCalled();
  });

  it('closes the whole drawer on Esc from a nested subtask', async () => {
    render(<TaskDrawer />);
    const wrapper = await waitFor(() => {
      const element = document.querySelector('.ant-drawer-content-wrapper');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });

    fireEvent.keyDown(wrapper, { key: 'Escape', keyCode: 27, code: 'Escape' });

    expect(mocks.dispatch).toHaveBeenCalledWith(closeAction);
    expect(typesDispatched()).not.toContain('taskDrawer/fetchTask');
  });

  it('closes the whole drawer in one click on the X button, whatever the nesting depth', async () => {
    render(<TaskDrawer />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));

    expect(mocks.dispatch).toHaveBeenCalledWith(closeAction);
    expect(typesDispatched()).not.toContain('taskDrawer/fetchTask');
    expect(typesDispatched()).not.toContain('taskDrawer/setSelectedTaskId');
  });

  it('Back goes one level up to the parent and keeps the drawer open', async () => {
    render(<TaskDrawer />);
    fireEvent.click(await screen.findByTestId('header-back'));

    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'taskDrawer/setSelectedTaskId', payload: 'sub-1' });
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: 'taskDrawer/fetchTask',
      payload: { taskId: 'sub-1', projectId: 'project-1', from: null },
    });
    expect(mocks.dispatch).not.toHaveBeenCalledWith(closeAction);
  });

  it('offers no Back action on a top-level task', async () => {
    state.task = { id: 'top', name: 'Top', is_sub_task: false, parent_task_id: null };
    render(<TaskDrawer />);
    expect(await screen.findByTestId('header-back')).toBeDisabled();
    expect(mocks.headerProps.current?.onBack).toBeUndefined();
  });
});
