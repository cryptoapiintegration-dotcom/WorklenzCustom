import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { notificationsApiService } from '@/api/notifications/notifications.api.service';
import { SocketEvents } from '@/shared/socket-events';
import type { IInboxActivityItem, INotificationStatePayload } from '@/types/home/inbox.types';
import { useInboxActivity } from './useInboxActivity';

vi.mock('@/api/notifications/notifications.api.service', () => ({
  notificationsApiService: {
    getActivity: vi.fn(),
    updateNotification: vi.fn(),
    markNotificationUnread: vi.fn(),
  },
}));

type Handler = (payload?: unknown) => void;

const socket = vi.hoisted(() => {
  const listeners = new Map<string, Handler>();
  return {
    listeners,
    on: (event: string, handler: Handler) => listeners.set(event, handler),
    off: (event: string) => listeners.delete(event),
    emit: (event: string, payload?: unknown) => listeners.get(event)?.(payload),
  };
});
vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket }) }));

const getActivity = vi.mocked(notificationsApiService.getActivity);
const markRead = vi.mocked(notificationsApiService.updateNotification);

const item = (id: string, minute: number, commentId: string | null = null): IInboxActivityItem => ({
  id,
  message: id,
  message_key: null,
  message_params: null,
  notification_type_key: null,
  created_at: new Date(Date.UTC(2027, 0, 1, 10, minute)).toISOString(),
  read: false,
  resolved: false,
  task_id: 't1',
  task_name: 'Task',
  project_id: 'p1',
  project_name: 'Project',
  project_color: null,
  comment_id: commentId,
});

const page = (items: IInboxActivityItem[], nextCursor: string | null = null) => ({
  done: true,
  body: { items, next_cursor: nextCursor },
});

const pushState = (payload: INotificationStatePayload) =>
  act(() => {
    socket.emit(SocketEvents.NOTIFICATIONS_STATE_CHANGE.toString(), payload);
  });

const pushNotification = () =>
  act(async () => {
    socket.emit(SocketEvents.NOTIFICATIONS_UPDATE.toString());
  });

const renderLoaded = async () => {
  const hook = renderHook(() => useInboxActivity());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
};

const ids = (items: IInboxActivityItem[]) => items.map(entry => entry.id);

describe('useInboxActivity', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    socket.listeners.clear();
  });

  it.each([
    [
      'read',
      { changes: [{ id: 'a', read: true }] },
      [
        ['a', true, false],
        ['b', false, false],
      ],
    ],
    [
      'resolve',
      { changes: [{ id: 'a', read: true, resolved: true }] },
      [
        ['a', true, true],
        ['b', false, false],
      ],
    ],
    ['delete', { changes: [{ id: 'a', deleted: true }] }, [['b', false, false]]],
    [
      'read all',
      { all_read: true },
      [
        ['a', true, false],
        ['b', true, false],
      ],
    ],
  ])('applies a pushed %s change without reading again', async (_name, payload, expected) => {
    getActivity.mockResolvedValue(page([item('a', 2), item('b', 1)]));
    const { result } = await renderLoaded();

    pushState(payload);

    expect(result.current.items.map(i => [i.id, i.read, i.resolved])).toEqual(expected);
    expect(getActivity).toHaveBeenCalledTimes(1);
  });

  it('pages back with the cursor and keeps the older rows when a new one arrives', async () => {
    getActivity
      .mockResolvedValueOnce(page([item('c', 3), item('b', 2, 'comment')], 'after-b'))
      .mockResolvedValueOnce(page([item('a', 1)]))
      // The comment of row b was edited: the server replaced the row with a new one.
      .mockResolvedValueOnce(page([item('b2', 4, 'comment'), item('c', 3)], 'after-c'));
    const { result } = await renderLoaded();

    await act(() => result.current.loadMore());
    expect(getActivity).toHaveBeenLastCalledWith('after-b');
    expect(ids(result.current.items)).toEqual(['c', 'b', 'a']);

    await pushNotification();

    expect(ids(result.current.items)).toEqual(['b2', 'c', 'a']);
    expect(result.current.hasMore).toBe(false);
  });

  it('reads once more when a change arrives while a read is on its way', async () => {
    let answer: (value: ReturnType<typeof page>) => void = () => {};
    getActivity
      .mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
      .mockResolvedValueOnce(page([item('b', 2), item('a', 1)]));
    const { result } = renderHook(() => useInboxActivity());

    await pushNotification();
    await pushNotification();
    expect(getActivity).toHaveBeenCalledTimes(1);
    await act(async () => answer(page([item('a', 1)])));

    expect(getActivity).toHaveBeenCalledTimes(2);
    expect(ids(result.current.items)).toEqual(['b', 'a']);
  });

  it('treats done=false as a failure and recovers on retry', async () => {
    getActivity
      .mockResolvedValueOnce({ done: false, body: { items: [], next_cursor: null } })
      .mockResolvedValueOnce(page([item('a', 1)]));
    const { result } = await renderLoaded();
    expect(result.current.error).toBe(true);

    await act(async () => result.current.retry());

    expect(result.current.error).toBe(false);
    expect(ids(result.current.items)).toEqual(['a']);
  });

  it('puts the unread mark back when marking as read fails', async () => {
    getActivity.mockResolvedValue(page([item('a', 1)]));
    markRead.mockRejectedValue(new Error('offline'));
    const { result } = await renderLoaded();

    await act(() => result.current.setRead('a', true));

    expect(markRead).toHaveBeenCalledWith('a');
    expect(result.current.items[0].read).toBe(false);
  });
});
