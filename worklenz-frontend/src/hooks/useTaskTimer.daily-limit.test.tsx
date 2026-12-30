import { act, cleanup, render, renderHook } from '@testing-library/react';
import { configureStore, type UnknownAction } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocketEvents } from '@/shared/socket-events';

const runtime = vi.hoisted(() => ({
  socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
  confirm: vi.fn(),
}));
vi.mock('@/app/store', () => ({
  store: { getState: () => ({ taskManagement: { entities: {} } }) },
}));
vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket: runtime.socket }) }));
vi.mock('@/shared/antd-imports', () => ({
  message: { warning: vi.fn() },
  Modal: { confirm: runtime.confirm },
  Button: () => null,
  Typography: { Text: () => null },
  PlayCircleFilled: () => null,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/api/tasks/task-time-logs.api.service', () => ({ taskTimeLogsApiService: {} }));
vi.mock('@/features/task-management/task-management.slice', () => ({
  selectTaskById: () => undefined,
  updateTask: (payload: unknown) => ({ type: 'task/update', payload }),
}));
vi.mock('@/features/tasks/tasks.slice', () => ({
  updateTaskTimeTracking: (payload: unknown) => ({ type: 'timer/set', payload }),
}));

import NavbarTimer from '@/features/navbar/timers/NavbarTimer';
import { useTaskTimer } from './useTaskTimer';

interface TimerState {
  taskReducer: { activeTimers: Record<string, number> };
}

const START_TIME = '2026-11-14T10:00:00.000Z';

function renderRunningTimer() {
  const initialState: TimerState = { taskReducer: { activeTimers: {} } };
  const store = configureStore({
    reducer: (state = initialState, action: UnknownAction): TimerState => {
      if (action.type !== 'timer/set') return state;
      const { taskId, timeTracking } = action.payload as {
        taskId: string;
        timeTracking: number | null;
      };
      const activeTimers = { ...state.taskReducer.activeTimers };
      if (timeTracking === null) delete activeTimers[taskId];
      else activeTimers[taskId] = timeTracking;
      return { taskReducer: { activeTimers } };
    },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const hook = renderHook(() => useTaskTimer('task', Date.parse(START_TIME)), { wrapper });
  return { ...hook, wrapper };
}

/** Delivers the refusal to every mounted hook, as the socket does. */
function answerStop(remainingSeconds: number) {
  const listeners = runtime.socket.on.mock.calls
    .filter(([event]) => event === SocketEvents.TASK_TIMER_STOP.toString())
    .map(([, listener]) => listener);
  act(() =>
    listeners.forEach(listener =>
      listener({
        task_id: 'task',
        over_limit: true,
        start_time: START_TIME,
        elapsed_seconds: 7200,
        remaining_seconds: remainingSeconds,
        exceeded_day: '2026-11-14',
      })
    )
  );
}

function closeDialogs() {
  runtime.confirm.mock.calls.forEach(([dialog]) => dialog.afterClose?.());
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
});
afterEach(() => {
  closeDialogs();
  cleanup();
  vi.useRealTimers();
});

describe('task timer stop refused by the daily limit', () => {
  it.each([
    {
      remaining: 3600,
      okText: 'Log Remaining (1h 0m)',
      payload: { task_id: 'task', override_seconds: 3600 },
    },
    { remaining: 0, okText: 'Discard Timer', payload: { task_id: 'task', discard: true } },
  ])('keeps the timer running and offers $okText', ({ remaining, okText, payload }) => {
    const { result } = renderRunningTimer();

    answerStop(remaining);

    expect(result.current.started).toBe(true);
    expect(result.current.timeString).toBe('2h 0m 0s');
    expect(runtime.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Daily Time Limit Exceeded', okText })
    );
    runtime.confirm.mock.calls[0][0].onOk();
    expect(runtime.socket.emit).toHaveBeenCalledWith(
      SocketEvents.TASK_TIMER_STOP.toString(),
      JSON.stringify(payload)
    );
  });

  it.each([
    { otherView: 'the task drawer', mount: () => renderRunningTimer() },
    {
      otherView: 'the navbar popover',
      mount: (wrapper: (props: { children: ReactNode }) => ReactNode) =>
        render(<NavbarTimer taskId="task" isRunning startTime={START_TIME} />, { wrapper }),
    },
  ])(
    'asks once with the list row and $otherView mounted, and again after the answer',
    ({ mount }) => {
      const { wrapper } = renderRunningTimer();
      mount(wrapper);

      answerStop(0);
      expect(runtime.confirm).toHaveBeenCalledTimes(1);

      closeDialogs();
      answerStop(0);
      expect(runtime.confirm).toHaveBeenCalledTimes(2);
    }
  );
});
