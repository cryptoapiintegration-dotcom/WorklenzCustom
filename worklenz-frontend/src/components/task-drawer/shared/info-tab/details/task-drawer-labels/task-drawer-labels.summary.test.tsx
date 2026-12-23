import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';

const emit = vi.hoisted(() => vi.fn());

// Stable state object: a fresh `labels` array on every selector call would
// retrigger the component's effects on each render and loop forever.
const mockState = vi.hoisted(() => ({
  taskLabelsReducer: { labels: [{ id: 'l1', name: 'Bug', color_code: '#ff0000' }] },
  themeReducer: { mode: 'light' },
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ team_id: 'team-1' }) }),
}));
vi.mock('@/hooks/useTabSearchParam', () => ({ default: () => ({ tab: 'tasks-list' }) }));
vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit, once: vi.fn(), on: vi.fn(), off: vi.fn() }, connected: true }),
}));

import TaskDrawerLabels from './task-drawer-labels';
import { TaskDetailsModeContext } from '../task-details-mode-context';

const t = ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as TFunction;

const task = {
  id: 'task-1',
  labels: [
    { id: 'l1', name: 'Bug', color_code: '#ff0000' },
    { id: 'l2', name: 'UI', color_code: '#00ff00' },
    { id: 'l3', name: 'Q4', color_code: '#0000ff' },
  ],
} as any;

const renderLabels = (mode: 'summary' | 'expanded', isGuest = false) =>
  render(
    <TaskDetailsModeContext.Provider value={{ mode, summary: null }}>
      <TaskDrawerLabels task={task} t={t} isGuest={isGuest} />
    </TaskDetailsModeContext.Provider>
  );

describe('TaskDrawerLabels (collapsed summary chip)', () => {
  beforeEach(() => emit.mockClear());

  it('renders ONE merged chip: first label name plus +N, with the full list as its accessible name', () => {
    renderLabels('summary');
    const chip = screen.getByRole('button', { name: 'Labels: Bug, UI, Q4' });
    expect(chip).toHaveTextContent('Bug');
    expect(chip).toHaveTextContent('+2');
    expect(chip).toHaveAttribute('aria-haspopup', 'listbox');
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    // The expanded-mode chips and the "+" button are not rendered in the bar.
    expect(screen.queryByRole('button', { name: 'Add label' })).not.toBeInTheDocument();
  });

  it('opens the existing labels dropdown with a single click and reports aria-expanded', async () => {
    renderLabels('summary');
    const chip = screen.getByRole('button', { name: 'Labels: Bug, UI, Q4' });
    fireEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('aria-expanded', 'true'));
    expect(await screen.findByPlaceholderText('taskInfoTab.labels.labelInputPlaceholder')).toBeInTheDocument();
  });

  it('still emits the existing TASK_LABELS_CHANGE event when a label is chosen from the chip dropdown', async () => {
    renderLabels('summary');
    fireEvent.click(screen.getByRole('button', { name: 'Labels: Bug, UI, Q4' }));
    const option = await screen.findByText('Bug', { selector: '.ant-list-item *' });
    fireEvent.click(option);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(emit.mock.calls[0][1])).toMatchObject({ task_id: 'task-1', label_id: 'l1' });
  });

  it('closes on Escape and returns focus to the chip', async () => {
    renderLabels('summary');
    const chip = screen.getByRole('button', { name: 'Labels: Bug, UI, Q4' });
    chip.focus();
    fireEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('aria-expanded', 'true'));
    fireEvent.keyDown(await screen.findByPlaceholderText('taskInfoTab.labels.labelInputPlaceholder'), {
      key: 'Escape',
      code: 'Escape',
    });
    await waitFor(() => expect(chip).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() => expect(chip).toHaveFocus());
  });

  it('keeps the chip marked keep-visible while the dropdown is open, so the bar cannot hide it', async () => {
    const view = renderLabels('summary');
    const chip = screen.getByRole('button', { name: 'Labels: Bug, UI, Q4' });
    expect(chip).not.toHaveClass('is-keep-visible');
    fireEvent.click(chip);
    await waitFor(() => expect(chip).toHaveClass('is-keep-visible'));
    // Removing the last value with the dropdown open keeps the same, still-open trigger mounted.
    view.rerender(
      <TaskDetailsModeContext.Provider value={{ mode: 'summary', summary: null }}>
        <TaskDrawerLabels task={{ ...task, labels: [] }} t={t} isGuest={false} />
      </TaskDetailsModeContext.Provider>
    );
    const sameChip = screen.getByRole('button', { name: /Labels/ });
    expect(sameChip).toBe(chip);
    expect(sameChip).toHaveAttribute('aria-expanded', 'true');
    expect(sameChip).toHaveClass('is-keep-visible');
  });

  it('renders a static, non-interactive chip for guests', () => {
    renderLabels('summary', true);
    expect(screen.queryByRole('button', { name: /Labels:/ })).not.toBeInTheDocument();
    const chip = screen.getByRole('group', { name: 'Labels: Bug, UI, Q4' });
    expect(chip).toHaveClass('is-static');
  });

  it('keeps the expanded layout (individual chips + add button) in expanded mode', () => {
    renderLabels('expanded');
    expect(screen.getByRole('button', { name: 'Add label' })).toBeInTheDocument();
    expect(screen.getByText('Bug')).toBeInTheDocument();
  });
});
