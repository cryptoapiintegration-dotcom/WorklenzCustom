import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/task-management.types';
import { SocketEvents } from '@/shared/socket-events';

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  state: {
    priorityReducer: {
      priorities: [
        { id: 'low-priority', name: 'Low', color_code: '#75c997' },
        { id: 'high-priority', name: 'High', color_code: '#f37070' },
      ],
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit: mocks.emit }, connected: true }),
}));

import TaskPriorityDropdown from './task-priority-dropdown';

const renderDropdown = (priority: string | null) =>
  render(
    <TaskPriorityDropdown
      task={{ id: 'task-1', priority } as unknown as Task}
      projectId="project-1"
    />
  );

const emittedPayload = () => {
  expect(mocks.emit).toHaveBeenCalledTimes(1);
  const [event, body] = mocks.emit.mock.calls[0];
  expect(event).toBe(SocketEvents.TASK_PRIORITY_CHANGE.toString());
  return JSON.parse(body);
};

describe('TaskPriorityDropdown with "No priority"', () => {
  beforeEach(() => mocks.emit.mockClear());

  it('shows "No priority" for a task without one instead of a default', () => {
    renderDropdown(null);

    expect(screen.getByRole('button')).toHaveTextContent('No priority');
    expect(screen.queryByText('Medium')).not.toBeInTheDocument();
  });

  it('clears the priority by sending an explicit null', () => {
    renderDropdown('high-priority');
    fireEvent.click(screen.getByRole('button', { name: 'High' }));

    fireEvent.click(screen.getByText('No priority').closest('button') as HTMLElement);

    expect(emittedPayload()).toMatchObject({ task_id: 'task-1', priority_id: null });
  });

  it('offers every priority to a task without one', () => {
    renderDropdown(null);
    const trigger = screen.getByRole('button');
    fireEvent.click(trigger);

    const noPriorityOption = screen
      .getAllByText('No priority')
      .map(label => label.closest('button'))
      .find(button => button !== trigger);
    expect(noPriorityOption).toHaveAttribute('aria-current', 'true');
    expect(noPriorityOption).toHaveTextContent('Current');
    fireEvent.click(screen.getByText('Low').closest('button') as HTMLElement);

    expect(emittedPayload()).toMatchObject({ priority_id: 'low-priority' });
  });
});
