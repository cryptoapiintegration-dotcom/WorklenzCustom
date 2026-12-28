import { describe, expect, it, vi } from 'vitest';

// The tab elements are never rendered here; stub the heavy tab components so the module loads fast.
vi.mock('@/pages/projects/projectView/enhancedBoard/project-view-enhanced-board', () => ({
  default: () => null,
}));
vi.mock('@/components/task-list-v2/TaskListV2', () => ({ default: () => null }));
vi.mock('@/pages/projects/projectView/finance/ProjectViewFinance', () => ({ default: () => null }));
vi.mock('@/pages/projects/projectView/backlog/ProjectViewBacklog', () => ({
  default: () => null,
}));
vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }));

import {
  getFilteredTabItems,
  isTabAllowedInSimplifiedUi,
  normalizeRequestedTab,
  SIMPLIFIED_UI_ALLOWED_TABS,
} from './project-view-constants';
import type { ILocalSession } from '@/types/auth/local-session.types';
import type { IProjectViewModel } from '@/types/project/projectViewModel.types';

const session = {
  id: 'user-1',
  owner: true,
  is_admin: true,
  subscription_type: 'PAID',
} as unknown as ILocalSession;

const project = (overrides: Record<string, unknown> = {}) =>
  ({ id: 'p1', project_type: 'standard', permissions: { docs: true }, ...overrides }) as unknown as IProjectViewModel;

const keys = (items: { key: string }[]) => items.map(item => item.key);

describe('getFilteredTabItems with WORKLENZ_SIMPLIFIED_UI', () => {
  it('flag off: tabs are identical to the default call', () => {
    const withoutArg = keys(getFilteredTabItems(session, project(), true));
    expect(keys(getFilteredTabItems(session, project(), true, false))).toEqual(withoutArg);
    // Sanity: the full UI still has many tabs, including ones the simplified UI hides.
    expect(withoutArg).toEqual(expect.arrayContaining(['tasks-list', 'board', 'members', 'updates', 'all-attachments']));
    expect(withoutArg.length).toBeGreaterThan(SIMPLIFIED_UI_ALLOWED_TABS.length);
  });

  it('flag on: only List, Board and Members remain', () => {
    const items = getFilteredTabItems(session, project(), true, true);
    expect(keys(items)).toEqual(['tasks-list', 'board', 'members']);
  });

  it('flag on: every other tab is hidden, including premium and software-only ones', () => {
    const hidden = [
      'backlog',
      'sprints',
      'releases',
      'reports',
      'updates',
      'finance',
      'roadmap',
      'workload',
      'project-insights-member-overview',
      'docs',
      'all-attachments',
    ];
    const standard = keys(getFilteredTabItems(session, project(), true, true));
    const software = keys(getFilteredTabItems(session, project({ project_type: 'software' }), true, true));
    hidden.forEach(key => {
      expect(standard).not.toContain(key);
      expect(software).not.toContain(key);
    });
  });

  it('flag on: software projects keep working with List, Board and Members', () => {
    const items = getFilteredTabItems(session, project({ project_type: 'software' }), true, true);
    expect(keys(items).sort()).toEqual(['board', 'members', 'tasks-list']);
  });

  it('flag on: guests still get List, Board and Members only (guest restrictions respected)', () => {
    const items = getFilteredTabItems(session, project({ is_guest: true }), true, true);
    expect(keys(items)).toEqual(['tasks-list', 'board', 'members']);
  });

  it('flag on: a free user does not see the disabled premium tabs either', () => {
    const free = { ...session, subscription_type: 'FREE' } as unknown as ILocalSession;
    expect(keys(getFilteredTabItems(free, project(), true, true))).toEqual([
      'tasks-list',
      'board',
      'members',
    ]);
  });
});

describe('simplified UI tab helpers', () => {
  it('isTabAllowedInSimplifiedUi allows the allowlist and saved-view tabs only', () => {
    expect(isTabAllowedInSimplifiedUi('tasks-list')).toBe(true);
    expect(isTabAllowedInSimplifiedUi('board')).toBe(true);
    expect(isTabAllowedInSimplifiedUi('members')).toBe(true);
    expect(isTabAllowedInSimplifiedUi('view:abc')).toBe(true);
    expect(isTabAllowedInSimplifiedUi('backlog')).toBe(false);
    expect(isTabAllowedInSimplifiedUi('finance')).toBe(false);
    expect(isTabAllowedInSimplifiedUi('')).toBe(false);
  });

  it('normalizeRequestedTab sends hidden tabs to List only when the flag is on', () => {
    expect(normalizeRequestedTab('backlog', true)).toBe('tasks-list');
    expect(normalizeRequestedTab('finance', true)).toBe('tasks-list');
    expect(normalizeRequestedTab('board', true)).toBe('board');
    expect(normalizeRequestedTab('members', true)).toBe('members');
    expect(normalizeRequestedTab('view:abc', true)).toBe('view:abc');
    expect(normalizeRequestedTab('backlog', false)).toBe('backlog');
  });
});
