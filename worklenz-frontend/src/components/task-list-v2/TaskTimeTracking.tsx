import React from 'react';
import TaskTimer from '@/components/taskListCommon/task-timer/task-timer';
import { useTaskTimerWithConflictCheck } from '@/hooks/useTaskTimerWithConflictCheck';
import { useIsSimplifiedUi } from '@/hooks/useSimplifiedUi';

interface TaskTimeTrackingProps {
  taskId: string;
  isDarkMode: boolean;
  disabled?: boolean;
}

const TaskTimeTrackingTimer: React.FC<TaskTimeTrackingProps> = ({ taskId, disabled = false }) => {
  const { started, timeString, handleStartTimer, handleStopTimer } = useTaskTimerWithConflictCheck(
    taskId,
    null // The hook will get the timer start time from Redux
  );

  return (
    <TaskTimer
      taskId={taskId}
      started={started}
      handleStartTimer={disabled ? undefined : handleStartTimer}
      handleStopTimer={disabled ? undefined : handleStopTimer}
      timeString={timeString}
      disabled={disabled}
      deferLogPopover
    />
  );
};

/** Renders nothing in the simplified UI, so no timer hook (or request) is started for the row. */
const TaskTimeTracking: React.FC<TaskTimeTrackingProps> = React.memo(props => {
  const isSimplifiedUi = useIsSimplifiedUi();
  return isSimplifiedUi ? null : <TaskTimeTrackingTimer {...props} />;
});

TaskTimeTracking.displayName = 'TaskTimeTracking';

export default TaskTimeTracking;
