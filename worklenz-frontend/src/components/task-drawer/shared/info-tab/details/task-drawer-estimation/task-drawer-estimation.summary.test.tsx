import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Form } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit: vi.fn() }, connected: true }),
}));

import TaskDrawerEstimation from './task-drawer-estimation';
import { TaskDetailsModeContext } from '../task-details-mode-context';

const t = ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as TFunction;
const task = { id: 'task-1', total_hours: 2, total_minutes: 30 } as any;

const Harness = ({ mode, requestExpand }: { mode: 'summary' | 'expanded'; requestExpand: () => void }) => {
  const [form] = Form.useForm();
  return (
    <TaskDetailsModeContext.Provider value={{ mode, summary: null, requestExpand }}>
      <div data-compact="1">
        <Form form={form}>
          <TaskDrawerEstimation t={t} task={task} form={form} />
        </Form>
      </div>
    </TaskDetailsModeContext.Provider>
  );
};

describe('TaskDrawerEstimation (collapsed summary chip)', () => {
  it('renders a real, labelled <button> so the icon-only chip is keyboard reachable', () => {
    render(<Harness mode="summary" requestExpand={vi.fn()} />);
    const chip = screen.getByRole('button', { name: 'Time Estimation: 2 h 30 m' });
    expect(chip.tagName).toBe('BUTTON');
    expect(chip).toHaveAttribute('type', 'button');
    expect(chip).toHaveAttribute('title', '2 h 30 m');
  });

  it('requests expand with the estimation field on Enter, Space and click', async () => {
    const requestExpand = vi.fn();
    const user = userEvent.setup();
    render(<Harness mode="summary" requestExpand={requestExpand} />);
    const chip = screen.getByRole('button', { name: 'Time Estimation: 2 h 30 m' });

    await user.tab();
    // Tab order starts at the chip: it is the first focusable element in the group.
    expect(chip).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(requestExpand).toHaveBeenLastCalledWith('estimation');
    await user.keyboard(' ');
    expect(requestExpand).toHaveBeenCalledTimes(2);
    await user.click(chip);
    expect(requestExpand).toHaveBeenCalledTimes(3);
  });

  it('does not render the chip button in expanded mode', () => {
    render(<Harness mode="expanded" requestExpand={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Time Estimation/ })).not.toBeInTheDocument();
  });
});
