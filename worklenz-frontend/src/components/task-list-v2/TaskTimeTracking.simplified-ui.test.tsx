import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ simplifiedUi: false, timerHook: vi.fn() }));

vi.mock('@/hooks/useSimplifiedUi', () => ({
  useIsSimplifiedUi: () => state.simplifiedUi,
}));
vi.mock('@/hooks/useTaskTimerWithConflictCheck', () => ({
  useTaskTimerWithConflictCheck: (...args: unknown[]) => {
    state.timerHook(...args);
    return {
      started: false,
      timeString: '0m 0s',
      handleStartTimer: vi.fn(),
      handleStopTimer: vi.fn(),
    };
  },
}));
vi.mock('@/components/taskListCommon/task-timer/task-timer', () => ({
  default: () => <div data-testid="task-timer" />,
}));

import TaskTimeTracking from './TaskTimeTracking';

describe('TaskTimeTracking and WORKLENZ_SIMPLIFIED_UI', () => {
  beforeEach(() => {
    state.simplifiedUi = false;
    state.timerHook.mockClear();
  });

  it('flag off: renders the timer', () => {
    render(<TaskTimeTracking taskId="t1" isDarkMode={false} />);
    expect(screen.getByTestId('task-timer')).toBeInTheDocument();
  });

  it('flag on: renders nothing and never starts the timer hook', () => {
    state.simplifiedUi = true;
    const { container } = render(<TaskTimeTracking taskId="t1" isDarkMode={false} />);
    expect(screen.queryByTestId('task-timer')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
    expect(state.timerHook).not.toHaveBeenCalled();
  });
});
