import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const project = { id: 'p1', name: 'Project', project_type: 'standard', permissions: { docs: true } };
  return {
    simplifiedUi: false,
    loaded: true,
    project: project as Record<string, unknown>,
    savedViews: [] as unknown[],
    dispatch: vi.fn(),
    loadProjectMetadata: vi.fn(),
    startInitialTaskListLoad: vi.fn(),
  };
});

vi.mock('@/hooks/useSimplifiedUi', () => ({
  useSimplifiedUi: () => ({ simplifiedUi: mocks.simplifiedUi, loaded: mocks.loaded }),
  useIsSimplifiedUi: () => mocks.simplifiedUi,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}));
vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({
      projectReducer: { project: mocks.project, projectLoading: false, projectId: 'p1' },
      taskDrawerReducer: { showTaskDrawer: false },
      savedViewsReducer: { views: mocks.savedViews, loaded: true, activeViewId: null },
    }),
}));
vi.mock('@/app/store', () => ({
  store: { getState: () => ({ taskStatusReducer: { status: [] } }) },
}));

vi.mock('./project-metadata-loader', () => ({
  loadProjectMetadata: (...args: unknown[]) => mocks.loadProjectMetadata(...args),
  startInitialTaskListLoad: (...args: unknown[]) => mocks.startInitialTaskListLoad(...args),
}));

vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ id: 'u1', owner: true, is_admin: true, subscription_type: 'PAID' }),
    setCurrentSession: vi.fn(),
  }),
}));
vi.mock('@/hooks/useMixpanelTracking', () => ({
  useMixpanelTracking: () => ({ trackMixpanelEvent: vi.fn() }),
}));
vi.mock('@/hooks/useTaskCreationPermission', () => ({ default: () => ({ canCreateTask: true }) }));
vi.mock('@/hooks/useDoumentTItle', () => ({ useDocumentTitle: () => undefined }));
vi.mock('@/hooks/useTimerInitialization', () => ({ useTimerInitialization: () => undefined }));
vi.mock('@/api/projects/projects.v1.api.service', () => ({
  projectsApi: { util: { invalidateTags: vi.fn(), updateQueryData: vi.fn() } },
}));
vi.mock('@/api/projects/projects.api.service', () => ({
  projectsApiService: { updateDefaultTab: vi.fn() },
}));
vi.mock('@/pages/projects/project-view-1/docs/docs-editor-release', () => ({
  releaseDocsEditors: vi.fn(),
}));

// Tab bodies and surrounding chrome are irrelevant to tab selection.
vi.mock('./project-view-portals', () => ({ ProjectViewPortals: () => null }));
vi.mock('./project-view-header', () => ({ default: () => null }));
vi.mock('./project-view-skeleton', () => ({
  default: () => <div data-testid="project-view-skeleton" />,
}));
vi.mock('@/components/projects/sprint-health-bar/sprint-health-bar', () => ({
  SprintHealthBar: () => null,
}));
vi.mock('@/components/projects/create-issue/create-issue-modal', () => ({
  CreateIssueModal: () => null,
}));
vi.mock('@/components/projects/project-setup-banner/project-setup-banner', () => ({
  ProjectSetupBanner: () => null,
}));
vi.mock('@/components/projects/saved-views/saved-view-tab-label', () => ({
  SavedViewTabLabel: () => null,
}));
vi.mock('@/components/task-list-v2/TaskListV2', () => ({
  default: () => <div data-testid="task-list-body" />,
}));
vi.mock('@/pages/projects/projectView/enhancedBoard/project-view-enhanced-board', () => ({
  default: () => <div data-testid="board-body" />,
}));
vi.mock('@/pages/projects/projectView/finance/ProjectViewFinance', () => ({ default: () => null }));
vi.mock('@/pages/projects/projectView/backlog/ProjectViewBacklog', () => ({
  default: () => <div data-testid="backlog-body" />,
}));

import ProjectView from './project-view';

const LocationProbe = () => {
  const location = useLocation();
  const navigationType = useNavigationType();
  return (
    <div data-testid="location" data-nav-type={navigationType}>
      {location.search}
    </div>
  );
};

const renderAt = (search: string) =>
  render(
    <MemoryRouter initialEntries={[`/worklenz/projects/p1${search}`]}>
      <Routes>
        <Route
          path="/worklenz/projects/:projectId"
          element={
            <>
              <ProjectView />
              <LocationProbe />
            </>
          }
        />
      </Routes>
      {null}
    </MemoryRouter>
  );

const tabNames = () => screen.getAllByRole('tab').map(tab => tab.textContent?.trim());
const currentSearch = () => new URLSearchParams(screen.getByTestId('location').textContent ?? '');

beforeEach(() => {
  localStorage.clear();
  mocks.simplifiedUi = false;
  mocks.loaded = true;
  mocks.project = { id: 'p1', name: 'Project', project_type: 'standard', permissions: { docs: true } };
  mocks.savedViews = [];
  mocks.dispatch.mockReset();
  mocks.dispatch.mockImplementation(() => ({
    unwrap: () => Promise.resolve({ authenticated: false }),
  }));
  mocks.loadProjectMetadata.mockReset();
  mocks.loadProjectMetadata.mockResolvedValue([
    { status: 'fulfilled', value: { type: 'getProject/fulfilled', payload: { id: 'p1' } } },
  ]);
  mocks.startInitialTaskListLoad.mockReset();
  mocks.startInitialTaskListLoad.mockImplementation(
    async (_dispatch: unknown, options: { onShellReady: () => void }) => options.onShellReady()
  );
});

describe('ProjectView and WORKLENZ_SIMPLIFIED_UI', () => {
  it('flag off: shows the full tab set and honours tab=backlog like main', async () => {
    renderAt('?tab=backlog');

    await waitFor(() => expect(mocks.loadProjectMetadata).toHaveBeenCalled());
    // (dispatch, projectId, isTaskList, requiresPhases): backlog still preloads its phases.
    expect(mocks.loadProjectMetadata.mock.calls[0].slice(1)).toEqual(['p1', true, true]);
    await waitFor(() => expect(screen.getAllByRole('tab').length).toBeGreaterThan(3));
    expect(tabNames()).toEqual(expect.arrayContaining(['Task List', 'Board', 'Members', 'Updates']));
  });

  it('flag on: only List, Board and Members tabs are shown', async () => {
    mocks.simplifiedUi = true;
    renderAt('?tab=tasks-list');

    await waitFor(() => expect(screen.getAllByRole('tab').length).toBeGreaterThan(0));
    expect(tabNames()).toEqual(['Task List', 'Board', 'Members']);
  });

  it.each(['backlog', 'finance', 'updates', 'sprints', 'reports'])(
    'flag on: ?tab=%s redirects with replace to List and requests no hidden-tab data',
    async hiddenTab => {
      mocks.simplifiedUi = true;
      renderAt(`?tab=${hiddenTab}&pinned_tab=${hiddenTab}`);

      await waitFor(() => expect(currentSearch().get('tab')).toBe('tasks-list'));
      expect(screen.getByTestId('location')).toHaveAttribute('data-nav-type', 'REPLACE');

      await waitFor(() => expect(mocks.loadProjectMetadata).toHaveBeenCalledTimes(1));
      // (dispatch, projectId, isTaskList, requiresPhases): List only, no Backlog phase preload.
      expect(mocks.loadProjectMetadata.mock.calls[0].slice(1)).toEqual(['p1', true, false]);
      await waitFor(() => expect(mocks.startInitialTaskListLoad).toHaveBeenCalledTimes(1));
      expect(mocks.startInitialTaskListLoad.mock.calls[0][1]).toMatchObject({ tab: 'tasks-list' });

      await waitFor(() => expect(screen.getByTestId('task-list-body')).toBeInTheDocument());
      expect(screen.queryByTestId('backlog-body')).not.toBeInTheDocument();
      expect(tabNames()).toEqual(['Task List', 'Board', 'Members']);
    }
  );

  it('flag on: a hidden tab on a software project also falls back to List', async () => {
    mocks.simplifiedUi = true;
    mocks.project = { id: 'p1', name: 'Project', project_type: 'software', permissions: { docs: true } };
    renderAt('?tab=backlog');

    await waitFor(() => expect(currentSearch().get('tab')).toBe('tasks-list'));
    expect(mocks.loadProjectMetadata.mock.calls[0].slice(1)).toEqual(['p1', true, false]);
    await waitFor(() => expect(screen.getAllByRole('tab').length).toBeGreaterThan(0));
    expect(tabNames()).not.toContain('Backlog');
  });

  it('flag on: Board and Members URLs are kept', async () => {
    mocks.simplifiedUi = true;
    renderAt('?tab=board');

    await waitFor(() => expect(screen.getByTestId('board-body')).toBeInTheDocument());
    expect(currentSearch().get('tab')).toBe('board');
  });

  it('flag on: ignores a hidden header-pinned tab in localStorage and does not rewrite it', async () => {
    mocks.simplifiedUi = true;
    mocks.project = { id: 'p1', name: 'Project', project_type: 'software', permissions: { docs: true } };
    const stored = JSON.stringify(['updates', 'all-attachments']);
    localStorage.setItem('worklenz.headerPinnedTabs.p1', stored);
    renderAt('?tab=tasks-list');

    await waitFor(() => expect(screen.getAllByRole('tab').length).toBeGreaterThan(0));
    expect(tabNames()).not.toContain('Updates');
    expect(tabNames()).not.toContain('Files');
    expect(localStorage.getItem('worklenz.headerPinnedTabs.p1')).toBe(stored);
  });

  it('flag on: waits for the config before any tab-dependent request', async () => {
    mocks.simplifiedUi = false;
    mocks.loaded = false;
    const view = renderAt('?tab=backlog');

    // Give effects a chance to run; nothing may be requested while the flag is unknown.
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.loadProjectMetadata).not.toHaveBeenCalled();
    expect(screen.getByTestId('project-view-skeleton')).toBeInTheDocument();

    mocks.simplifiedUi = true;
    mocks.loaded = true;
    view.rerender(
      <MemoryRouter initialEntries={['/worklenz/projects/p1?tab=backlog']}>
        <Routes>
          <Route
            path="/worklenz/projects/:projectId"
            element={
              <>
                <ProjectView />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => expect(mocks.loadProjectMetadata).toHaveBeenCalled());
    expect(mocks.loadProjectMetadata.mock.calls[0].slice(1)).toEqual(['p1', true, false]);
  });
});
