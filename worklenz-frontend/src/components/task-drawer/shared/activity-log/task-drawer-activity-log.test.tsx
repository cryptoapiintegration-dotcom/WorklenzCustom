import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TaskDrawerActivityLog from './task-drawer-activity-log';
import type { IActivityLog } from '@/types/tasks/task-activity-logs-get-request';

const mocks = vi.hoisted(() => ({
  themeMode: 'light' as 'light' | 'dark',
  hasBusinessAccess: true,
  response: { logs: [] as unknown[] } as Record<string, unknown>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string; location?: string }) =>
      (options?.defaultValue ?? _key).replace('{{location}}', options?.location ?? ''),
    i18n: { language: 'en' },
  }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      taskDrawerReducer: { selectedTaskId: 'task-1', taskFormViewModel: null, lastDeletedTaskId: null },
      themeReducer: { mode: mocks.themeMode },
    }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ id: 'u1' }) }),
}));
vi.mock('@/utils/subscription-utils', () => ({
  hasBusinessFeatureAccess: () => mocks.hasBusinessAccess,
}));
vi.mock('@/hooks/useAppSumoTracking', () => ({
  useAppSumoTracking: () => ({ trackAppSumoEvent: vi.fn() }),
}));
vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket: null }) }));
vi.mock('@/features/admin-center/admin-center.slice', () => ({ toggleUpgradeModal: vi.fn() }));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));
vi.mock('@/utils/calculate-time-gap', () => ({ calculateTimeGap: () => '2 hours ago' }));
vi.mock('@/utils/format-date-time-with-locale', () => ({
  formatDateTimeWithLocale: () => 'Dec 24, 2026, 10:00 AM',
}));
vi.mock('@/api/tasks/task-activity-logs.api.service', () => ({
  taskActivityLogsApiService: {
    getActivityLogsByTaskId: vi.fn(async () => ({ done: true, body: mocks.response })),
  },
}));

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600 * 1000).toISOString();
const actor = { name: 'Ada Lovelace', avatar_url: undefined };

const renderLog = async (logs: Partial<IActivityLog>[]) => {
  mocks.response = {
    name: 'Grace Hopper',
    created_at: hoursAgo(300),
    logs: logs.map(log => ({ done_by: actor, created_at: hoursAgo(2), ...log })),
  };
  render(<TaskDrawerActivityLog />);
  return screen.findByRole('list', { name: 'Activity Log' });
};

// Text a reader gets: the decorative avatars (initials) are left out.
const rowText = (row: HTMLElement) => {
  const clone = row.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.wl-activity-rail, .wl-activity-value-avatar').forEach(node => node.remove());
  return clone.textContent?.replace(/\s+/g, ' ').trim();
};

beforeEach(() => {
  mocks.themeMode = 'light';
  mocks.hasBusinessAccess = true;
});
afterEach(cleanup);

describe('compact Task Drawer Activity Log', () => {
  it('renders one list row per entry in "Actor action value · time" order without a trailing period', async () => {
    const list = await renderLog([
      {
        log_type: 'update',
        attribute_type: 'status',
        previous_status: { name: 'To Do', color_code: '#d8d7d8', color_code_dark: '#555' },
        next_status: { name: 'Done', color_code: '#70a6f3', color_code_dark: '#4382f7' },
      },
    ]);
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rowText(rows[0])).toBe('Ada Lovelace updated the status To Do Done · 2 hours ago');
    expect(rowText(rows[0])).not.toMatch(/status\./);
    expect(list.querySelector('.ant-tag, .ant-timeline')).toBeNull();
  });

  it('ends with the "created the task" row, also without a period', async () => {
    const list = await renderLog([]);
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rowText(rows[0])).toBe('Grace Hopper created the task · 2 hours ago');
  });

  it('exposes the time as a <time> element with the full localized date', async () => {
    const list = await renderLog([{ log_type: 'update', attribute_type: 'name', previous: 'Old', current: 'New' }]);
    const time = list.querySelector('li time') as HTMLTimeElement;
    expect(time.textContent).toBe('2 hours ago');
    expect(time.getAttribute('aria-label')).toBe('Dec 24, 2026, 10:00 AM');
    expect(new Date(time.dateTime).getTime()).not.toBeNaN();
  });

  it('uses the light color for dots in the light theme and the dark color in the dark theme', async () => {
    const status = {
      log_type: 'update',
      attribute_type: 'status',
      previous_status: { name: 'To Do', color_code: '#111111', color_code_dark: '#eeeeee' },
      next_status: { name: 'Done', color_code: '#222222', color_code_dark: '#dddddd' },
    };
    let list = await renderLog([status]);
    let dots = list.querySelectorAll<HTMLElement>('.wl-activity-dot');
    expect(dots[0].style.backgroundColor).toBe('rgb(17, 17, 17)');
    expect(dots[1].style.backgroundColor).toBe('rgb(34, 34, 34)');
    cleanup();

    mocks.themeMode = 'dark';
    list = await renderLog([status]);
    dots = list.querySelectorAll<HTMLElement>('.wl-activity-dot');
    expect(dots[0].style.backgroundColor).toBe('rgb(238, 238, 238)');
    expect(dots[1].style.backgroundColor).toBe('rgb(221, 221, 221)');
  });

  it('keeps ADD / REMOVE for assignees as the accessible name of a +/- glyph', async () => {
    const assigned_user = { name: 'Alan Turing' };
    const list = await renderLog([
      { log_type: 'assign', attribute_type: 'assignee', assigned_user },
      { log_type: 'unassign', attribute_type: 'assignee', assigned_user },
    ]);
    const [added, removed] = within(list).getAllByRole('listitem');
    expect(within(added).getByRole('img', { name: 'ADD' }).textContent).toBe('+');
    expect(within(removed).getByRole('img', { name: 'REMOVE' }).textContent).toBe('\u2212');
    expect(rowText(added)).toContain('added assignee');
    expect(rowText(added)).toContain('Alan Turing');
  });

  it('adds and removes labels with the label name and color', async () => {
    const list = await renderLog([
      { log_type: 'create', attribute_type: 'label', label_data: { name: 'Bug', color_code: '#ff0000' } },
    ]);
    const [row] = within(list).getAllByRole('listitem');
    expect(within(row).getByRole('img', { name: 'ADD' })).toBeTruthy();
    expect(rowText(row)).toContain('Bug');
    expect(row.querySelector<HTMLElement>('.wl-activity-dot')?.style.backgroundColor).toBe('rgb(255, 0, 0)');
  });

  it('truncates long values to 28 characters and keeps the full text focusable', async () => {
    const long = 'A very long project name that goes on and on';
    const list = await renderLog([
      { log_type: 'update', attribute_type: 'project', previous: long, current: 'Short' },
    ]);
    const values = list.querySelectorAll<HTMLElement>('li:first-child .wl-activity-value');
    expect(values[0].textContent).toBe(`${long.slice(0, 27)}...`);
    expect(values[0].tabIndex).toBe(0);
    expect(values[1].textContent).toBe('Short');
  });

  it('strips markup from values instead of rendering it', async () => {
    const list = await renderLog([
      { log_type: 'update', attribute_type: 'comment', previous: '<img src=x onerror=alert(1)>hi', current: '<b>bye</b>' },
    ]);
    expect(list.querySelector('img[onerror], b')).toBeNull();
    expect(rowText(within(list).getAllByRole('listitem')[0])).toContain('hi');
  });

  it.each([
    ['priority', { previous_priority: { name: 'Low' }, next_priority: { name: 'High' } }, 'Low High'],
    ['phase', { previous_phase: { name: 'Plan' }, next_phase: { name: 'Build' } }, 'Plan Build'],
    ['progress', { previous: '40', current: '60' }, '40% 60%'],
    ['weight', { previous: '10', current: '20' }, 'Weight: 10 Weight: 20'],
    ['name', { previous: 'Old name', current: 'New name' }, 'Old name New name'],
    ['estimation', { previous: undefined, current: '2h' }, 'None 2h'],
    ['time log', { previous: '1h', current: '3h' }, '1h 3h'],
  ] as const)('renders %s changes inline', async (attribute_type, data, expected) => {
    const list = await renderLog([{ log_type: 'update', attribute_type, ...data } as Partial<IActivityLog>]);
    expect(rowText(within(list).getAllByRole('listitem')[0])).toContain(expected);
  });

  it('shows time log moves as From / To text with a warning dot and keeps restricted strings', async () => {
    const list = await renderLog([
      { log_type: 'update', attribute_type: 'time log', source: 'moved_from', previous: 'Project A', current: '3h' },
      { log_type: 'update', attribute_type: 'time log', source: 'moved_to', previous: '3h', current: undefined },
    ]);
    const [from, to] = within(list).getAllByRole('listitem');
    expect(rowText(from)).toContain('moved the time log From Project A 3h');
    expect(rowText(to)).toContain('3h To another project');
    expect(from.querySelectorAll('.wl-activity-dot')).toHaveLength(2);
  });

  it('shows the automation source after a status change', async () => {
    const list = await renderLog([
      {
        log_type: 'update',
        attribute_type: 'status',
        source: 'GitHub PR #12',
        previous_status: { name: 'To Do' },
        next_status: { name: 'Done' },
      },
    ]);
    expect(list.querySelector('.wl-activity-source')?.textContent).toBe('GitHub PR #12');
  });

  describe('90-day history gate', () => {
    const old = { log_type: 'update', attribute_type: 'name', previous: 'a', current: 'b', created_at: hoursAgo(24 * 120) };
    const recent = { log_type: 'update', attribute_type: 'name', previous: 'c', current: 'd' };

    it('hides older entries without Business access and shows the compact footer', async () => {
      mocks.hasBusinessAccess = false;
      const list = await renderLog([recent, old]);
      expect(within(list).getAllByRole('listitem')).toHaveLength(2); // recent + created row
      expect(screen.getByText('Activity history is limited to the last 90 days on this plan')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'View activity history' })).toBeTruthy();
    });

    it('shows every entry and no footer with Business access', async () => {
      const list = await renderLog([recent, old]);
      expect(within(list).getAllByRole('listitem')).toHaveLength(3);
      expect(screen.queryByText(/limited to the last 90 days/)).toBeNull();
    });
  });
});
