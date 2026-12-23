import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  projectReducer: { projectId: 'project-1' },
  themeReducer: { mode: 'light' },
  teamMembersReducer: { teamMembers: { data: [], total: 0 } },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ team_id: 'team-1' }) }),
}));
vi.mock('@/hooks/useTabSearchParam', () => ({ default: () => ({ tab: 'tasks-list' }) }));
vi.mock('@/hooks/useMixpanelTracking', () => ({ useMixpanelTracking: () => ({ trackMixpanelEvent: vi.fn() }) }));
vi.mock('@/hooks/useTaskCreationPermission', () => ({ default: () => ({ canCreateTask: true }) }));
vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit: vi.fn(), once: vi.fn(), on: vi.fn(), off: vi.fn() } }),
}));
vi.mock('@/components/common/single-avatar/single-avatar', () => ({ default: () => null }));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({ setTaskAssignee: vi.fn() }));
vi.mock('@/features/board/board-slice', () => ({ updateTaskAssignees: vi.fn() }));
vi.mock('@/features/tasks/tasks.slice', () => ({ updateTaskAssignees: vi.fn() }));
vi.mock('@/features/enhanced-kanban/enhanced-kanban.slice', () => ({
  updateEnhancedKanbanTaskAssignees: vi.fn(),
}));
vi.mock('@/features/projects/singleProject/saved-views/saved-view-config', () => ({
  isListTabKey: () => true,
}));

import TaskDrawerAssigneeSelector from './task-drawer-assignee-selector';

const renderSelector = (assigneeNames: unknown[]) => (
  <TaskDrawerAssigneeSelector
    task={{ id: 'task-1', assignee_names: assigneeNames } as any}
    ariaLabel="Assignees"
  />
);

describe('TaskDrawerAssigneeSelector trigger', () => {
  it('is marked keep-visible only while its dropdown is open (so the bar cannot hide the anchor)', async () => {
    const view = render(renderSelector([{ name: 'A' }]));
    const trigger = screen.getByRole('button', { name: 'Assignees' });
    expect(trigger).not.toHaveClass('is-keep-visible');

    fireEvent.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
    expect(trigger).toHaveClass('is-keep-visible');

    // Removing the last assignee while the dropdown is open keeps the same open, marked trigger.
    view.rerender(renderSelector([]));
    const sameTrigger = screen.getByRole('button', { name: 'Assignees' });
    expect(sameTrigger).toBe(trigger);
    expect(sameTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(sameTrigger).toHaveClass('is-keep-visible');
  });

  it('closes on Esc and returns focus to the chip', async () => {
    render(renderSelector([{ name: 'A' }]));
    const trigger = screen.getByRole('button', { name: 'Assignees' });
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));

    const search = await screen.findByPlaceholderText('searchInputPlaceholder');
    search.focus();
    fireEvent.keyDown(search, { key: 'Escape' });

    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
