import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const formProps = vi.hoisted(() => ({ current: null as null | Record<string, any> }));
const isFreeUserMock = vi.hoisted(() => vi.fn(() => false));
const restrictBillableMock = vi.hoisted(() => vi.fn(() => false));
const globalPriorities = vi.hoisted(() => ({ current: [] as Array<Record<string, string>> }));
const simplifiedUi = vi.hoisted(() => ({ current: false }));

vi.mock('@/hooks/useSimplifiedUi', () => ({
  useIsSimplifiedUi: () => simplifiedUi.current,
  useSimplifiedUi: () => ({ simplifiedUi: simplifiedUi.current, loaded: true }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; count?: number }) =>
      (options?.defaultValue ?? key).replace('{{count}}', String(options?.count ?? '')),
  }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ subscription_type: 'business' }) }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      projectReducer: { project: { project_type: 'standard' } },
      priorityReducer: { priorities: globalPriorities.current },
    }),
}));
vi.mock('@/utils/subscription-utils', () => ({
  isFreeUser: isFreeUserMock,
  shouldRestrictBillableFeature: restrictBillableMock,
}));
vi.mock('@/lib/project/software-project', () => ({
  isSoftwareProjectType: (type?: string) => type === 'software',
}));

// The real form (sockets, Redux, every picker) is covered by the per-field tests; here we only
// care about the mode the section hands to it and that it stays mounted in both modes.
vi.mock('./task-details-form', () => ({
  default: (props: Record<string, any>) => {
    formProps.current = props;
    return (
      <form data-testid="details-form" data-mode={props.mode} className="wl-task-details">
        <button type="button" onClick={() => props.onRequestExpand?.('estimation')}>
          icon-only chip
        </button>
      </form>
    );
  },
}));

import TaskDetailsSection from './task-details-section';

const viewModel = (task: Record<string, unknown> = {}) =>
  ({
    task: { id: 'task-1', name: 'One', ...task },
    priorities: [
      { id: 'medium', name: 'Medium', value: '1' },
      { id: 'high', name: 'High', value: '2' },
    ],
  }) as any;

const toggleButton = () => screen.getByRole('button', { name: 'Details' });

describe('TaskDetailsSection', () => {
  beforeEach(() => {
    formProps.current = null;
    globalPriorities.current = [];
    simplifiedUi.current = false;
    isFreeUserMock.mockReturnValue(false);
    restrictBillableMock.mockReturnValue(false);
  });

  it('is collapsed by default and exposes aria-expanded / aria-controls on the header toggle', () => {
    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);

    const toggle = toggleButton();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const panelId = toggle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId as string)).toContainElement(screen.getByTestId('details-form'));
    expect(formProps.current?.mode).toBe('summary');
    expect(formProps.current?.summaryState).toMatchObject({ priority: true });
  });

  it('keeps the same mounted form while toggling between summary and expanded', () => {
    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    const form = screen.getByTestId('details-form');

    fireEvent.click(toggleButton());
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');
    expect(formProps.current?.mode).toBe('expanded');
    expect(screen.getByTestId('details-form')).toBe(form);

    fireEvent.click(toggleButton());
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('details-form')).toBe(form);
  });

  it('toggles from the keyboard (Enter / Space on a native button)', () => {
    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    const toggle = toggleButton();
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle).toHaveAttribute('type', 'button');
    toggle.focus();
    expect(toggle).toHaveFocus();
    // jsdom does not synthesize click from Enter/Space on buttons; a native button does in browsers.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps the expanded state across re-renders and socket updates of the same task', () => {
    const { rerender } = render(
      <TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />
    );
    fireEvent.click(toggleButton());

    rerender(
      <TaskDetailsSection
        taskFormViewModel={viewModel({ priority_id: 'high', labels: [{ id: 'l1', name: 'Bug' }] })}
        canCreateTask
      />
    );
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');
  });

  it('collapses again when another task opens, and when the drawer closes and reopens', () => {
    const { rerender } = render(
      <TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />
    );
    fireEvent.click(toggleButton());
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');

    rerender(
      <TaskDetailsSection
        taskFormViewModel={viewModel({ id: 'task-2', priority_id: 'high' })}
        canCreateTask
      />
    );
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');

    // Going back to the first task must not resurrect its old expanded state.
    fireEvent.click(toggleButton());
    rerender(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');

    // Drawer closes (view model reset) and the same task reopens.
    fireEvent.click(toggleButton());
    rerender(<TaskDetailsSection taskFormViewModel={{ task: {} } as any} canCreateTask />);
    rerender(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('does not persist the expanded state across mounts', () => {
    const first = render(
      <TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />
    );
    fireEvent.click(toggleButton());
    first.unmount();

    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows "+ Add details" when nothing is set and expands on click', () => {
    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'medium' })} canCreateTask />);
    const add = screen.getByRole('button', { name: 'Add details' });
    fireEvent.click(add);
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: 'Add details' })).not.toBeInTheDocument();
  });

  it('shows static "No details set" text for read-only users with nothing set', () => {
    render(
      <TaskDetailsSection
        taskFormViewModel={viewModel({ priority_id: 'medium' })}
        canCreateTask={false}
        isGuest
      />
    );
    expect(screen.getByText('No details set')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add details' })).not.toBeInTheDocument();
    // The header toggle still works so guests can read the full form.
    fireEvent.click(toggleButton());
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');
  });

  it('does not show the empty state when at least one field is non-default', () => {
    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    expect(screen.queryByRole('button', { name: 'Add details' })).not.toBeInTheDocument();
  });

  it('hides the recurring chip on the free plan', () => {
    isFreeUserMock.mockReturnValue(true);
    render(
      <TaskDetailsSection
        taskFormViewModel={viewModel({ priority_id: 'medium', schedule_id: 'schedule-1' })}
        canCreateTask
      />
    );
    expect(formProps.current?.summaryState?.recurring).toBe(false);
  });

  it('does not count billable as a chip on a restricted plan, so the empty state shows', () => {
    restrictBillableMock.mockReturnValue(true);
    render(<TaskDetailsSection taskFormViewModel={viewModel({ billable: true })} canCreateTask />);
    expect(formProps.current?.summaryState?.billable).toBe(false);
    expect(screen.getByRole('button', { name: 'Add details' })).toBeInTheDocument();
  });

  it('lets an icon-only chip expand Details', () => {
    render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'icon-only chip' }));
    });
    expect(toggleButton()).toHaveAttribute('aria-expanded', 'true');
  });

  describe('Priority chip on first render (TAS-118)', () => {
    const noValuePriorities = [
      { id: 'medium', name: 'Medium' },
      { id: 'high', name: 'High' },
    ];

    it('shows the chip from the task-info priorities without expanding Details', () => {
      render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'high' })} canCreateTask />);
      expect(toggleButton()).toHaveAttribute('aria-expanded', 'false');
      expect(formProps.current?.summaryState.priority).toBe(true);
    });

    it('resolves the value from the globally loaded priorities when task-info priorities carry none', () => {
      globalPriorities.current = [
        { id: 'medium', name: 'Medium', value: '1' },
        { id: 'high', name: 'High', value: '2' },
      ];
      const model = { ...viewModel({ priority_id: 'high' }), priorities: noValuePriorities };
      render(<TaskDetailsSection taskFormViewModel={model} canCreateTask />);
      expect(formProps.current?.summaryState.priority).toBe(true);
    });

    it('keeps the chip hidden for the default Medium priority', () => {
      render(<TaskDetailsSection taskFormViewModel={viewModel({ priority_id: 'medium' })} canCreateTask />);
      expect(formProps.current?.summaryState.priority).toBe(false);
    });
  });

  describe('WORKLENZ_SIMPLIFIED_UI', () => {
    const task = { total_hours: 2, total_minutes: 0, billable: true, schedule_id: 'schedule-1' };

    it('flag off: estimation, billable and recurring chips are flagged and the bar has chips', () => {
      render(<TaskDetailsSection taskFormViewModel={viewModel(task)} canCreateTask />);

      expect(formProps.current?.summaryState).toMatchObject({
        estimation: true,
        billable: true,
        recurring: true,
      });
      expect(document.querySelector('.wl-details-body')).toHaveAttribute('data-has-chips', 'true');
      expect(screen.queryByRole('button', { name: 'Add details' })).not.toBeInTheDocument();
    });

    it('flag on: the three chips are dropped from the summary state', () => {
      simplifiedUi.current = true;
      render(
        <TaskDetailsSection
          taskFormViewModel={viewModel({ ...task, priority_id: 'high' })}
          canCreateTask
        />
      );

      expect(formProps.current?.summaryState).toMatchObject({
        estimation: false,
        billable: false,
        recurring: false,
        priority: true,
      });
      expect(document.querySelector('.wl-details-body')).toHaveAttribute('data-has-chips', 'true');
    });

    it('flag on: when only the hidden controls are set there is no chip container, only the empty state', () => {
      simplifiedUi.current = true;
      render(<TaskDetailsSection taskFormViewModel={viewModel(task)} canCreateTask />);

      expect(document.querySelector('.wl-details-body')).toHaveAttribute('data-has-chips', 'false');
      expect(screen.queryByRole('button', { name: /more details/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add details' })).toBeInTheDocument();
    });

    it('flag on: a read-only drawer shows "No details set" instead of an empty bar', () => {
      simplifiedUi.current = true;
      render(<TaskDetailsSection taskFormViewModel={viewModel(task)} canCreateTask={false} />);

      expect(screen.getByText('No details set')).toBeInTheDocument();
    });
  });
});
