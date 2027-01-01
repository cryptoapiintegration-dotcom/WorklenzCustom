import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { notificationsApiService } from '@/api/notifications/notifications.api.service';
import type { IInboxActivityItem } from '@/types/home/inbox.types';
import ActivityList from './ActivityList';

// No i18n instance in tests: resolve each key to its `defaultValue`.
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options: { defaultValue?: string } = {}) => options.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}));

vi.mock('@/api/notifications/notifications.api.service', () => ({
  notificationsApiService: {
    getActivity: vi.fn(),
    updateNotification: vi.fn(),
    markNotificationUnread: vi.fn(),
  },
}));

vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket: null }) }));

const openTask = vi.hoisted(() => vi.fn());
vi.mock('../../home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => openTask }));

const getActivity = vi.mocked(notificationsApiService.getActivity);
const markRead = vi.mocked(notificationsApiService.updateNotification);
const markUnread = vi.mocked(notificationsApiService.markNotificationUnread);

const item = (overrides: Partial<IInboxActivityItem>): IInboxActivityItem => ({
  id: 'n1',
  message: '<b>Alice</b> mentioned you',
  message_key: null,
  message_params: null,
  notification_type_key: null,
  created_at: new Date().toISOString(),
  read: false,
  resolved: false,
  task_id: 't1',
  task_name: 'Fix login',
  project_id: 'p1',
  project_name: 'Web app',
  project_color: null,
  comment_id: null,
  ...overrides,
});

const answer = (items: IInboxActivityItem[]) =>
  getActivity.mockResolvedValue({ done: true, body: { items, next_cursor: null } });

describe('ActivityList', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    markRead.mockResolvedValue({ done: true, body: null });
    markUnread.mockResolvedValue({ done: true, body: null });
  });

  it('shows a failed load as an error with retry, not as an empty list', async () => {
    getActivity.mockRejectedValueOnce(new Error('offline'));
    render(<ActivityList />);

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your activity.");
    expect(screen.queryByText('No task activity yet')).not.toBeInTheDocument();

    answer([]);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('No task activity yet')).toBeInTheDocument();
  });

  it.each([
    ['a comment item at its comment', 'c1', 'mention'],
    ['an item without a comment', null, 'notification'],
  ])('opens %s and marks it read', async (_name, commentId, accessFrom) => {
    answer([item({ comment_id: commentId })]);
    render(<ActivityList />);

    await userEvent.click(await screen.findByRole('button', { name: /mentioned you/ }));

    expect(openTask).toHaveBeenCalledWith('t1', 'p1', commentId ?? undefined, accessFrom);
    expect(markRead).toHaveBeenCalledWith('n1');
    expect(screen.queryByRole('img', { name: 'Unread' })).not.toBeInTheDocument();
  });

  it('marks a read item unread without opening the task', async () => {
    answer([item({ read: true, resolved: true })]);
    render(<ActivityList />);

    expect(await screen.findByText('Resolved')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark as unread' }));

    expect(markUnread).toHaveBeenCalledWith('n1');
    expect(screen.getByRole('img', { name: 'Unread' })).toBeInTheDocument();
    expect(openTask).not.toHaveBeenCalled();
  });
});
