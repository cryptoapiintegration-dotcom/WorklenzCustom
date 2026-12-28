import React, { useEffect, useMemo, useRef } from 'react';
import {
  ConfigProvider,
  Form,
  InfoCircleOutlined,
  UserOutlined,
} from '@/shared/antd-imports';
import { useTranslation } from 'react-i18next';
import { ITaskFormViewModel, ITaskViewModel } from '@/types/tasks/task.types';

import NotifyMemberSelector from './notify-member-selector';
import TaskDrawerPhaseSelector from './details/task-drawer-phase-selector/task-drawer-phase-selector';
import TaskDrawerKey from './details/task-drawer-key/task-drawer-key';
import TaskDrawerLabels from './details/task-drawer-labels/task-drawer-labels';
import TaskDrawerAssigneeSelector from './details/task-drawer-assignee-selector/task-drawer-assignee-selector';
import Avatars from '@/components/avatars/avatars';
import TaskDrawerDueDate from './details/task-drawer-due-date/task-drawer-due-date';
import TaskDrawerEstimation from './details/task-drawer-estimation/task-drawer-estimation';
import TaskDrawerStoryPoints from './details/task-drawer-story-points/task-drawer-story-points';
import TaskDrawerPrioritySelector from './details/task-drawer-priority-selector/task-drawer-priority-selector';
import TaskDrawerBillable from './details/task-drawer-billable/task-drawer-billable';
import TaskDrawerProgress from './details/task-drawer-progress/task-drawer-progress';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useIsSimplifiedUi } from '@/hooks/useSimplifiedUi';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import logger from '@/utils/errorLogger';
import TaskDrawerRecurringConfig from './details/task-drawer-recurring-config/task-drawer-recurring-config';
import { InlineMember } from '@/types/teamMembers/inlineMember.types';
import TaskDrawerEpicSelector from './details/task-drawer-epic-selector/task-drawer-epic-selector';
import TaskDrawerReleaseSelector from './details/task-drawer-release-selector/task-drawer-release-selector';
import TaskDrawerBlocked from './details/task-drawer-blocked/task-drawer-blocked';
import TaskDrawerStatusDropdown from '@/components/task-drawer/task-drawer-status-dropdown/task-drawer-status-dropdown';
import { useTaskDrawerStatuses } from '@/hooks/useTaskDrawerStatuses';
import { useAuthService } from '@/hooks/useAuth';
import { getPropertyControlTheme } from '@/config/theme.config';
import { DetailsField } from './details/details-field';
import {
  TaskDetailsMode,
  TaskDetailsModeContext,
  TaskDetailsModeValue,
} from './details/task-details-mode-context';
import type { DetailsChipField, DetailsSummaryState } from './details/details-summary-state';

const FORM_INITIAL_VALUES = {
  priority: 'medium',
  hours: 0,
  minutes: 0,
  billable: false,
  progress_value: null,
  weight: null,
  dueTime: null,
};

/**
 * Field order per mode. The collapsed bar renders its fields in chip order so keyboard Tab order
 * matches what is on screen; the expanded form keeps its original order. Each field is rendered
 * with a stable key, so switching mode moves the existing DOM nodes instead of remounting them
 * (pickers, socket listeners and form state survive).
 */
const STANDARD_EXPANDED_ORDER = [
  'taskKey',
  'phase',
  'assignees',
  'due',
  'estimation',
  'progress',
  'priority',
  'labels',
  'billable',
  'recurring',
  'notify',
];
const STANDARD_SUMMARY_ORDER = [
  'priority',
  'assignees',
  'labels',
  'phase',
  'due',
  'estimation',
  'billable',
  'recurring',
  'taskKey',
  'progress',
  'notify',
];
const SOFTWARE_EXPANDED_ORDER = [
  'status',
  'assignees',
  'phase',
  'epic',
  'release',
  'priority',
  'labels',
  'storyPoints',
  'blocked',
];
const SOFTWARE_SUMMARY_ORDER = [
  'status',
  'priority',
  'assignees',
  'labels',
  'phase',
  'epic',
  'release',
  'storyPoints',
  'blocked',
];

/** Fields hidden in both the collapsed chip bar and the expanded form under WORKLENZ_SIMPLIFIED_UI. */
export const SIMPLIFIED_UI_HIDDEN_FIELDS: readonly string[] = ['estimation', 'billable', 'recurring'];

const orderFields = (
  order: string[],
  fields: Record<string, React.ReactNode>,
  hidden: readonly string[] = []
) =>
  order
    .filter(name => !hidden.includes(name))
    .map(name => <React.Fragment key={name}>{fields[name]}</React.Fragment>);

interface TaskDetailsFormProps {
  taskFormViewModel?: ITaskFormViewModel | null;
  canCreateTask?: boolean;
  isGuest?: boolean;
  /** `summary` renders the same mounted fields as a one-line chip bar; `expanded` is the full form. */
  mode?: TaskDetailsMode;
  /** Which fields are non-default (drives the chip bar). Required for `summary` to show chips. */
  summaryState?: DetailsSummaryState | null;
  /** Expand Details and focus a field (icon-only chips that cannot be edited in place). */
  onRequestExpand?: (field?: DetailsChipField) => void;
}

// Custom wrapper that enforces stricter rules for displaying progress input
interface ConditionalProgressInputProps {
  task: ITaskViewModel;
  form: any; // Using any for the form as the exact type may be complex
}

const ConditionalProgressInput = ({ task, form }: ConditionalProgressInputProps) => {
  const { project } = useAppSelector(state => state.projectReducer);
  const hasSubTasks = task?.sub_tasks_count > 0;
  const isSubTask = !!task?.parent_task_id;

  // STRICT RULE: Never show progress input for parent tasks with subtasks
  // This is the most important check and must be done first
  if (hasSubTasks) {
    logger.debug(`Task ${task.id} has ${task.sub_tasks_count} subtasks. Hiding progress input.`);
    return null;
  }

  // Only for tasks without subtasks, determine which input to show based on project mode
  if (project?.use_time_progress) {
    // In time-based mode, show progress input ONLY for tasks without subtasks
    return (
      <TaskDrawerProgress task={{ ...task, sub_tasks_count: hasSubTasks ? 1 : 0 }} form={form} />
    );
  } else if (project?.use_manual_progress) {
    // In manual mode, show progress input ONLY for tasks without subtasks
    return (
      <TaskDrawerProgress task={{ ...task, sub_tasks_count: hasSubTasks ? 1 : 0 }} form={form} />
    );
  } else if (project?.use_weighted_progress && isSubTask) {
    // In weighted mode, show weight input for subtasks
    return (
      <TaskDrawerProgress task={{ ...task, sub_tasks_count: hasSubTasks ? 1 : 0 }} form={form} />
    );
  }

  return null;
};

const TaskDetailsForm = ({
  taskFormViewModel = null,
  canCreateTask = true,
  isGuest = false,
  mode = 'expanded',
  summaryState = null,
  onRequestExpand,
}: TaskDetailsFormProps) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const [form] = Form.useForm();
  const { project } = useAppSelector(state => state.projectReducer);
  const isSoftwareProject = isSoftwareProjectType(project?.project_type);
  const isSimplifiedUi = useIsSimplifiedUi();
  const statuses = useTaskDrawerStatuses();
  const currentSession = useAuthService().getCurrentSession();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  // Use ref to track the current task ID to prevent unnecessary form resets
  const previousTaskIdRef = useRef<string | null>(null);

  // Guests cannot edit tasks - disable all fields
  const isReadOnly = isGuest || !canCreateTask;
  const isSummary = mode === 'summary';
  const modeValue = useMemo<TaskDetailsModeValue>(
    () => ({ mode, summary: summaryState, requestExpand: onRequestExpand }),
    [mode, summaryState, onRequestExpand]
  );
  const hiddenFields = isSimplifiedUi ? SIMPLIFIED_UI_HIDDEN_FIELDS : [];
  const formClassName = `wl-task-details${isSummary ? ' wl-task-details--summary' : ''}`;
  const summaryFormProps = isSummary
    ? {
        role: 'group',
        'aria-label': t('taskInfoTab.details.summary-label', { defaultValue: 'Details summary' }),
      }
    : {};

  const assigneeMembers =
    taskFormViewModel?.task?.assignee_names ||
    (taskFormViewModel?.task?.names as unknown as InlineMember[]) ||
    [];
  const hasAssignees = assigneeMembers.length > 0;

  const assigneeLabel = isSoftwareProject
    ? t('taskInfoTab.details.assignee', { defaultValue: 'Assignee' })
    : t('taskInfoTab.details.assignees', { defaultValue: 'Assignees' });

  const assigneeNames = assigneeMembers
    .map(member => (member.end && member.names ? member.names.join(', ') : member.name))
    .filter(Boolean)
    .join(', ');

  // Collapsed bar: 1 assignee = avatar + name, 2+ = up to 3 overlapping avatars + `+N`;
  // at the deepest compaction level CSS keeps only the first avatar.
  const summaryAssigneeContent = (
    <>
      <span className="wl-chip__avatars">
        <Avatars
          members={assigneeMembers}
          maxCount={assigneeMembers.length === 1 ? 1 : 3}
          size={16}
          allowClickThrough
        />
      </span>
      {assigneeMembers.length === 1 && (
        <span className="wl-chip__text wl-chip__text--name">{assigneeMembers[0].name}</span>
      )}
    </>
  );

  // Whole control is one ghost property: avatars (or placeholder) + the same members dropdown.
  const assigneeSummary = hasAssignees ? (
    isSummary ? (
      summaryAssigneeContent
    ) : (
      <Avatars members={assigneeMembers} maxCount={3} size={14} allowClickThrough />
    )
  ) : (
    <>
      <span className="wl-prop-placeholder-avatar" aria-hidden="true">
        <UserOutlined />
      </span>
      <span className="wl-prop-value__text wl-prop-value__text--muted">
        {t('taskInfoTab.details.unassigned', { defaultValue: 'Unassigned' })}
      </span>
    </>
  );

  const assigneeField = (
    <DetailsField name="assignees">
    <Form.Item name="assignees" label={assigneeLabel}>
      {isGuest ? (
        <span
          className={`wl-prop is-static${isSummary ? ' wl-chip' : ''}`}
          {...(isSummary ? { role: 'group', 'aria-label': `${assigneeLabel}: ${assigneeNames}` } : {})}
        >
          {assigneeSummary}
        </span>
      ) : (
        <TaskDrawerAssigneeSelector
          task={(taskFormViewModel?.task as ITaskViewModel) || null}
          ariaLabel={isSummary ? `${assigneeLabel}: ${assigneeNames}` : assigneeLabel}
          triggerClassName={isSummary ? 'wl-chip' : undefined}
          triggerTitle={isSummary ? assigneeNames : undefined}
        >
          {assigneeSummary}
        </TaskDrawerAssigneeSelector>
      )}
    </Form.Item>
    </DetailsField>
  );

  useEffect(() => {
    if (!taskFormViewModel) {
      form.resetFields();
      previousTaskIdRef.current = null;
      return;
    }

    const { task } = taskFormViewModel;
    const currentTaskId = task?.id;

    // Only reset form fields when the task ID changes (different task loaded)
    // This prevents form resets when individual fields are updated via socket
    if (currentTaskId && currentTaskId !== previousTaskIdRef.current) {
      form.setFieldsValue({
        taskId: task?.id,
        phase: task?.phase_id,
        assignees: task?.assignees,
        dueDate: task?.end_date ?? null,
        dueTime: task?.due_time || null,
        hours: task?.total_hours || 0,
        minutes: task?.total_minutes || 0,
        priority: task?.priority_id || 'medium',
        labels: task?.labels || [],
        billable: task?.billable || false,
        notify: [],
        progress_value: task?.progress_value || null,
        weight: task?.weight || null,
      });

      // Update the ref to track the current task
      previousTaskIdRef.current = currentTaskId;
    }
  }, [taskFormViewModel?.task?.id, form]);

  const priorityMenuItems = taskFormViewModel?.priorities?.map(priority => ({
    key: priority.id,
    value: priority.id,
    label: priority.name,
  }));

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      console.log('task details form values', values);
    } catch (error) {
      console.error('Form validation failed:', error);
    }
  };

  const task = taskFormViewModel?.task as ITaskViewModel | undefined;

  const phaseField = task && (
    <DetailsField name="phase">
      <TaskDrawerPhaseSelector phases={taskFormViewModel?.phases || []} task={task} />
    </DetailsField>
  );

  const priorityField = (
    <DetailsField name="priority">
      <Form.Item name="priority" label={t('taskInfoTab.details.priority', { defaultValue: 'Priority' })}>
        {task && <TaskDrawerPrioritySelector task={task} />}
      </Form.Item>
    </DetailsField>
  );

  const softwareFields: Record<string, React.ReactNode> = {
    status: (
      <DetailsField name="status">
        <Form.Item label={t('taskInfoTab.details.status', { defaultValue: 'Status' })}>
          {task && (
            <TaskDrawerStatusDropdown
              statuses={statuses}
              task={task}
              teamId={currentSession?.team_id ?? ''}
              disabled={isGuest}
            />
          )}
        </Form.Item>
      </DetailsField>
    ),
    assignees: assigneeField,
    phase: phaseField,
    epic: (
      <DetailsField name="epic">
        {task && <TaskDrawerEpicSelector task={task} disabled={isReadOnly} />}
      </DetailsField>
    ),
    release: (
      <DetailsField name="release">
        {task && <TaskDrawerReleaseSelector task={task} disabled={isReadOnly} />}
      </DetailsField>
    ),
    priority: priorityField,
    labels: (
      <DetailsField name="labels">
        {task && <TaskDrawerLabels task={task} t={t} isGuest={isReadOnly} />}
      </DetailsField>
    ),
    storyPoints: (
      <DetailsField name="storyPoints">
        {task && <TaskDrawerStoryPoints task={task} disabled={isReadOnly} />}
      </DetailsField>
    ),
    blocked: (
      <DetailsField name="blocked">
        {task && <TaskDrawerBlocked task={task} disabled={isReadOnly} />}
      </DetailsField>
    ),
  };

  if (isSoftwareProject) {
    return (
      <ConfigProvider theme={getPropertyControlTheme(themeMode)}>
        <TaskDetailsModeContext.Provider value={modeValue}>
        <Form
          form={form}
          layout="horizontal"
          labelAlign="left"
          className={formClassName}
          {...summaryFormProps}
          labelCol={{ flex: 'var(--wl-prop-label-width)' }}
          wrapperCol={{ flex: 1 }}
          colon={false}
          initialValues={FORM_INITIAL_VALUES}
          onFinish={handleSubmit}
          disabled={isReadOnly}
        >
          {orderFields(
            isSummary ? SOFTWARE_SUMMARY_ORDER : SOFTWARE_EXPANDED_ORDER,
            softwareFields
          )}
        </Form>
        </TaskDetailsModeContext.Provider>
      </ConfigProvider>
    );
  }

  const standardFields: Record<string, React.ReactNode> = {
    taskKey: (
      <DetailsField id="taskKey">
        <TaskDrawerKey
          taskKey={taskFormViewModel?.task?.task_key || 'NEW-TASK'}
          label={t('taskInfoTab.details.task-key', { defaultValue: 'Task Key' })}
        />
      </DetailsField>
    ),
    phase: phaseField,
    assignees: assigneeField,
    due: task ? <TaskDrawerDueDate task={task} t={t} form={form} disabled={isReadOnly} /> : null,
    estimation: (
      <DetailsField name="estimation">
        {task && <TaskDrawerEstimation t={t} task={task} form={form} disabled={isReadOnly} />}
      </DetailsField>
    ),
    progress: (
      <DetailsField id="progress">
        {task && <ConditionalProgressInput task={task} form={form} />}
      </DetailsField>
    ),
    priority: priorityField,
    labels: (
      <DetailsField name="labels">
        {task && <TaskDrawerLabels task={task} t={t} isGuest={isReadOnly} />}
      </DetailsField>
    ),
    billable: (
      <DetailsField name="billable">
        <Form.Item
          name="billable"
          label={t('taskInfoTab.details.billable', { defaultValue: 'Billable' })}
        >
          {task && <TaskDrawerBillable task={task} disabled={isReadOnly} />}
        </Form.Item>
      </DetailsField>
    ),
    recurring: (
      <DetailsField name="recurring">
        <Form.Item
          name="recurring"
          label={t('taskInfoTab.details.recurring', { defaultValue: 'Recurring' })}
        >
          {task && <TaskDrawerRecurringConfig task={task} disabled={isReadOnly} />}
        </Form.Item>
      </DetailsField>
    ),
    notify: (
      <DetailsField id="notify">
        <Form.Item
          name="notify"
          label={t('taskInfoTab.details.notify', { defaultValue: 'Notify' })}
          tooltip={{
            title: t('taskInfoTab.details.notify-tooltip', {
              defaultValue:
                'Selected members will receive an in-app and email notification when this task is marked as Done.',
            }),
            icon: (
              <InfoCircleOutlined
                tabIndex={0}
                role="button"
                aria-label={t('taskInfoTab.details.notify', { defaultValue: 'Notify' })}
              />
            ),
          }}
        >
          {task && <NotifyMemberSelector task={task} t={t} disabled={isReadOnly} />}
        </Form.Item>
      </DetailsField>
    ),
  };

  return (
    <ConfigProvider theme={getPropertyControlTheme(themeMode)}>
      <TaskDetailsModeContext.Provider value={modeValue}>
        <Form
          form={form}
          layout="horizontal"
          className={formClassName}
          {...summaryFormProps}
          labelAlign="left"
          colon={false}
          labelCol={{ flex: 'var(--wl-prop-label-width)' }}
          wrapperCol={{ flex: 1 }}
          initialValues={FORM_INITIAL_VALUES}
          onFinish={handleSubmit}
          disabled={isReadOnly}
        >
          {orderFields(
            isSummary ? STANDARD_SUMMARY_ORDER : STANDARD_EXPANDED_ORDER,
            standardFields,
            hiddenFields
          )}
        </Form>
      </TaskDetailsModeContext.Provider>
    </ConfigProvider>
  );
};

export default TaskDetailsForm;
