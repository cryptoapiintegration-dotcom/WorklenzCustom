import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Form } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const emit = vi.hoisted(() => vi.fn());

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit }, connected: true }),
}));

import { SocketEvents } from '@/shared/socket-events';
import TaskDrawerEstimation from './task-drawer-estimation';
import { TaskDetailsModeContext } from '../task-details-mode-context';

const t = ((key: string, options?: { defaultValue?: string }) =>
  options?.defaultValue ?? key) as any;

const Harness = ({ hours, minutes }: { hours: number; minutes: number }) => {
  const [form] = Form.useForm();
  const task = { id: 'task-1', total_hours: hours, total_minutes: minutes } as any;
  return (
    <TaskDetailsModeContext.Provider value={{ mode: 'summary', summary: null }}>
      <Form form={form} initialValues={{ hours, minutes }}>
        <TaskDrawerEstimation t={t} task={task} form={form} />
      </Form>
      <button type="button">outside</button>
    </TaskDetailsModeContext.Provider>
  );
};

const hoursInput = () => screen.getByRole('spinbutton', { name: 'Hours' });
const minutesInput = () => screen.getByRole('spinbutton', { name: 'Minutes' });
const outside = () => screen.getByRole('button', { name: 'outside' });

const saved = () => emit.mock.calls.map(([, payload]) => JSON.parse(payload));
const estimate = (total_hours: number, total_minutes: number) =>
  expect.objectContaining({ task_id: 'task-1', total_hours, total_minutes });

describe('TaskDrawerEstimation: saving on blur', () => {
  beforeEach(() => {
    emit.mockClear();
  });

  it('sends nothing when the keyboard passes through both inputs', async () => {
    const user = userEvent.setup();
    render(<Harness hours={12} minutes={30} />);

    await user.tab();
    expect(hoursInput()).toHaveFocus();
    await user.tab();
    expect(minutesInput()).toHaveFocus();
    await user.tab();
    expect(outside()).toHaveFocus();

    expect(emit).not.toHaveBeenCalled();
  });

  it('sends nothing when an input is clicked and left without an edit', async () => {
    const user = userEvent.setup();
    render(<Harness hours={12} minutes={30} />);

    await user.click(hoursInput());
    await user.click(outside());

    expect(emit).not.toHaveBeenCalled();
  });

  it('saves a change of hours once', async () => {
    const user = userEvent.setup();
    render(<Harness hours={12} minutes={30} />);

    await user.clear(hoursInput());
    await user.type(hoursInput(), '3');
    await user.tab();
    await user.tab();

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toBe(SocketEvents.TASK_TIME_ESTIMATION_CHANGE.toString());
    expect(saved()).toEqual([estimate(3, 30)]);
  });

  it('saves a change of minutes', async () => {
    const user = userEvent.setup();
    render(<Harness hours={12} minutes={30} />);

    await user.clear(minutesInput());
    await user.type(minutesInput(), '45');
    await user.click(outside());

    expect(saved()).toEqual([estimate(12, 45)]);
  });

  it('saves a return to the old value even if the task never reported the first save', async () => {
    const user = userEvent.setup();
    render(<Harness hours={1} minutes={0} />);

    await user.clear(hoursInput());
    await user.type(hoursInput(), '2');
    await user.click(outside());
    await user.clear(hoursInput());
    await user.type(hoursInput(), '1');
    await user.click(outside());

    expect(saved()).toEqual([estimate(2, 0), estimate(1, 0)]);
  });

  it('takes an outside change into an untouched focused input and does not revert it', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness hours={1} minutes={0} />);

    await user.click(hoursInput());
    rerender(<Harness hours={5} minutes={0} />);
    expect(hoursInput()).toHaveValue('5');
    await user.click(outside());

    expect(emit).not.toHaveBeenCalled();
  });

  it('keeps what the user typed when an outside change arrives mid-edit', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness hours={1} minutes={0} />);

    await user.clear(hoursInput());
    await user.type(hoursInput(), '2');
    rerender(<Harness hours={5} minutes={0} />);
    expect(hoursInput()).toHaveValue('2');
    await user.click(outside());

    expect(saved()).toEqual([estimate(2, 0)]);
  });
});
