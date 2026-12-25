import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PlusOutlined, RightOutlined } from '@ant-design/icons';
import { Typography } from '@/shared/antd-imports';
import { useAuthService } from '@/hooks/useAuth';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useIsSimplifiedUi } from '@/hooks/useSimplifiedUi';
import { isFreeUser, shouldRestrictBillableFeature } from '@/utils/subscription-utils';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import type { ITaskFormViewModel, ITaskViewModel } from '@/types/tasks/task.types';
import { mergePriorityValues } from './details/details-summary-state';
import TaskDetailsForm from './task-details-form';
import {
  DetailsChipField,
  getDetailsSummaryState,
  hasDetailsSummary,
} from './details/details-summary-state';
import { useChipBarFit } from './details/use-chip-bar-fit';

interface TaskDetailsSectionProps {
  taskFormViewModel?: ITaskFormViewModel | null;
  canCreateTask?: boolean;
  isGuest?: boolean;
  /** Heading style used by the software issue drawer. */
  headingClassName?: string;
}

/** Selector of the control to focus after an overflow / icon-only chip expands Details. */
const FOCUS_SELECTORS: Partial<Record<DetailsChipField, string>> = {
  estimation: 'input',
};

/**
 * Details block of the task drawer (TAS-19). It is collapsed by default on every task open and
 * shows a one-line bar of non-default fields; the expanded state is per task and not persisted.
 * The bar is the same mounted `TaskDetailsForm`, restyled by `mode`, so there is a single set of
 * pickers, handlers and socket listeners in both states.
 */
const TaskDetailsSection = ({
  taskFormViewModel = null,
  canCreateTask = true,
  isGuest = false,
  headingClassName,
}: TaskDetailsSectionProps) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const panelId = useId();
  const currentSession = useAuthService().getCurrentSession();
  const project = useAppSelector(state => state.projectReducer?.project);
  const isSoftwareProject = isSoftwareProjectType(project?.project_type);
  const isFreePlan = isFreeUser(currentSession);
  const isBillableRestricted = shouldRestrictBillableFeature(currentSession);
  const isSimplifiedUi = useIsSimplifiedUi();

  const globalPriorities = useAppSelector(state => state.priorityReducer?.priorities);

  const task = (taskFormViewModel?.task as ITaskViewModel | undefined) ?? undefined;
  const taskId = task?.id ?? null;
  const isReadOnly = isGuest || !canCreateTask;

  // Expanded state is keyed by task id: it survives re-renders and socket updates of the same
  // task, and resets to collapsed when another task opens or the drawer closes.
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [trackedTaskId, setTrackedTaskId] = useState<string | null>(taskId);
  if (trackedTaskId !== taskId) {
    // Another task opened (or the drawer closed): drop the old expanded state during render.
    setTrackedTaskId(taskId);
    setExpandedTaskId(null);
  }
  const isExpanded = !!taskId && expandedTaskId === taskId;
  const mode = isExpanded ? 'expanded' : 'summary';

  // `GET /tasks/info` priorities are the first-render source, so the Priority chip does not wait for the
  // Details panel (and its selector) to mount. When they lack the numeric `value`, fall back to the
  // globally loaded priority list.
  const priorities = useMemo(
    () => mergePriorityValues(taskFormViewModel?.priorities, globalPriorities),
    [taskFormViewModel?.priorities, globalPriorities]
  );

  const summaryState = useMemo(
    () =>
      getDetailsSummaryState(task, {
        priorities,
        isSoftwareProject,
        isFreePlan,
        isBillableRestricted,
        isSimplifiedUi,
      }),
    [task, priorities, isSoftwareProject, isFreePlan, isBillableRestricted, isSimplifiedUi]
  );
  const hasChips = hasDetailsSummary(summaryState);

  const bodyRef = useRef<HTMLDivElement>(null);
  const signature = `${taskId}|${Object.values(summaryState).map(Number).join('')}`;
  const { hiddenCount } = useChipBarFit(bodyRef, mode === 'summary' && hasChips, signature);

  const pendingFocusRef = useRef<DetailsChipField | null>(null);
  const requestExpand = useCallback(
    (field?: DetailsChipField) => {
      if (!taskId) return;
      setExpandedTaskId(taskId);
      pendingFocusRef.current = field ?? null;
    },
    [taskId]
  );
  const toggle = useCallback(() => {
    if (!taskId) return;
    setExpandedTaskId(current => (current === taskId ? null : taskId));
  }, [taskId]);

  // After a chip expanded Details, move focus to the field it stands for.
  useEffect(() => {
    const pendingFocus = pendingFocusRef.current;
    if (!pendingFocus || !isExpanded) return;
    pendingFocusRef.current = null;
    const field = bodyRef.current?.querySelector<HTMLElement>(
      `[data-details-field="${pendingFocus}"]`
    );
    const control = field?.querySelector<HTMLElement>(
      FOCUS_SELECTORS[pendingFocus] ?? 'button, input, [tabindex]'
    );
    control?.focus({ preventScroll: true });
  }, [isExpanded]);

  const title = t('taskInfoTab.details.title', { defaultValue: 'Details' });
  const showEmptyState = mode === 'summary' && !hasChips;

  return (
    <section className="wl-details-section" data-mode={mode}>
      <button
        type="button"
        className={`wl-details-toggle${isExpanded ? ' is-expanded' : ''}`}
        aria-expanded={isExpanded}
        aria-controls={panelId}
        onClick={toggle}
      >
        <RightOutlined className="wl-details-toggle__chevron" aria-hidden="true" />
        <Typography.Text strong className={headingClassName}>
          {title}
        </Typography.Text>
      </button>
      <div id={panelId} className="wl-details-body" ref={bodyRef} data-has-chips={hasChips}>
        {showEmptyState &&
          (isReadOnly ? (
            <span className="wl-details-empty">
              {t('taskInfoTab.details.no-details', { defaultValue: 'No details set' })}
            </span>
          ) : (
            <button type="button" className="wl-details-add" onClick={() => requestExpand()}>
              <PlusOutlined aria-hidden="true" />
              <span>{t('taskInfoTab.details.add-details', { defaultValue: 'Add details' })}</span>
            </button>
          ))}
        <TaskDetailsForm
          taskFormViewModel={taskFormViewModel}
          canCreateTask={canCreateTask}
          isGuest={isGuest}
          mode={mode}
          summaryState={summaryState}
          onRequestExpand={requestExpand}
        />
        {mode === 'summary' && hiddenCount > 0 && (
          <button
            type="button"
            className="wl-details-more"
            aria-label={t('taskInfoTab.details.more-details', {
              count: hiddenCount,
              defaultValue: '{{count}} more details',
            })}
            title={t('taskInfoTab.details.more-details', {
              count: hiddenCount,
              defaultValue: '{{count}} more details',
            })}
            onClick={() => requestExpand()}
          >
            +{hiddenCount}
          </button>
        )}
      </div>
    </section>
  );
};

export default TaskDetailsSection;
