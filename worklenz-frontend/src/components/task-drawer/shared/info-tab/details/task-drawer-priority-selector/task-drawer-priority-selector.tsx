import { Select } from '@/shared/antd-imports';
import PriorityGlyph, {
  NO_PRIORITY_GLYPH_NAME,
} from '@/components/task-drawer/shared/priority-glyph';
import './priority-dropdown.css';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useCallback, useEffect, useMemo } from 'react';
import { useSocket } from '@/socket/socketContext';
import { useTranslation } from 'react-i18next';
import { useTaskDetailsMode } from '../task-details-mode-context';
import { SocketEvents } from '@/shared/socket-events';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { useAuthService } from '@/hooks/useAuth';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import { isListTabKey } from '@/features/projects/singleProject/saved-views/saved-view-config';
import { ITaskListPriorityChangeResponse } from '@/types/tasks/task-list-priority.types';
import { setTaskPriority } from '@/features/task-drawer/task-drawer.slice';
import { updateTaskPriority as updateBoardTaskPriority } from '@/features/board/board-slice';
import { updateTaskPriority as updateTasksListTaskPriority } from '@/features/tasks/tasks.slice';
import { updateEnhancedKanbanTaskPriority } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { getNoPriorityColor, NO_PRIORITY_GROUP_ID, toPriorityId } from '@/utils/priority';

type PriorityDropdownProps = {
  task: ITaskViewModel | undefined | null;
};

const PriorityDropdown = ({ task }: PriorityDropdownProps) => {
  const { socket } = useSocket();
  const priorityList = useAppSelector(state => state.priorityReducer.priorities);
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const currentSession = useAuthService().getCurrentSession();
  const dispatch = useAppDispatch();
  const { tab } = useTabSearchParam();
  const { t } = useTranslation('task-drawer/task-drawer');
  const { mode } = useTaskDetailsMode();
  const isSummary = mode === 'summary';

  useEffect(() => {
    if (!socket || !task?.id) return;

    const handleResponse = (data: ITaskListPriorityChangeResponse) => {
      // Guard against task being undefined during drawer close transition
      if (!task?.id) return;
      // Event name is shared across every open priority dropdown/board, so
      // ignore responses for other tasks instead of applying them here.
      if (data.id !== task?.id) return;
      dispatch(setTaskPriority(data));
      if (isListTabKey(tab)) {
        dispatch(updateTasksListTaskPriority(data));
      }
      if (tab === 'board') {
        dispatch(updateEnhancedKanbanTaskPriority(data));
      }
    };

    socket.on(SocketEvents.TASK_PRIORITY_CHANGE.toString(), handleResponse);
    return () => {
      socket.off(SocketEvents.TASK_PRIORITY_CHANGE.toString(), handleResponse);
    };
  }, [socket, task?.id, tab, dispatch]);

  const handlePriorityChange = useCallback(
    (value: string) => {
      if (!task?.id) return;

      socket?.emit(
        SocketEvents.TASK_PRIORITY_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          priority_id: toPriorityId(value),
          team_id: currentSession?.team_id,
        })
      );
    },
    [socket, task?.id, currentSession?.team_id]
  );

  const getPriorityColor = useCallback(
    (priority?: { color_code?: string; color_code_dark?: string }) =>
      (themeMode === 'dark' ? priority?.color_code_dark : priority?.color_code)?.slice(0, 7),
    [themeMode]
  );

  const noPriorityLabel = t('noPriority', { ns: 'common', defaultValue: 'No priority' });
  const noPriorityColor = getNoPriorityColor(themeMode === 'dark');

  const options = useMemo(
    () => [
      ...(priorityList ?? []).map(priority => ({
        value: priority.id,
        label: priority.name,
        priority,
      })),
      { value: NO_PRIORITY_GROUP_ID, label: noPriorityLabel, priority: undefined },
    ],
    [priorityList, noPriorityLabel]
  );

  const selectedPriority = useMemo(
    () => priorityList?.find(priority => priority.id === task?.priority_id),
    [priorityList, task?.priority_id]
  );

  // Guard placed after every hook above (not before) — an early return before
  // hooks would violate the Rules of Hooks whenever `task` toggles between
  // defined and undefined/null across renders of the same instance, e.g. the
  // drawer-close race condition this prop being optional is meant to guard.
  if (!task) return null;

  return (
    <Select
      className={`wl-prop wl-prop-select${isSummary ? ' wl-chip-select' : ''}`}
      aria-label={
        isSummary
          ? `${t('taskInfoTab.details.priority', { defaultValue: 'Priority' })}: ${selectedPriority?.name ?? noPriorityLabel}`
          : t('taskInfoTab.details.priority', { defaultValue: 'Priority' })
      }
      variant="borderless"
      value={task?.priority_id || NO_PRIORITY_GROUP_ID}
      onChange={handlePriorityChange}
      popupMatchSelectWidth={false}
      classNames={{ popup: { root: 'wl-prop-dropdown' } }}
      labelRender={option => (
        <span className="wl-prop-value" title={String(option.label ?? '')}>
          <PriorityGlyph
            name={task?.priority_id ? selectedPriority?.name : NO_PRIORITY_GLYPH_NAME}
            color={task?.priority_id ? getPriorityColor(selectedPriority) : noPriorityColor}
          />
          <span className="wl-prop-value__text wl-chip__text">{option.label}</span>
        </span>
      )}
      optionRender={option => {
        const priority = (option.data as { priority?: typeof selectedPriority }).priority;
        return (
          <span className="wl-prop-value">
            <PriorityGlyph
              name={priority ? priority.name : NO_PRIORITY_GLYPH_NAME}
              color={priority ? getPriorityColor(priority) : noPriorityColor}
            />
            <span className="wl-prop-value__text">{option.label}</span>
          </span>
        );
      }}
      options={options}
    />
  );
};

export default PriorityDropdown;
