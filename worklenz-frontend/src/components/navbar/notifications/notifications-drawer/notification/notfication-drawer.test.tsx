import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SocketEvents } from '@/shared/socket-events';
import NotificationDrawer from './notfication-drawer';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  return {
    listeners,
    socket: {
      on: (event: string, handler: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(handler);
      },
      removeListener: (event: string, handler: () => void) => {
        listeners.get(event)?.delete(handler);
      },
    },
    dispatch: vi.fn((_action: { type: string }) => ({ finally: vi.fn() })),
    state: {
      notificationReducer: {
        isDrawerOpen: false,
        notificationType: 'Unread',
        notifications: [],
        invitations: [],
      },
      adminCenterReducer: {},
    },
  };
});

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: mocks.socket, connected: true }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));
vi.mock('@/features/navbar/notificationSlice', () => ({
  fetchInvitations: () => ({ type: 'fetchInvitations' }),
  fetchNotifications: (filter: string) => ({ type: `fetchNotifications:${filter}` }),
  fetchUnreadCount: () => ({ type: 'fetchUnreadCount' }),
  setNotificationType: () => ({ type: 'setNotificationType' }),
  toggleDrawer: () => ({ type: 'toggleDrawer' }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));
vi.mock('@/hooks/useMixpanelTracking', () => ({
  useMixpanelTracking: () => ({ trackMixpanelEvent: vi.fn() }),
}));
vi.mock('@/services/auth/auth.service', () => ({
  createAuthService: () => ({ isOwnerOrAdmin: () => false, getCurrentSession: () => null }),
}));
vi.mock('@/api/settings/profile/profile-settings.api.service', () => ({
  profileSettingsApiService: { getNotificationSettings: () => Promise.resolve({ done: false }) },
}));
vi.mock('@/components/appsumo-popup/AppSumoUpgradeModal', () => ({
  AppSumoUpgradeModal: () => null,
}));

const emit = (event: SocketEvents) =>
  act(() => {
    mocks.listeners.get(event.toString())?.forEach(handler => handler());
  });

const dispatched = () => mocks.dispatch.mock.calls.map(([action]) => action.type);

describe('NotificationDrawer comment reads', () => {
  beforeEach(() => {
    mocks.listeners.clear();
    mocks.dispatch.mockClear();
  });

  afterEach(cleanup);

  it('refreshes the bell count and the list when notifications were read by viewing comments', async () => {
    render(<NotificationDrawer />);
    await act(async () => {});
    mocks.dispatch.mockClear();

    emit(SocketEvents.NOTIFICATIONS_READ);

    expect(dispatched()).toEqual(['fetchUnreadCount', 'fetchNotifications:Unread']);
  });

  it('stops listening when unmounted', async () => {
    const view = render(<NotificationDrawer />);
    await act(async () => {});

    view.unmount();

    expect(mocks.listeners.get(SocketEvents.NOTIFICATIONS_READ.toString())?.size).toBe(0);
  });
});
