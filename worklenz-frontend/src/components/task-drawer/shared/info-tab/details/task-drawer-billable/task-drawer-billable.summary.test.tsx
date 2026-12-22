import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const emit = vi.hoisted(() => vi.fn());
const restricted = vi.hoisted(() => ({ value: false }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ subscription_type: 'business' }) }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ taskDrawerReducer: { taskFormViewModel: { task: { billable: true } } } }),
}));
vi.mock('@/hooks/useAppSumoTracking', () => ({ useAppSumoTracking: () => ({ trackAppSumoEvent: vi.fn() }) }));
vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit }, connected: true }),
}));
vi.mock('@/utils/subscription-utils', () => ({
  shouldRestrictBillableFeature: () => restricted.value,
}));
vi.mock('@/features/admin-center/admin-center.slice', () => ({
  toggleUpgradeModal: () => ({ type: 'ui/toggleUpgradeModal' }),
}));

import { SocketEvents } from '@/shared/socket-events';
import TaskDrawerBillable from './task-drawer-billable';
import { TaskDetailsModeContext } from '../task-details-mode-context';

const task = { id: 'task-1', billable: true } as any;

const renderBillable = (props: { disabled?: boolean } = {}) =>
  render(
    <TaskDetailsModeContext.Provider value={{ mode: 'summary', summary: null }}>
      <TaskDrawerBillable task={task} {...props} />
    </TaskDetailsModeContext.Provider>
  );

describe('TaskDrawerBillable (collapsed summary chip)', () => {
  beforeEach(() => {
    emit.mockClear();
    restricted.value = false;
  });

  it('opens a small popover holding the existing Switch on click; toggling emits the existing event', async () => {
    renderBillable();
    const chip = screen.getByRole('button', { name: 'Billable: on' });
    expect(chip).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('aria-expanded', 'true'));
    const toggle = await screen.findByRole('switch', { name: 'Billable' });
    expect(toggle).toBeChecked();

    fireEvent.click(toggle);
    expect(emit).toHaveBeenCalledWith(SocketEvents.TASK_BILLABLE_CHANGE.toString(), { task_id: 'task-1', billable: false });
  });

  it('closes the popover on Escape', async () => {
    renderBillable();
    const chip = screen.getByRole('button', { name: 'Billable: on' });
    fireEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('aria-expanded', 'true'));
    fireEvent.keyDown(chip, { key: 'Escape' });
    await waitFor(() => expect(chip).toHaveAttribute('aria-expanded', 'false'));
  });

  it('is a static chip with no popup for read-only users', () => {
    renderBillable({ disabled: true });
    expect(screen.queryByRole('button', { name: /Billable/ })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Billable: on' })).toHaveClass('is-static');
  });

  it('renders no chip on restricted plans (the upsell stays in the expanded view)', () => {
    restricted.value = true;
    const { container } = renderBillable();
    expect(container).toBeEmptyDOMElement();
  });
});
