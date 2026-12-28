import { describe, expect, it } from 'vitest';
import type { ITaskViewModel } from '@/types/tasks/task.types';
import type { ITaskPriority } from '@/types/tasks/taskPriority.types';
import {
  DEFAULT_PRIORITY_VALUE,
  DETAILS_CHIP_ORDER,
  getDetailsSummaryState,
  hasDetailsSummary,
  mergePriorityValues,
} from './details-summary-state';

const priorities: ITaskPriority[] = [
  { id: 'low', name: 'Low', value: '0' },
  { id: 'medium', name: 'Medium', value: '1' },
  { id: 'high', name: 'High', value: '2' },
];

const baseTask = (overrides: Partial<ITaskViewModel> = {}): ITaskViewModel =>
  ({
    id: 'task-1',
    name: 'Task',
    priority_id: 'medium',
    assignee_names: [],
    labels: [],
    total_hours: 0,
    total_minutes: 0,
    billable: false,
    ...overrides,
  }) as unknown as ITaskViewModel;

describe('getDetailsSummaryState', () => {
  it('shows no chips for a task with only default values', () => {
    const state = getDetailsSummaryState(baseTask(), { priorities });
    expect(hasDetailsSummary(state)).toBe(false);
    expect(Object.values(state).every(value => value === false)).toBe(true);
  });

  it('returns an all-false state when there is no task', () => {
    expect(hasDetailsSummary(getDetailsSummaryState(null))).toBe(false);
    expect(hasDetailsSummary(getDetailsSummaryState(undefined))).toBe(false);
  });

  it('keeps Medium (the default priority) chip-less and shows Low and High', () => {
    expect(DEFAULT_PRIORITY_VALUE).toBe(1);
    expect(getDetailsSummaryState(baseTask({ priority_id: 'medium' }), { priorities }).priority).toBe(false);
    expect(getDetailsSummaryState(baseTask({ priority_id: 'low' }), { priorities }).priority).toBe(true);
    expect(getDetailsSummaryState(baseTask({ priority_id: 'high' }), { priorities }).priority).toBe(true);
  });

  it('does not show a priority chip while the priority cannot be resolved', () => {
    expect(getDetailsSummaryState(baseTask({ priority_id: 'unknown' }), { priorities }).priority).toBe(false);
    expect(getDetailsSummaryState(baseTask({ priority_id: undefined })).priority).toBe(false);
  });

  it('falls back to the live priority_value pushed by the socket update', () => {
    const task = baseTask({ priority_id: 'unknown' }) as ITaskViewModel & { priority_value?: number };
    task.priority_value = 2;
    expect(getDetailsSummaryState(task).priority).toBe(true);
    task.priority_value = 1;
    expect(getDetailsSummaryState(task).priority).toBe(false);
  });

  it('shows assignees only when at least one is assigned', () => {
    expect(getDetailsSummaryState(baseTask()).assignees).toBe(false);
    expect(
      getDetailsSummaryState(baseTask({ assignee_names: [{ name: 'Ada' }] })).assignees
    ).toBe(true);
  });

  it('shows labels only when at least one label is set', () => {
    expect(getDetailsSummaryState(baseTask()).labels).toBe(false);
    expect(
      getDetailsSummaryState(baseTask({ labels: [{ id: 'l1', name: 'Bug' }] })).labels
    ).toBe(true);
  });

  it('shows the phase only when a phase is selected', () => {
    expect(getDetailsSummaryState(baseTask({ phase_id: '' })).phase).toBe(false);
    expect(getDetailsSummaryState(baseTask({ phase_id: 'phase-1' })).phase).toBe(true);
  });

  it('shows the due date only for a valid end date', () => {
    expect(getDetailsSummaryState(baseTask({ end_date: '' })).dueDate).toBe(false);
    expect(getDetailsSummaryState(baseTask({ end_date: 'not-a-date' })).dueDate).toBe(false);
    expect(getDetailsSummaryState(baseTask({ end_date: '2026-12-24' })).dueDate).toBe(true);
  });

  it('shows the due time independently of the due date', () => {
    const state = getDetailsSummaryState(baseTask({ due_time: '09:30', end_date: '' }));
    expect(state.dueTime).toBe(true);
    expect(state.dueDate).toBe(false);
    expect(getDetailsSummaryState(baseTask({ due_time: '' })).dueTime).toBe(false);
  });

  it('treats 0h 0m as no estimate and any positive part as an estimate', () => {
    expect(getDetailsSummaryState(baseTask({ total_hours: 0, total_minutes: 0 })).estimation).toBe(false);
    expect(getDetailsSummaryState(baseTask({ total_hours: 2, total_minutes: 0 })).estimation).toBe(true);
    expect(getDetailsSummaryState(baseTask({ total_hours: 0, total_minutes: 30 })).estimation).toBe(true);
  });

  it('never reports billable on a restricted plan (the chip renders nothing there)', () => {
    expect(
      getDetailsSummaryState(baseTask({ billable: true }), { isBillableRestricted: true }).billable
    ).toBe(false);
  });

  it('shows billable only when it is exactly true', () => {
    expect(getDetailsSummaryState(baseTask({ billable: false })).billable).toBe(false);
    expect(getDetailsSummaryState(baseTask({ billable: true })).billable).toBe(true);
  });

  it('shows recurring for a schedule or the recurring flag, but never on the free plan', () => {
    expect(getDetailsSummaryState(baseTask()).recurring).toBe(false);
    expect(getDetailsSummaryState(baseTask({ schedule_id: 'schedule-1' })).recurring).toBe(true);
    expect(getDetailsSummaryState(baseTask({ recurring: true })).recurring).toBe(true);
    expect(
      getDetailsSummaryState(baseTask({ schedule_id: 'schedule-1' }), { isFreePlan: true }).recurring
    ).toBe(false);
  });

  it('never reports estimation, billable or recurring chips under WORKLENZ_SIMPLIFIED_UI', () => {
    const task = baseTask({ total_hours: 2, total_minutes: 30, billable: true, schedule_id: 'schedule-1' });
    expect(getDetailsSummaryState(task)).toMatchObject({
      estimation: true,
      billable: true,
      recurring: true,
    });
    const simplified = getDetailsSummaryState(task, { isSimplifiedUi: true });
    expect(simplified).toMatchObject({ estimation: false, billable: false, recurring: false });
    expect(hasDetailsSummary(simplified)).toBe(false);
  });

  it('keeps every other chip under WORKLENZ_SIMPLIFIED_UI', () => {
    const task = baseTask({
      priority_id: 'high',
      labels: [{ id: 'l1', name: 'Bug' }],
      phase_id: 'phase-1',
      end_date: '2026-12-24',
      total_hours: 1,
      billable: true,
    });
    const options = { priorities: priorities };
    const off = getDetailsSummaryState(task, options);
    const on = getDetailsSummaryState(task, { ...options, isSimplifiedUi: true });
    expect({ ...on, estimation: off.estimation, billable: off.billable, recurring: off.recurring }).toEqual(off);
    expect(on).toMatchObject({ priority: true, labels: true, phase: true, dueDate: true });
  });

  it('never creates chips for Notify or Task Key (they are not in the state at all)', () => {
    const keys = Object.keys(getDetailsSummaryState(baseTask()));
    expect(keys).not.toContain('notify');
    expect(keys).not.toContain('taskKey');
  });

  describe('software drawer', () => {
    const software = { isSoftwareProject: true };

    it('always shows Status and adds Epic / Release / Story points / Blocked only when set', () => {
      const empty = getDetailsSummaryState(baseTask(), software);
      expect(empty.status).toBe(true);
      expect(empty.epic || empty.release || empty.storyPoints || empty.blocked).toBe(false);

      const full = getDetailsSummaryState(
        baseTask({ epic_id: 'e1', release_id: 'r1', story_points: 3, is_blocked: true }),
        software
      );
      expect(full).toMatchObject({ epic: true, release: true, storyPoints: true, blocked: true });
    });

    it('hides Story points when it is 0 or null', () => {
      expect(getDetailsSummaryState(baseTask({ story_points: 0 }), software).storyPoints).toBe(false);
      expect(getDetailsSummaryState(baseTask({ story_points: null }), software).storyPoints).toBe(false);
    });

    it('does not show software-only chips in a standard project', () => {
      const state = getDetailsSummaryState(
        baseTask({ epic_id: 'e1', release_id: 'r1', story_points: 3, is_blocked: true })
      );
      expect(state).toMatchObject({
        status: false,
        epic: false,
        release: false,
        storyPoints: false,
        blocked: false,
      });
    });
  });

  it('keeps the requested chip order: priority, assignees, labels, phase, date, time, estimation, billable, recurring', () => {
    const standard = DETAILS_CHIP_ORDER.filter(
      field => !['status', 'epic', 'release', 'storyPoints', 'blocked'].includes(field)
    );
    expect(standard).toEqual([
      'priority',
      'assignees',
      'labels',
      'phase',
      'dueDate',
      'dueTime',
      'estimation',
      'billable',
      'recurring',
    ]);
  });
});

describe('mergePriorityValues', () => {
  const fallback: ITaskPriority[] = [
    { id: 'low', name: 'Low', value: '0' },
    { id: 'high', name: 'High', value: '2' },
  ];

  it('returns the primary list untouched when every entry has a value', () => {
    expect(mergePriorityValues(priorities, fallback)).toBe(priorities);
  });

  it('fills missing values from the fallback list by id', () => {
    const primary = [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low', value: '0' }] as ITaskPriority[];
    const merged = mergePriorityValues(primary, fallback);
    expect(merged?.map(priority => priority.value)).toEqual(['2', '0']);
  });

  it('uses the fallback when primary is empty and keeps primary when there is no fallback', () => {
    expect(mergePriorityValues([], fallback)).toBe(fallback);
    expect(mergePriorityValues(undefined, fallback)).toBe(fallback);
    const primary = [{ id: 'high', name: 'High' }] as ITaskPriority[];
    expect(mergePriorityValues(primary, [])).toBe(primary);
    expect(mergePriorityValues(undefined, undefined)).toBeUndefined();
  });

  it('makes a High priority chip resolvable end to end', () => {
    const primary = [{ id: 'high', name: 'High' }] as ITaskPriority[];
    const state = getDetailsSummaryState(baseTask({ priority_id: 'high' }), {
      priorities: mergePriorityValues(primary, fallback),
    });
    expect(state.priority).toBe(true);
  });
});
