import { useCallback, useEffect, useRef, useState } from 'react';
import { notificationsApiService } from '@/api/notifications/notifications.api.service';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import type {
  IInboxActivityItem,
  IInboxActivityPage,
  INotificationStatePayload,
} from '@/types/home/inbox.types';

const fetchPage = async (cursor?: string): Promise<IInboxActivityPage> => {
  const res = await notificationsApiService.getActivity(cursor);
  // A failed request is also answered with HTTP 200 and done=false.
  if (!res.done) throw new Error(res.message);
  return res.body;
};

interface ActivityState {
  items: IInboxActivityItem[];
  nextCursor: string | null;
}

const time = (item: IInboxActivityItem) => new Date(item.created_at).getTime();

/**
 * Puts a freshly read first page in front of the older rows already loaded. A comment has one row
 * per person, so an older row of a comment that has a new one was replaced on the server.
 */
const mergeFirstPage = (previous: ActivityState, page: IInboxActivityPage): ActivityState => {
  const oldest = page.items[page.items.length - 1];
  const reachesLoaded =
    !!oldest && previous.items.some(item => page.items.some(fresh => fresh.id === item.id));
  // Without an overlap there may be rows between the two, so start over from the fresh page.
  if (!page.next_cursor || !reachesLoaded) {
    return { items: page.items, nextCursor: page.next_cursor };
  }

  const ids = new Set(page.items.map(item => item.id));
  const commentIds = new Set(page.items.map(item => item.comment_id).filter(Boolean));
  const older = previous.items.filter(
    item =>
      !ids.has(item.id) &&
      time(item) <= time(oldest) &&
      !(item.comment_id && commentIds.has(item.comment_id))
  );
  return {
    items: [...page.items, ...older],
    nextCursor: older.length > 0 ? previous.nextCursor : page.next_cursor,
  };
};

const applyStateChange = (
  items: IInboxActivityItem[],
  payload: INotificationStatePayload
): IInboxActivityItem[] => {
  if (payload.all_read) return items.map(item => ({ ...item, read: true }));
  const changes = new Map((payload.changes ?? []).map(change => [change.id, change]));
  return items
    .filter(item => !changes.get(item.id)?.deleted)
    .map(item => {
      const change = changes.get(item.id);
      if (!change) return item;
      return {
        ...item,
        read: change.read ?? item.read,
        resolved: change.resolved ?? item.resolved,
      };
    });
};

/** The Home Inbox "Activity" list: paged, and kept current by the user's socket events. */
export const useInboxActivity = () => {
  const { socket } = useSocket();
  const [state, setState] = useState<ActivityState>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);

  const refreshing = useRef(false);
  const stale = useRef(false);

  // One first-page request at a time: a change that arrives meanwhile asks for one more after it.
  const refresh = useCallback(async () => {
    if (refreshing.current) {
      stale.current = true;
      return;
    }
    refreshing.current = true;
    do {
      stale.current = false;
      try {
        const page = await fetchPage();
        setState(previous => mergeFirstPage(previous, page));
        setError(false);
      } catch {
        setError(true);
      }
    } while (stale.current);
    refreshing.current = false;
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const retry = useCallback(() => {
    setLoading(true);
    setError(false);
    void refresh();
  }, [refresh]);

  const loadMore = useCallback(async () => {
    if (!state.nextCursor) return;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const page = await fetchPage(state.nextCursor);
      setState(previous => {
        const ids = new Set(previous.items.map(item => item.id));
        return {
          items: [...previous.items, ...page.items.filter(item => !ids.has(item.id))],
          nextCursor: page.next_cursor,
        };
      });
    } catch {
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }, [state.nextCursor]);

  const patch = useCallback((payload: INotificationStatePayload) => {
    setState(previous => ({ ...previous, items: applyStateChange(previous.items, payload) }));
  }, []);

  const setRead = useCallback(
    async (id: string, read: boolean) => {
      patch({ changes: [{ id, read }] });
      try {
        const res = read
          ? await notificationsApiService.updateNotification(id)
          : await notificationsApiService.markNotificationUnread(id);
        if (!res.done) throw new Error(res.message);
      } catch {
        patch({ changes: [{ id, read: !read }] });
      }
    },
    [patch]
  );

  useEffect(() => {
    if (!socket) return;

    const onNotification = () => void refresh();
    const onStateChange = (payload: INotificationStatePayload) => {
      patch(payload);
      // A page on its way may have been read before this change.
      if (refreshing.current) stale.current = true;
    };

    socket.on(SocketEvents.NOTIFICATIONS_UPDATE.toString(), onNotification);
    socket.on(SocketEvents.NOTIFICATIONS_STATE_CHANGE.toString(), onStateChange);
    // Events sent while the socket was down are gone, so read again.
    socket.on('connect', onNotification);
    return () => {
      socket.off(SocketEvents.NOTIFICATIONS_UPDATE.toString(), onNotification);
      socket.off(SocketEvents.NOTIFICATIONS_STATE_CHANGE.toString(), onStateChange);
      socket.off('connect', onNotification);
    };
  }, [socket, refresh, patch]);

  return {
    items: state.items,
    hasMore: !!state.nextCursor,
    loading,
    error,
    retry,
    loadMore,
    loadingMore,
    loadMoreError,
    setRead,
  };
};
