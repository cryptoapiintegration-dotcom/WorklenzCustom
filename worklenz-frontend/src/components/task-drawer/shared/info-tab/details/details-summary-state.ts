import dayjs from 'dayjs';
import type { ITaskViewModel } from '@/types/tasks/task.types';
import type { ITaskPriority } from '@/types/tasks/taskPriority.types';

/**
 * Priority value (`task_priorities.value`) that counts as "default" and therefore never gets a
 * chip in the collapsed Details bar. Medium = 1. Flip this constant if product wants Medium shown.
 */
export const DEFAULT_PRIORITY_VALUE = 1;

/** Fields that can appear as a chip in the collapsed Details bar. */
export type DetailsChipField =
  | 'status'
  | 'priority'
  | 'assignees'
  | 'labels'
  | 'phase'
  | 'epic'
  | 'release'
  | 'storyPoints'
  | 'blocked'
  | 'dueDate'
  | 'dueTime'
  | 'estimation'
  | 'billable'
  | 'recurring';

export type DetailsSummaryState = Record<DetailsChipField, boolean>;

/** Fixed visual order of the chips (requested order; software-only fields come first/after). */
export const DETAILS_CHIP_ORDER: DetailsChipField[] = [
  'status',
  'priority',
  'assignees',
  'labels',
  'phase',
  'epic',
  'release',
  'storyPoints',
  'blocked',
  'dueDate',
  'dueTime',
  'estimation',
  'billable',
  'recurring',
];

export interface DetailsSummaryOptions {
  /** Priority list used to resolve `priority_id` to its numeric value. */
  priorities?: ITaskPriority[] | null;
  /** Software (issue) drawer: Status is always shown, plus Epic / Release / Story points / Blocked. */
  isSoftwareProject?: boolean;
  /** Free plan: the recurring chip is never shown (the expanded view keeps the upsell). */
  isFreePlan?: boolean;
  /** Restricted billable plan: the billable chip renders nothing, so it must not count as a chip. */
  isBillableRestricted?: boolean;
  /** WORKLENZ_SIMPLIFIED_UI: Estimation, Billable and Recurring never get a chip. */
  isSimplifiedUi?: boolean;
}

/**
 * Returns the task-info priorities with a numeric `value` on every entry, filling missing values from
 * `fallback` (the globally loaded priority list). Returns `primary` untouched when nothing is missing.
 */
export const mergePriorityValues = (
  primary?: ITaskPriority[] | null,
  fallback?: ITaskPriority[] | null
): ITaskPriority[] | undefined => {
  const hasValue = (priority: ITaskPriority) =>
    priority.value !== undefined && priority.value !== null && String(priority.value) !== '';
  if (!primary?.length) return fallback?.length ? fallback : (primary ?? undefined);
  if (primary.every(hasValue) || !fallback?.length) return primary;
  return primary.map(priority =>
    hasValue(priority)
      ? priority
      : { ...priority, value: fallback.find(item => item.id === priority.id)?.value as string }
  );
};

type PriorityAwareTask = ITaskViewModel & { priority_value?: number | string | null };

const resolvePriorityValue = (
  task: PriorityAwareTask,
  priorities?: ITaskPriority[] | null
): number | null => {
  const fromList = priorities?.find(priority => priority.id === task.priority_id)?.value;
  const raw = fromList ?? task.priority_value;
  if (raw === undefined || raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isNaN(value) ? null : value;
};

const isValidDate = (value?: string | null): boolean =>
  !!value && dayjs(value, 'YYYY-MM-DD').isValid();

const EMPTY_STATE: DetailsSummaryState = {
  status: false,
  priority: false,
  assignees: false,
  labels: false,
  phase: false,
  epic: false,
  release: false,
  storyPoints: false,
  blocked: false,
  dueDate: false,
  dueTime: false,
  estimation: false,
  billable: false,
  recurring: false,
};

/**
 * Pure "which fields are non-default" helper for the collapsed Details bar (TAS-19 §2.4).
 * A field is `true` only when its chip should be shown.
 */
export const getDetailsSummaryState = (
  task: ITaskViewModel | null | undefined,
  options: DetailsSummaryOptions = {}
): DetailsSummaryState => {
  if (!task) return { ...EMPTY_STATE };
  const {
    priorities,
    isSoftwareProject = false,
    isFreePlan = false,
    isBillableRestricted = false,
    isSimplifiedUi = false,
  } = options;
  const priorityValue = resolvePriorityValue(task as PriorityAwareTask, priorities);

  return {
    status: isSoftwareProject,
    priority: priorityValue !== null && priorityValue !== DEFAULT_PRIORITY_VALUE,
    assignees: (task.assignee_names?.length ?? 0) > 0,
    labels: (task.labels?.length ?? 0) > 0,
    phase: !!task.phase_id,
    epic: isSoftwareProject && !!task.epic_id,
    release: isSoftwareProject && !!task.release_id,
    storyPoints: isSoftwareProject && (task.story_points ?? 0) > 0,
    blocked: isSoftwareProject && !!task.is_blocked,
    dueDate: isValidDate(task.end_date),
    dueTime: !!task.due_time,
    estimation: !isSimplifiedUi && ((task.total_hours ?? 0) > 0 || (task.total_minutes ?? 0) > 0),
    billable: !isSimplifiedUi && !isBillableRestricted && task.billable === true,
    recurring: !isSimplifiedUi && !isFreePlan && (!!task.schedule_id || task.recurring === true),
  };
};

/** True when at least one chip would be shown. */
export const hasDetailsSummary = (state: DetailsSummaryState): boolean =>
  DETAILS_CHIP_ORDER.some(field => state[field]);
