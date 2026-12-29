import { useCallback, useEffect, useRef, FocusEvent } from 'react';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import { colors } from '@/styles/colors';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { Flex, Form, FormInstance, InputNumber, Typography } from '@/shared/antd-imports';
import { FieldTimeOutlined } from '@ant-design/icons';
import { useTaskDetailsMode } from '../task-details-mode-context';
import { TFunction } from 'i18next';

const toEstimate = (hours: unknown, minutes: unknown) => ({
  hours: Number(hours) || 0,
  minutes: Number(minutes) || 0,
});

const isSameEstimate = (a: ReturnType<typeof toEstimate>, b: ReturnType<typeof toEstimate>) =>
  a.hours === b.hours && a.minutes === b.minutes;

interface TaskDrawerEstimationProps {
  t: TFunction;
  task: ITaskViewModel;
  form: FormInstance<any>;
  disabled?: boolean;
}

const TaskDrawerEstimation = ({ t, task, form, disabled = false }: TaskDrawerEstimationProps) => {
  const { socket, connected } = useSocket();
  const { mode } = useTaskDetailsMode();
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

  const readFormEstimate = useCallback(
    () => toEstimate(form.getFieldValue('hours'), form.getFieldValue('minutes')),
    [form]
  );

  // The estimate last known to be stored: what the task reported, or what was sent since. The
  // task prop alone is not enough, because not every host of the drawer feeds a save back.
  const storedRef = useRef({
    taskId: task?.id,
    ...toEstimate(task?.total_hours, task?.total_minutes),
  });

  // task-details-form.tsx only re-seeds the whole form when the task ID changes (by
  // design, to avoid resetting other fields on every socket update), so hours/minutes need
  // their own resync whenever this same task's estimate changes elsewhere while its drawer
  // stays open.
  useEffect(() => {
    const previous = storedRef.current;
    const next = toEstimate(task?.total_hours, task?.total_minutes);
    storedRef.current = { taskId: task?.id, ...next };
    // Keep what the user has typed. Untouched inputs take the new value even while focused,
    // so that leaving them does not send the old estimate back.
    const isTyped = previous.taskId === task?.id && !isSameEstimate(readFormEstimate(), previous);
    if (isEditingRef.current && isTyped) return;
    form.setFieldsValue(next);
  }, [task?.id, task?.total_hours, task?.total_minutes, form, readFormEstimate]);

  const handleTimeEstimationBlur = (e: FocusEvent<HTMLInputElement>) => {
    handleEstimationBlurTracking(e);
    if (disabled || !connected || !task.id) return;

    // Every blur lands here, including tabbing past the chip: save only a real change.
    const current = readFormEstimate();
    if (isSameEstimate(current, storedRef.current)) return;

    socket?.emit(
      SocketEvents.TASK_TIME_ESTIMATION_CHANGE.toString(),
      JSON.stringify({
        task_id: task.id,
        total_hours: current.hours,
        total_minutes: current.minutes,
        parent_task: task.parent_task_id,
      })
    );
    storedRef.current = { taskId: task.id, ...current };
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
