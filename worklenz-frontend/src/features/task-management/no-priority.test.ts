import { describe, expect, it } from 'vitest';
import taskManagementReducer, { addTaskToGroup, moveTaskBetweenGroups } from './task-management.slice';
import { setCurrentGrouping } from './grouping.slice';
import taskReducer, { setGroup, updateTaskPriority } from '@/features/tasks/tasks.slice';
import boardReducer, {
  setBoardGroupBy,
  updateTaskPriority as updateBoardTaskPriority,
} from '@/features/board/board-slice';
import kanbanReducer, {
  IGroupBy as KanbanGroupBy,
  initKanbanGroupingFromServer,
  updateEnhancedKanbanTaskPriority,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { transformToGanttTasksByPriority } from '@/pages/projects/projectView/gantt/services/roadmap-api.service';
import { NO_PRIORITY_GROUP_ID, priorityKeyFromValue, toPriorityId } from '@/utils/priority';
import { Task } from '@/types/task-management.types';

const HIGH = 'priority-high';

const listGroups = () => [
  { id: HIGH, name: 'High', color_code: '', color_code_dark: '', tasks: [{ id: 't1', priority: HIGH }] },
  { id: NO_PRIORITY_GROUP_ID, name: 'No priority', color_code: '', color_code_dark: '', tasks: [] },
];

const cleared = { id: 't1', priority_id: null as unknown as string, color_code: '' };
const tasksByGroup = (groups: Array<{ id: string; tasks: Array<{ id?: string }> }>) =>
  Object.fromEntries(groups.map(group => [group.id, group.tasks.map(task => task.id)]));

describe('No priority (null)', () => {
  it('maps the group key and empty values to a null priority id', () => {
    expect(toPriorityId(NO_PRIORITY_GROUP_ID)).toBeNull();
    expect(toPriorityId('')).toBeNull();
    expect(toPriorityId(HIGH)).toBe(HIGH);
    expect(priorityKeyFromValue(null)).toBeNull();
    expect(priorityKeyFromValue(undefined)).toBeNull();
  });

  describe('task list (task-management slice)', () => {
    const stateGroupedByPriority = () => {
      let state = taskManagementReducer(
        undefined,
        addTaskToGroup({ task: { id: 't1', priority: HIGH } as Task, groupId: HIGH })
      );
      state = taskManagementReducer(state, setCurrentGrouping('priority'));
      return {
        ...state,
        groups: [{ id: HIGH, title: 'High', taskIds: ['t1'], type: 'priority' as const, color: '' }],
      };
    };

    it('creates the "No priority" group for a task that arrives without a priority', () => {
      const state = taskManagementReducer(
        stateGroupedByPriority(),
        addTaskToGroup({ task: { id: 't2', priority: null } as Task, groupId: NO_PRIORITY_GROUP_ID })
      );

      expect(state.groups.find(group => group.id === NO_PRIORITY_GROUP_ID)).toMatchObject({
        title: 'No priority',
        taskIds: ['t2'],
      });
    });

    it('clears the priority of a task moved into the "No priority" group', () => {
      const initial = stateGroupedByPriority();
      const state = taskManagementReducer(
        {
          ...initial,
          groups: [
            ...initial.groups,
            { id: NO_PRIORITY_GROUP_ID, title: 'No priority', taskIds: [], type: 'priority' as const, color: '' },
          ],
        },
        moveTaskBetweenGroups({ taskId: 't1', sourceGroupId: HIGH, targetGroupId: NO_PRIORITY_GROUP_ID })
      );

      expect(state.entities.t1).toMatchObject({ priority: null, priority_id: null });
    });
  });

  it('moves a cleared task to the "No priority" group in the task list store', () => {
    let state = taskReducer(undefined, setGroup('priority' as never));
    state = { ...state, taskGroups: listGroups() };

    state = taskReducer(state, updateTaskPriority(cleared));

    expect(tasksByGroup(state.taskGroups)).toEqual({ [HIGH]: [], [NO_PRIORITY_GROUP_ID]: ['t1'] });
  });

  it('moves a cleared card to the "No priority" column of the board store', () => {
    let state = boardReducer(undefined, setBoardGroupBy('priority' as never));
    state = { ...state, taskGroups: listGroups() };

    state = boardReducer(state, updateBoardTaskPriority(cleared));

    expect(tasksByGroup(state.taskGroups)).toEqual({ [HIGH]: [], [NO_PRIORITY_GROUP_ID]: ['t1'] });
  });

  describe('Kanban', () => {
    const kanbanState = (taskGroups: ReturnType<typeof listGroups>) => ({
      ...kanbanReducer(
        undefined,
        initKanbanGroupingFromServer({ groupBy: KanbanGroupBy.PRIORITY, projectId: 'p1' })
      ),
      taskGroups,
    });

    it('moves a cleared card to the "No priority" column', () => {
      const state = kanbanReducer(kanbanState(listGroups()), updateEnhancedKanbanTaskPriority(cleared));

      expect(tasksByGroup(state.taskGroups)).toEqual({ [HIGH]: [], [NO_PRIORITY_GROUP_ID]: ['t1'] });
    });

    it('keeps the card when the "No priority" column is not loaded', () => {
      const state = kanbanReducer(
        kanbanState(listGroups().slice(0, 1)),
        updateEnhancedKanbanTaskPriority(cleared)
      );

      expect(tasksByGroup(state.taskGroups)).toEqual({ [HIGH]: ['t1'] });
    });
  });

  it('lists tasks without a priority in their own roadmap section after Low', () => {
    const task = (id: string, priority_value: number | null) =>
      ({ id, name: id, priority_value, phases: [], assignees: [], subtasks: [], dependencies: [] }) as never;

    const sections = transformToGanttTasksByPriority([task('low', 0), task('unset', null)]);

    expect(
      sections.slice(-2).map(section => [section.id, section.name, section.children?.map(child => child.id)])
    ).toEqual([
      ['priority-0', 'Low', ['low']],
      ['priority-none', expect.any(String), ['unset']],
    ]);
  });
});
