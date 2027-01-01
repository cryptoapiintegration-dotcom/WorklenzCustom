import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { workdayApi } from '@/api/workday/workday.api.service';
import WorkdayControl from './WorkdayControl';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  session: { current: null as Record<string, unknown> | null },
}));

vi.mock('@/api/api-client', () => ({ default: { request: mocks.request } }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => mocks.session.current }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: { defaultValue: string }) => options.defaultValue,
  }),
}));

const SERVER_NOW = '2026-03-10T12:00:00.000Z';

const stateAnswer = (session: { id: string; started_at: string } | null) => ({
  data: {
    done: true,
    body: { session, server_time: SERVER_NOW, today: '2026-03-10', timezone: 'UTC' },
  },
});

const openSession = { id: 'session-1', started_at: '2026-03-10T10:58:55.000Z' };

const renderControl = () => {
  const store = configureStore({
    reducer: { [workdayApi.reducerPath]: workdayApi.reducer },
    middleware: getDefaultMiddleware => getDefaultMiddleware().concat(workdayApi.middleware),
  });
  return render(
    <Provider store={store}>
      <WorkdayControl />
    </Provider>
  );
};

/** Lets mocked requests and the RTK Query updates they trigger settle. */
const settle = async (ms = 20) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const control = () => screen.getByTestId('workday-control');

const click = async () => {
  fireEvent.click(control());
  await settle();
};

const requestedUrls = () => mocks.request.mock.calls.map(([config]) => config.url);

describe('WorkdayControl', () => {
  beforeEach(() => {
    // Redux Toolkit delivers batched store updates on the next animation frame. Left real, that frame
    // can arrive after `settle()` has returned, and the control still shows its previous state.
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'Date',
        'performance',
      ],
    });
    // A device clock that is years off must not influence the elapsed time.
    vi.setSystemTime(new Date('2031-01-01T00:00:00.000Z'));
    mocks.request.mockReset();
    mocks.session.current = { team_id: 'team-1' };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('offers Run when not clocked in and switches to Stop after starting', async () => {
    mocks.request.mockResolvedValueOnce(stateAnswer(null));
    renderControl();
    await settle();

    expect(control()).toHaveTextContent('Run');
    expect(screen.queryByTestId('workday-elapsed')).not.toBeInTheDocument();

    mocks.request.mockResolvedValueOnce(stateAnswer({ id: 'session-1', started_at: SERVER_NOW }));
    await click();

    expect(mocks.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: 'post', url: '/api/v1/workday/start' })
    );
    expect(control()).toHaveTextContent('Stop');
    expect(screen.getByTestId('workday-elapsed')).toHaveTextContent('00:00:00');
  });

  it('counts elapsed time from the server clock and keeps ticking', async () => {
    mocks.request.mockResolvedValueOnce(stateAnswer(openSession));
    renderControl();
    await settle();

    expect(screen.getByTestId('workday-elapsed')).toHaveTextContent('01:01:05');
    await settle(5000);
    expect(screen.getByTestId('workday-elapsed')).toHaveTextContent('01:01:10');
  });

  it('closes exactly the session it shows', async () => {
    mocks.request.mockResolvedValueOnce(stateAnswer(openSession));
    renderControl();
    await settle();

    mocks.request.mockResolvedValueOnce(stateAnswer(null));
    await click();

    expect(mocks.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'post',
        url: '/api/v1/workday/stop',
        data: { session_id: 'session-1' },
      })
    );
    expect(control()).toHaveTextContent('Run');
  });

  it('keeps Stop when a stale tab is told that a newer session is open', async () => {
    mocks.request.mockResolvedValueOnce(stateAnswer(openSession));
    renderControl();
    await settle();

    mocks.request.mockResolvedValueOnce(
      stateAnswer({ id: 'session-2', started_at: '2026-03-10T11:59:00.000Z' })
    );
    await click();

    expect(control()).toHaveTextContent('Stop');
    expect(screen.getByTestId('workday-elapsed')).toHaveTextContent('00:01:00');
  });

  it('refetches the state when the tab regains focus', async () => {
    mocks.request.mockResolvedValueOnce(stateAnswer(null));
    renderControl();
    await settle();

    mocks.request.mockResolvedValueOnce(stateAnswer(openSession));
    fireEvent(window, new Event('focus'));
    await settle();

    expect(control()).toHaveTextContent('Stop');
  });

  it('lets the user retry when the state cannot be loaded', async () => {
    mocks.request.mockRejectedValueOnce(new Error('offline'));
    renderControl();
    await settle();

    expect(control()).toBeEnabled();

    mocks.request.mockResolvedValueOnce(stateAnswer(openSession));
    await click();

    expect(requestedUrls()).toEqual(['/api/v1/workday/current', '/api/v1/workday/current']);
    expect(control()).toHaveTextContent('Stop');
  });

  it('is not rendered for guests', async () => {
    mocks.session.current = { team_id: 'team-1', is_guest: true };
    renderControl();
    await settle();

    expect(screen.queryByTestId('workday-control')).not.toBeInTheDocument();
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
