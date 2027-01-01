import { useEffect } from 'react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { fetchActivityUnreadCount, fetchUnreadCount } from '@/features/navbar/notificationSlice';

/** Keeps the unread count behind the Inbox badges current on every Home page. */
export const useInboxActivityCount = () => {
  const dispatch = useAppDispatch();
  const { socket } = useSocket();

  useEffect(() => {
    void dispatch(fetchActivityUnreadCount());
  }, [dispatch]);

  useEffect(() => {
    if (!socket) return;

    const refreshCount = () => void dispatch(fetchActivityUnreadCount());
    const onStateChange = () => {
      refreshCount();
      // The bell counts the same rows, and another tab may have changed them.
      void dispatch(fetchUnreadCount());
    };

    socket.on(SocketEvents.NOTIFICATIONS_UPDATE.toString(), refreshCount);
    socket.on(SocketEvents.NOTIFICATIONS_STATE_CHANGE.toString(), onStateChange);
    socket.on('connect', refreshCount);
    return () => {
      socket.off(SocketEvents.NOTIFICATIONS_UPDATE.toString(), refreshCount);
      socket.off(SocketEvents.NOTIFICATIONS_STATE_CHANGE.toString(), onStateChange);
      socket.off('connect', refreshCount);
    };
  }, [socket, dispatch]);
};
