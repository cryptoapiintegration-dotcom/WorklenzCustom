import { useEffect, useRef, FocusEvent } from 'react';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import { colors } from '@/styles/colors';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { Flex, Form, FormInstance, InputNumber, Typography } from '@/shared/antd-imports';
import { FieldTimeOutlined } from '@ant-design/icons';
import { useTaskDetailsMode } from '../task-details-mode-context';
import { TFunction } from 'i18next';

interface TaskDrawerEstimationProps {
  t: TFunction;
  task: ITaskViewModel;
  form: FormInstance<any>;
  disabled?: boolean;
}

const TaskDrawerEstimation = ({ t, task, form, disabled = false }: TaskDrawerEstimationProps) => {
  const { socket, connected } = useSocket();
  const { mode, requestExpand } = useTaskDetailsMode();
  const isSummary = mode === 'summary';

  // Tracks whether either input is actively being edited, so an external update (e.g. the
  // Planner Schedule grid's drag-to-resize, or another tab/user) arriving mid-edit doesn't
  // clobber what the user is currently typing here.
  const isEditingRef = useRef(false);
  const estimationGroupRef = useRef<HTMLDivElement>(null);
  const handleEstimationFocus = () => {
    isEditingRef.current = true;
  };
  const handleEstimationBlurTracking = (e: FocusEvent<HTMLInputElement>) => {
    // Tabbing hours -> minutes (or back) blurs one field and focuses the other in the same
    // tick; relatedTarget is the element about to receive focus. Skip clearing the guard in
    // that case so it stays active for the whole transition instead of opening a window
    // where an external update could land and overwrite the field the user is about to edit.
    const next = e.relatedTarget as HTMLElement | null;
    if (next && estimationGroupRef.current?.contains(next)) return;
    isEditingRef.current = false;
  };

  // task-details-form.tsx only re-seeds the whole form when the task ID changes (by
  // design, to avoid resetting other fields on every socket update), so hours/minutes need
  // their own resync whenever this same task's estimate changes elsewhere while its drawer
  // stays open.
  useEffect(() => {
    if (isEditingRef.current) return;
    form.setFieldsValue({ hours: task?.total_hours || 0, minutes: task?.total_minutes || 0 });
  }, [task?.total_hours, task?.total_minutes, form]);

  const handleTimeEstimationBlur = (e: FocusEvent<HTMLInputElement>) => {
    handleEstimationBlurTracking(e);
    if (disabled || !connected || !task.id) return;

    // Get current form values instead of using state
    const currentHours = form.getFieldValue('hours') || 0;
    const currentMinutes = form.getFieldValue('minutes') || 0;

    socket?.emit(
      SocketEvents.TASK_TIME_ESTIMATION_CHANGE.toString(),
      JSON.stringify({
        task_id: task.id,
        total_hours: currentHours,
        total_minutes: currentMinutes,
        parent_task: task.parent_task_id,
      })
    );
  };

  // Icon-only chips (compaction level >= 1) cannot be edited in place, so the collapsed chip
  // exposes a real <button> (shown by CSS only at that level) that expands Details and focuses
  // the hours input. Enter / Space activate it natively.
  const handleSummaryClick = () => {
    requestExpand?.('estimation');
  };

  const estimationLabel = t('taskInfoTab.details.time-estimation', {
    defaultValue: 'Time Estimation',
  });
  const hoursLabel = t('taskInfoTab.details.hours', { defaultValue: 'Hours' });
  const minutesLabel = t('taskInfoTab.details.minutes', { defaultValue: 'Minutes' });
  const hoursShort = t('taskInfoTab.details.hours-short', { defaultValue: 'h' });
  const minutesShort = t('taskInfoTab.details.minutes-short', { defaultValue: 'm' });
  const totalHours = task?.total_hours || 0;
  const totalMinutes = task?.total_minutes || 0;
  const summaryText = [
    totalHours > 0 ? `${totalHours} ${hoursShort}` : '',
    totalMinutes > 0 ? `${totalMinutes} ${minutesShort}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Form.Item className="wl-task-details__estimation" name="timeEstimation" label={estimationLabel}>
      <Flex
        className="wl-estimation-group"
        gap={4}
        ref={estimationGroupRef}
        role="group"
        aria-label={isSummary ? `${estimationLabel}: ${summaryText}` : estimationLabel}
        title={isSummary ? summaryText : undefined}
      >
        <FieldTimeOutlined className="wl-estimation-group__icon" aria-hidden="true" />
        {isSummary && (
          <button
            type="button"
            className="wl-estimation-group__expand"
            aria-label={`${estimationLabel}: ${summaryText}`}
            title={summaryText}
            onClick={handleSummaryClick}
          />
        )}
        <Form.Item
          name={'hours'}
          className={`wl-estimation-unit${totalHours > 0 ? '' : ' is-zero'}`}
          label={
            <Typography.Text className="wl-prop-sublabel">{hoursShort}</Typography.Text>
          }
          style={{ marginBottom: 0 }}
          labelCol={{ flex: 'none', style: { paddingInlineStart: 2 } }}
          wrapperCol={{ flex: 'none' }}
          layout="horizontal"
          rules={[
            {
              validator: (_, value) => {
                if (value === undefined || value === null || value >= 0) return Promise.resolve();
                return Promise.reject(
                  new Error(
                    t('taskInfoTab.details.hoursMinError', {
                      defaultValue: 'Hours must be 0 or greater',
                    })
                  )
                );
              },
            },
          ]}
        >
          <InputNumber
            variant="borderless"
            min={0}
            precision={0}
            className="wl-prop wl-prop-picker wl-prop-picker--end-aligned wl-prop-picker--number"
            aria-label={hoursLabel}
            placeholder={hoursLabel}
            onFocus={handleEstimationFocus}
            onBlur={handleTimeEstimationBlur}
            disabled={disabled}
          />
        </Form.Item>
        <Form.Item
          name={'minutes'}
          className={`wl-estimation-unit${totalMinutes > 0 ? '' : ' is-zero'}`}
          label={
            <Typography.Text className="wl-prop-sublabel">{minutesShort}</Typography.Text>
          }
          style={{ marginBottom: 0 }}
          labelCol={{ flex: 'none', style: { paddingInlineStart: 2 } }}
          wrapperCol={{ flex: 'none' }}
          layout="horizontal"
          rules={[
            {
              validator: (_, value) => {
                if (value === undefined || value === null || (value >= 0 && value <= 59))
                  return Promise.resolve();
                return Promise.reject(
                  new Error(
                    t('taskInfoTab.details.minutesRangeError', {
                      defaultValue: 'Minutes must be between 0 and 59',
                    })
                  )
                );
              },
            },
          ]}
        >
          <InputNumber
            variant="borderless"
            min={0}
            max={59}
            precision={0}
            className="wl-prop wl-prop-picker wl-prop-picker--end-aligned wl-prop-picker--number"
            aria-label={minutesLabel}
            placeholder={minutesLabel}
            onFocus={handleEstimationFocus}
            onBlur={handleTimeEstimationBlur}
            disabled={disabled}
          />
        </Form.Item>
      </Flex>
    </Form.Item>
  );
};

export default TaskDrawerEstimation;
