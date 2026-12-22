import { useState, useCallback, type CSSProperties } from 'react';
import { CalendarOutlined, ClockCircleOutlined } from '@ant-design/icons';
import {
  Flex,
  DatePicker,
  Typography,
  Button,
  Form,
  FormInstance,
  TimePicker,
} from '@/shared/antd-imports';
import { TFunction } from 'i18next';
import dayjs, { Dayjs } from 'dayjs';

import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import { colors } from '@/styles/colors';
import logger from '@/utils/errorLogger';

import { getUserSession } from '@/utils/session-helper';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  setStartDate,
  setTaskEndDate,
  setTaskDueTime,
} from '@/features/task-drawer/task-drawer.slice';
import {
  updateEnhancedKanbanTaskStartDate,
  updateEnhancedKanbanTaskEndDate,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import { updateTask } from '@/features/task-management/task-management.slice';
import { store } from '@/app/store';
import { useTaskDetailsMode } from '../task-details-mode-context';
import { useIntentOpen } from '../use-intent-open';
import { DetailsField } from '../details-field';

/** `MMM D` for the current year, `MMM D, YYYY` otherwise (collapsed summary chip). */
const formatChipDate = (date: Dayjs) =>
  date.year() === dayjs().year() ? date.format('MMM D') : date.format('MMM D, YYYY');

interface TaskDrawerDueDateProps {
  task: ITaskViewModel;
  t: TFunction;
  form: FormInstance;
  disabled?: boolean;
}

const TaskDrawerDueDate = ({ task, t, form, disabled = false }: TaskDrawerDueDateProps) => {
  const { socket } = useSocket();
  const [isShowStartDate, setIsShowStartDate] = useState(false);
  const dispatch = useAppDispatch();
  const { tab } = useTabSearchParam();
  const { mode } = useTaskDetailsMode();
  const isSummary = mode === 'summary';
  const endDateIntent = useIntentOpen(isSummary);
  const dueTimeIntent = useIntentOpen(isSummary);
  // Date handling
  const startDayjs = task?.start_date ? dayjs(task.start_date, 'YYYY-MM-DD') : null;
  const dueDayjs = task?.end_date ? dayjs(task.end_date, 'YYYY-MM-DD') : null;
  const isValidStartDate = startDayjs?.isValid();
  const isValidDueDate = dueDayjs?.isValid();

  // Date validation
  const disabledStartDate = (current: Dayjs) => {
    if (isValidDueDate && current && dueDayjs && current > dueDayjs) {
      return true;
    }
    return false;
  };

  const disabledEndDate = (current: Dayjs) => {
    if (!isShowStartDate || !isValidStartDate) {
      return current && current < dayjs().startOf('day');
    }
    return current && startDayjs && current < startDayjs;
  };

  const handleStartDateChange = (date: Dayjs | null) => {
    if (disabled) return;
    try {
      socket?.emit(
        SocketEvents.TASK_START_DATE_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          start_date: date ? date.format('YYYY-MM-DD') : null,
          parent_task: task.parent_task_id,
          time_zone: getUserSession()?.timezone_name
            ? getUserSession()?.timezone_name
            : Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      );
      socket?.once(SocketEvents.TASK_START_DATE_CHANGE.toString(), (data: IProjectTask) => {
        dispatch(setStartDate(data));

        // Also update enhanced kanban if on board tab
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskStartDate({ task: data }));
        }
      });
    } catch (error) {
      logger.error('Failed to update start date:', error);
    }
  };

  const handleEndDateChange = (date: Dayjs | null) => {
    if (disabled) return;
    try {
      const taskId = task.id;
      const eventName = SocketEvents.TASK_END_DATE_CHANGE.toString();
      // Filter by task id before unsubscribing — socket.once would be consumed by
      // a peer's broadcast for a different task before this task's confirmation.
      const onAck = (data: IProjectTask) => {
        if (!data || data.id !== taskId) return;
        socket?.off(eventName, onAck);

        dispatch(setTaskEndDate(data));

        // Keep task-management entities in sync so surfaces that read dueDate
        // from Redux (e.g. Time Entries while the drawer is open) update live.
        const currentTask = store.getState().taskManagement.entities[data.id];
        if (currentTask) {
          dispatch(
            updateTask({
              ...currentTask,
              dueDate: data.end_date ?? undefined,
              due_date: data.end_date ?? undefined,
              updatedAt: new Date().toISOString(),
            })
          );
        }

        // Also update enhanced kanban if on board tab
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskEndDate({ task: data }));
        }
      };
      socket?.on(eventName, onAck);
      socket?.emit(
        eventName,
        JSON.stringify({
          task_id: taskId,
          end_date: date ? date.format('YYYY-MM-DD') : null,
          parent_task: task.parent_task_id,
          time_zone: getUserSession()?.timezone_name
            ? getUserSession()?.timezone_name
            : Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      );
    } catch (error) {
      logger.error('Failed to update due date:', error);
    }
  };

  // Due time handling
  const timeValue = task?.due_time ? dayjs(task.due_time, 'HH:mm') : null;

const handleDueTimeChange = useCallback(
  (_time: dayjs.Dayjs | null, timeString: string | string[]) => {
    if (disabled) return;
    try {
      const value = Array.isArray(timeString) ? timeString[0] : timeString;
      const dueTime = value || null;

      // Optimistically update Redux immediately
      dispatch(setTaskDueTime({ id: task.id, due_time: dueTime }));
      const currentTask = store.getState().taskManagement.entities[task.id];
      if (currentTask) {
        dispatch(updateTask({ ...currentTask, due_time: dueTime }));
      }

      socket?.emit(
        SocketEvents.TASK_DUE_TIME_CHANGE.toString(),
        JSON.stringify({ task_id: task.id, due_time: dueTime })
      );

      socket?.once(
        SocketEvents.TASK_DUE_TIME_CHANGE.toString(),
        (data: { id: string; due_time: string | null }) => {
          if (!data) return;
          dispatch(setTaskDueTime({ id: data.id, due_time: data.due_time }));
          const confirmedTask = store.getState().taskManagement.entities[data.id];
          if (confirmedTask) {
            dispatch(updateTask({ ...confirmedTask, due_time: data.due_time }));
          }
        }
      );
    } catch (error) {
      logger.error('Failed to update due time:', error);
    }
  },
  [socket, dispatch, task.id, disabled]
);

  const dueLabel = t('taskInfoTab.details.due-date', { defaultValue: 'Due Date' });
  const dueTimeLabel = t('taskInfoTab.details.due-time', { defaultValue: 'Due Time' });
  const showStartInChip = isShowStartDate && !!isValidStartDate && !!startDayjs;
  const dueChipText = isValidDueDate && dueDayjs
    ? `${showStartInChip && startDayjs ? `${formatChipDate(startDayjs)} – ` : ''}${formatChipDate(dueDayjs)}`
    : '';
  const dueTimeText = task?.due_time ?? '';

  return (
    <>
      <DetailsField name="dueDate">
      <Form.Item name="dueDate" label={dueLabel}>
        <Flex className="wl-due-date-group" align="center" gap={8} wrap="wrap" justify="flex-end">
          {/* Order is [link] [start -] [end]: the end date is last so it sits on the right axis. */}
          <Button
            type="text"
            className={`wl-prop wl-prop-link wl-details-expanded-only${isShowStartDate ? ' is-danger' : ''}`}
            onClick={() => setIsShowStartDate(prev => !prev)}
            disabled={disabled}
          >
            {isShowStartDate
              ? t('taskInfoTab.details.hide-start-date', { defaultValue: 'Hide Start Date' })
              : t('taskInfoTab.details.show-start-date', { defaultValue: 'Show Start Date' })}
          </Button>
          {isShowStartDate && (
            <>
              <DatePicker
                className="wl-prop wl-prop-picker wl-prop-picker--end-aligned wl-details-expanded-only"
                variant="borderless"
                placeholder={t('taskInfoTab.details.start-date', { defaultValue: 'Start Date' })}
                disabledDate={(current: Dayjs) => disabledStartDate(current) ?? false}
                onChange={handleStartDateChange}
                value={isValidStartDate ? startDayjs : null}
                format={'MMM DD, YYYY'}
                suffixIcon={null}
                disabled={disabled}
              />
              <Typography.Text className="wl-details-expanded-only">-</Typography.Text>
            </>
          )}
          <span className="wl-details-title-wrap" title={isSummary ? dueChipText : undefined}>
          <DatePicker
            className={`wl-prop wl-prop-picker wl-prop-picker--end-aligned${
              isSummary ? ' wl-chip-picker' : ''
            }`}
            variant="borderless"
            placeholder={t('taskInfoTab.details.end-date', { defaultValue: 'End Date' })}
            disabledDate={(current: Dayjs) => disabledEndDate(current) ?? false}
            onChange={handleEndDateChange}
            value={isValidDueDate ? dueDayjs : null}
            format={
              isSummary
                ? (value: Dayjs) => (value ? formatChipDate(value) : '')
                : 'MMM DD, YYYY'
            }
            {...(isSummary
              ? {
                  prefix: <CalendarOutlined aria-hidden="true" />,
                  suffixIcon: null,
                  allowClear: false,
                  inputReadOnly: true,
                  style: chipPickerStyle(dueChipText),
                  'aria-label': `${dueLabel}: ${dueChipText}`,
                }
              : {})}
            {...endDateIntent}
            disabled={disabled}
          />
          </span>
        </Flex>
      </Form.Item>
      </DetailsField>
      <DetailsField name="dueTime">
      <Form.Item
        name="dueTime"
        label={dueTimeLabel}
        getValueProps={() => ({ value: timeValue })}
      >
        <span className="wl-details-title-wrap" title={isSummary ? dueTimeText : undefined}>
        <TimePicker
          className={`wl-prop wl-prop-picker wl-prop-picker--end-aligned wl-prop-picker--time${
            isSummary ? ' wl-chip-picker' : ''
          }`}
          variant="borderless"
          value={timeValue}
          format="HH:mm"
          onChange={handleDueTimeChange}
          changeOnScroll
          needConfirm={false}
          placeholder={t('taskInfoTab.details.set-due-time', { defaultValue: 'Set due time' })}
          allowClear={!isSummary}
          {...(isSummary
            ? {
                prefix: <ClockCircleOutlined aria-hidden="true" />,
                suffixIcon: null,
                inputReadOnly: true,
                style: chipPickerStyle(dueTimeText),
                'aria-label': `${dueTimeLabel}: ${dueTimeText}`,
              }
            : {})}
          {...dueTimeIntent}
          disabled={disabled}
        />
        </span>
      </Form.Item>
      </DetailsField>
    </>
  );
};

/**
 * Natural width of a chip picker, as a custom property: the stylesheet turns it into `width`, so
 * the icon-only compaction levels can override it (an inline `width` would always win).
 */
function chipPickerStyle(text: string): CSSProperties {
  return { '--wl-chip-picker-ch': Math.round((textWidthInCh(text) + 5) * 100) / 100 } as CSSProperties;
}

/**
 * `1ch` is the width of a digit; letters and separators are narrower, and counting them as a full
 * `ch` left the Due Date chip with ~17px of empty space after "Dec 22, 2026" (TAS-34).
 */
function textWidthInCh(text: string): number {
  return Array.from(text).reduce((sum, char) => {
    if (/\d/.test(char)) return sum + 1;
    if (/[\s,.:\-/]/.test(char)) return sum + 0.4;
    if (/[A-Z]/.test(char)) return sum + 0.95;
    return sum + 0.75;
  }, 0);
}

export default TaskDrawerDueDate;
