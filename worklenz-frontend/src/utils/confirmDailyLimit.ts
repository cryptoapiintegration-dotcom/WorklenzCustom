import type { TFunction } from 'i18next';
import type { Socket } from 'socket.io-client';
import { Modal } from '@/shared/antd-imports';
import { SocketEvents } from '@/shared/socket-events';

export interface DailyLimitRefusal {
  elapsed_seconds?: number;
  remaining_seconds?: number;
  exceeded_day?: string;
}

// Every view of a running timer (list row, task drawer, navbar popover) receives the server's
// refusal. One question per task is enough.
const openDialogs = new Set<string>();

const formatSeconds = (seconds: number) =>
  `${Math.floor(seconds / 3600)}h ${Math.round((seconds % 3600) / 60)}m`;

/**
 * Asks what to do with a timer the server kept running because of the 24-hour daily limit.
 * `t` must translate the `navbar` namespace.
 */
export const confirmDailyLimit = (
  taskId: string,
  refusal: DailyLimitRefusal,
  socket: Socket,
  t: TFunction
) => {
  if (openDialogs.has(taskId)) return;
  openDialogs.add(taskId);

  const remainingSeconds = Number(refusal.remaining_seconds) || 0;
  const remaining = formatSeconds(remainingSeconds);
  const elapsed = formatSeconds(Number(refusal.elapsed_seconds) || 0);
  const day = refusal.exceeded_day || '';

  Modal.confirm({
    title: t('timerButton.dailyLimitExceededTitle', {
      defaultValue: 'Daily Time Limit Exceeded',
    }),
    content: t('timerButton.dailyLimitExceededDesc', {
      defaultValue: `Total logged time cannot exceed 24 hours per day. This timer ran for ${elapsed}, but you only have ${remaining} remaining for ${day}.`,
      elapsed,
      remaining,
      day,
    }),
    okText:
      remainingSeconds > 0
        ? t('timerButton.logRemainingAllowance', {
            defaultValue: `Log Remaining (${remaining})`,
            remaining,
          })
        : t('timerButton.discardTimer', { defaultValue: 'Discard Timer' }),
    cancelText: t('timerButton.keepRunning', { defaultValue: 'Keep Running' }),
    afterClose: () => {
      openDialogs.delete(taskId);
    },
    onOk: () => {
      socket.emit(
        SocketEvents.TASK_TIMER_STOP.toString(),
        JSON.stringify(
          remainingSeconds > 0
            ? { task_id: taskId, override_seconds: remainingSeconds }
            : { task_id: taskId, discard: true }
        )
      );
    },
  });
};
