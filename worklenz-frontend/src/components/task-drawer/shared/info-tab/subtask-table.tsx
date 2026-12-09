import {
  Button,
  Flex,
  Input,
  Popconfirm,
  Progress,
  Tag,
  Tooltip,
  theme,
} from '@/shared/antd-imports';
import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleFilled,
  HolderOutlined,
  LoadingOutlined,
  RightOutlined,
} from '@/shared/antd-imports';
import { nanoid } from '@reduxjs/toolkit';
import { TFunction } from 'i18next';
import { decodeHtmlEntities } from '@/utils/html-entities';

import {
  DndContext,
  closestCenter,
  DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragOverlay,
  DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';

import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { colors } from '@/styles/colors';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { ISubTask } from '@/types/tasks/subTask.types';
import { tasksApiService } from '@/api/tasks/tasks.api.service';
import { subTasksApiService } from '@/api/tasks/subtasks.api.service';
import Avatars from '@/components/avatars/avatars';
import './subtask-table.css';
import { getUserSession } from '@/utils/session-helper';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import {
  getCurrentGroup,
  GROUP_BY_STATUS_VALUE,
  GROUP_BY_PRIORITY_VALUE,
  GROUP_BY_PHASE_VALUE,
  removeSubTask,
} from '@/features/tasks/tasks.slice';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import logger from '@/utils/errorLogger';
import {
  setShowTaskDrawer,
  setSelectedTaskId,
  fetchTask,
} from '@/features/task-drawer/task-drawer.slice';
import { updateSubtask } from '@/features/board/board-slice';
import { updateEnhancedKanbanSubtask } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import {
  deleteTask,
  reorderSubtasks,
} from '@/features/task-management/task-management.slice';
import { MAX_TASK_LEVELS } from '@/components/task-list-v2/constants/hierarchy';

type SubTaskTableProps = {
  subTasks: ISubTask[];
  loadingSubTasks: boolean;
  refreshSubTasks: () => void;
  canCreateTask?: boolean;
  isGuest?: boolean;
  t: TFunction;
};

type SubtaskCreatePayload = {
  project_id: string;
  name: string;
  reporter_id?: string;
  team_id?: string;
  status_id?: string;
  priority_id?: string;
  phase_id?: string;
  parent_task_id?: string;
};

// ─── Sortable subtask row ────────────────────────────────────────────────────

interface SortableRowProps {
  subtask: ISubTask;
  themeMode: string;
  onEdit: (id: string) => void;
  onDelete: (id?: string) => void;
  t: TFunction;
  isGuest?: boolean;
  treeLevel?: number;
  absoluteDepth?: number;
  isNested?: boolean;
  isExpanded?: boolean;
  isLoadingChildren?: boolean;
  onToggleExpand?: (subtaskId: string) => void;
}

const SortableSubtaskRow = ({
  subtask,
  themeMode,
  onEdit,
  onDelete,
  t,
  isGuest = false,
  treeLevel = 0,
  absoluteDepth = 1,
  isNested = false,
  isExpanded = false,
  isLoadingChildren = false,
  onToggleExpand,
}: SortableRowProps) => {
  const { token } = theme.useToken();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: subtask.id ?? nanoid(),
    disabled: isNested || isGuest,
  });

  const canExpand =
    absoluteDepth < MAX_TASK_LEVELS - 1 &&
    (subtask.sub_tasks_count ?? 0) > 0 &&
    Boolean(subtask.id);

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    display: 'grid',
    gridTemplateColumns:
      'var(--subtask-handle-col, 24px) minmax(var(--subtask-name-min, 0px), 1fr) 56px 68px 56px 44px 56px',
    minWidth: 'var(--subtask-row-min-width, 0px)',
    alignItems: 'center',
    gap: 6,
    padding: '4px 6px',
    borderRadius: 4,
    minHeight: 36,
    cursor: 'pointer',
    background: isDragging ? token.colorFillSecondary : 'transparent',
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="subtask-row group"
      data-drawer-subtask-id={subtask.id}
      data-drawer-subtask-depth={absoluteDepth}
      onClick={() => !isGuest && subtask.id && onEdit(subtask.id)}
    >
      {/* Drag handle (direct subtasks only) */}
      {isNested ? (
        <span style={{ display: 'inline-block', width: 16 }} aria-hidden="true" />
      ) : (
        <span
          {...(isGuest ? {} : { ...attributes, ...listeners })}
          className="subtask-drag-handle text-gray-400 hover:text-gray-600"
          onClick={e => e.stopPropagation()}
          style={{
            cursor: isGuest ? 'default' : 'grab',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            opacity: isGuest ? 0.5 : 1,
          }}
        >
          <HolderOutlined />
        </span>
      )}

      {/* Name + lazy expand toggle */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          minWidth: 0,
          paddingLeft: `calc(${treeLevel} * var(--subtask-indent-step, 16px))`,
        }}
      >
        {canExpand ? (
          <button
            type="button"
            data-drawer-subtask-expand={subtask.id}
            aria-label={
              typeof t === 'function'
                ? t('taskInfoTab.subTasks.title', { defaultValue: 'Sub Tasks' })
                : 'Sub Tasks'
            }
            aria-expanded={isExpanded}
            onClick={e => {
              e.stopPropagation();
              if (subtask.id && onToggleExpand) {
                onToggleExpand(subtask.id);
              }
            }}
            className="flex h-4 w-4 items-center justify-center rounded-sm text-xs text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors motion-reduce:transition-none flex-shrink-0"
          >
            {isLoadingChildren ? (
              <LoadingOutlined style={{ fontSize: 10 }} />
            ) : (
              <span
                className="inline-flex motion-safe:transition-transform motion-reduce:transition-none duration-200"
                style={{
                  transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                }}
              >
                <RightOutlined style={{ fontSize: 10 }} />
              </span>
            )}
          </button>
        ) : (
          <span style={{ display: 'inline-block', width: 16, flexShrink: 0 }} aria-hidden="true" />
        )}

        <Tooltip title={decodeHtmlEntities(subtask.name)} placement="topLeft">
          <span
            style={{
              fontSize: 13,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
              flex: 1,
            }}
          >
            {decodeHtmlEntities(subtask.name)}
          </span>
        </Tooltip>

        {canExpand && (
          <span
            style={{
              fontSize: 11,
              lineHeight: '16px',
              padding: '0 5px',
              borderRadius: 4,
              color: 'var(--tl-badge-text)',
              background: 'var(--tl-badge-bg)',
              flexShrink: 0,
            }}
          >
            {subtask.sub_tasks_count}
          </span>
        )}
      </div>

      {/* Priority column — fixed width so all rows align, tag left-aligned */}
      <div style={{ display: 'flex', justifyContent: 'flex-start', minWidth: 0 }}>
        <Tooltip 
          title={subtask.priority_name}
          placement="top"
        >
          <Tag
            color={(themeMode === 'dark' ? subtask.priority_color_dark : subtask.priority_color)?.slice(0, 7)}
            style={{ 
              textTransform: 'capitalize', 
              margin: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            {subtask.priority_name}
          </Tag>
        </Tooltip>
      </div>

      {/* Status column — fixed width, tag left-aligned */}
      <div style={{ display: 'flex', justifyContent: 'flex-start', minWidth: 0 }}>
        <Tooltip 
          title={subtask.status_name}
          placement="top"
        >
          <Tag
            color={(themeMode === 'dark' ? subtask.status_color_dark : subtask.status_color)?.slice(0, 7)}
            style={{ 
              textTransform: 'capitalize', 
              margin: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            {subtask.status_name}
          </Tag>
        </Tooltip>
      </div>

      {/* Phase column — fixed width, tag left-aligned */}
      <div style={{ display: 'flex', justifyContent: 'flex-start', minWidth: 0 }}>
        {subtask.phase_name ? (
          <Tooltip 
            title={subtask.phase_name}
            placement="top"
          >
            <Tag
              color={(themeMode === 'dark' ? subtask.phase_color_dark : subtask.phase_color)?.slice(0, 7) || '#1890ff'}
              style={{ 
                textTransform: 'capitalize', 
                margin: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
              }}
            >
              {subtask.phase_name}
            </Tag>
          </Tooltip>
        ) : (
          <Tag
            style={{
              margin: 0,
              color: token.colorTextTertiary,
              background: token.colorFillAlter,
              border: `1px solid ${token.colorBorder}`,
            }}
          >
            -
          </Tag>
        )}
      </div>

      {/* Assignees */}
      <div
        data-drawer-subtask-assignees="true"
        style={{
          display: 'flex',
          justifyContent: 'center',
          minWidth: 0,
          width: 44,
          maxWidth: 44,
          overflow: 'hidden',
        }}
        onClick={e => e.stopPropagation()}
      >
        <Avatars members={subtask.names || []} maxCount={2} />
      </div>

      {/* Action buttons */}
      {!isGuest && (
        <Flex gap={4} align="center" justify="flex-end" className="action-buttons" onClick={e => e.stopPropagation()}>
          <Tooltip title={typeof t === 'function' ? t('taskInfoTab.subTasks.edit') : 'Edit'}>
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={e => {
                e.stopPropagation();
                subtask.id && onEdit(subtask.id);
              }}
            />
          </Tooltip>
          <Popconfirm
            title={t('taskInfoTab.subTasks.confirmDeleteSubTask', { defaultValue: 'Are you sure you want to delete this subtask?' })}
            icon={<ExclamationCircleFilled style={{ color: colors.vibrantOrange }} />}
            okText={t('taskInfoTab.subTasks.confirmDeleteYes', { defaultValue: 'Yes' })}
            cancelText={t('taskInfoTab.subTasks.confirmDeleteNo', { defaultValue: 'No' })}
            onPopupClick={e => e.stopPropagation()}
            onConfirm={e => {
              e?.stopPropagation();
              onDelete(subtask.id);
            }}
          >
            <Tooltip title={t('taskInfoTab.subTasks.delete', { defaultValue: 'Delete' })}>
              <Button
                shape="default"
                icon={<DeleteOutlined />}
                size="small"
                onClick={e => e.stopPropagation()}
              />
            </Tooltip>
          </Popconfirm>
        </Flex>
      )}
    </div>
  );
};

// ─── Main component ──────────────────────────────────────────────────────────

const SubTaskTable = ({
  subTasks,
  loadingSubTasks,
  refreshSubTasks,
  canCreateTask = true,
  isGuest = false,
  t,
}: SubTaskTableProps) => {
  const { socket, connected } = useSocket();
  const { token } = theme.useToken();
  const [isEdit, setIsEdit] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [newTaskName, setNewTaskName] = useState('');
  const [localSubTasks, setLocalSubTasks] = useState<ISubTask[]>(subTasks);
  const subtaskListRef = useRef<HTMLDivElement | null>(null);
  const [hasRightScrollOverflow, setHasRightScrollOverflow] = useState(false);
  const [activeSubtask, setActiveSubtask] = useState<ISubTask | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [childrenByParentId, setChildrenByParentId] = useState<Record<string, ISubTask[]>>({});
  const [loadingByParentId, setLoadingByParentId] = useState<Record<string, boolean>>({});
  const [errorByParentId, setErrorByParentId] = useState<Record<string, boolean>>({});

  // Ref-based flag: true while we are waiting for the ack to our own drag emit.
  // Using a ref avoids stale closures in the socket listener without causing
  // extra re-renders. Auto-clears after 3s as a safety net in case the ack
  // never arrives (e.g. socket disconnect mid-drag).
  const drawerDragPendingRef = useRef(false);
  const drawerDragPendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const { taskFormViewModel, selectedTaskId, taskHierarchyDepth } = useAppSelector(
    state => state.taskDrawerReducer
  );
  const resolvedHierarchyDepth = typeof taskHierarchyDepth === 'number' ? taskHierarchyDepth : null;
  // Fail closed when hierarchy depth is still loading or unknown so level 9 cannot create level 10.
  const isAtMaxDepth = resolvedHierarchyDepth === null || resolvedHierarchyDepth >= MAX_TASK_LEVELS - 1;
  const isConfirmedAtMaxDepth =
    resolvedHierarchyDepth !== null && resolvedHierarchyDepth >= MAX_TASK_LEVELS - 1;
  const currentSession = getUserSession();
  const { projectView } = useTabSearchParam();
  const dispatch = useAppDispatch();

  // ── Keep drawer in sync when the parent component re-fetches (REST) ───────
  useEffect(() => {
    setLocalSubTasks(subTasks);
  }, [subTasks]);

  const updateScrollOverflow = useCallback(() => {
    const el = subtaskListRef.current;
    if (!el) return;
    setHasRightScrollOverflow(
      el.scrollWidth > el.clientWidth + 1 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    );
  }, []);

  useEffect(() => {
    updateScrollOverflow();
    const el = subtaskListRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScrollOverflow) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateScrollOverflow);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScrollOverflow);
    };
  }, [updateScrollOverflow, localSubTasks, expandedIds, childrenByParentId]);

  useEffect(() => {
    setExpandedIds({});
    setChildrenByParentId({});
    setLoadingByParentId({});
    setErrorByParentId({});
  }, [selectedTaskId]);

  const fetchNestedSubtasks = useCallback(async (subtaskId: string) => {
    setLoadingByParentId(prev => ({ ...prev, [subtaskId]: true }));
    setErrorByParentId(prev => ({ ...prev, [subtaskId]: false }));
    try {
      const res = await subTasksApiService.getSubTasks(subtaskId);
      if (res?.done && Array.isArray(res.body)) {
        setChildrenByParentId(prev => ({ ...prev, [subtaskId]: res.body }));
      } else {
        setErrorByParentId(prev => ({ ...prev, [subtaskId]: true }));
      }
    } catch (error) {
      logger.error('Error fetching nested subtasks in drawer:', error);
      setErrorByParentId(prev => ({ ...prev, [subtaskId]: true }));
    } finally {
      setLoadingByParentId(prev => ({ ...prev, [subtaskId]: false }));
    }
  }, []);

  const handleToggleExpand = useCallback(
    async (subtaskId: string) => {
      const currentlyExpanded = !!expandedIds[subtaskId];
      if (currentlyExpanded) {
        setExpandedIds(prev => ({ ...prev, [subtaskId]: false }));
        return;
      }

      setExpandedIds(prev => ({ ...prev, [subtaskId]: true }));
      if ((subtaskId in childrenByParentId && !errorByParentId[subtaskId]) || loadingByParentId[subtaskId]) {
        return;
      }

      await fetchNestedSubtasks(subtaskId);
    },
    [expandedIds, childrenByParentId, errorByParentId, loadingByParentId, fetchNestedSubtasks]
  );

  useEffect(() => {
    if (isAtMaxDepth && isEdit) {
      setIsEdit(false);
    }
  }, [isAtMaxDepth, isEdit]);

  // Clean up the pending timer on unmount
  useEffect(() => {
    return () => {
      if (drawerDragPendingTimerRef.current) {
        clearTimeout(drawerDragPendingTimerRef.current);
      }
    };
  }, []);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } })
  );

  const sortableIds = useMemo(
    () => localSubTasks.map(s => s.id ?? nanoid()),
    [localSubTasks]
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      if (isGuest) return;
      const found = localSubTasks.find(s => s.id === event.active.id);
      setActiveSubtask(found ?? null);
    },
    [localSubTasks, isGuest]
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveSubtask(null);
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = localSubTasks.findIndex(s => s.id === active.id);
      const newIndex = localSubTasks.findIndex(s => s.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(localSubTasks, oldIndex, newIndex);

      // 1. Optimistic update: drawer local state
      setLocalSubTasks(reordered);

      // 2. Optimistic update: Redux (keeps task list in sync immediately without
      //    waiting for the socket ack or a REST re-fetch)
      if (selectedTaskId) {
        dispatch(
          reorderSubtasks({
            parentTaskId: selectedTaskId,
            orderedSubtasks: reordered.map((s, i) => ({
              id: s.id as string,
              name: s.name ?? '',
              title: s.name ?? '',
              status: s.status_id ?? '',
              priority: s.priority ?? '',
              order: i,
              sort_order: i,
              created_at: s.created_at ?? '',
              updated_at: s.updated_at ?? '',
            })),
          })
        );
      }

      // 3. Persist to the backend via socket
      const subtaskUpdates = reordered.map((subtask, index) => ({
        task_id: subtask.id as string,
        sort_order: index,
      }));

      if (socket && connected && selectedTaskId) {
        // Flag so the incoming ack doesn't trigger an unnecessary re-fetch.
        // Auto-clear after 3s as a safety net in case the ack never arrives.
        drawerDragPendingRef.current = true;
        if (drawerDragPendingTimerRef.current) {
          clearTimeout(drawerDragPendingTimerRef.current);
        }
        drawerDragPendingTimerRef.current = setTimeout(() => {
          drawerDragPendingRef.current = false;
          drawerDragPendingTimerRef.current = null;
        }, 3000);

        socket.emit(SocketEvents.SUBTASK_SORT_ORDER_CHANGE.toString(), {
          parent_task_id: selectedTaskId,
          subtask_updates: subtaskUpdates,
        });
      }
    },
    [localSubTasks, socket, connected, selectedTaskId, dispatch]
  );

  const createRequestBody = (taskName: string): SubtaskCreatePayload | null => {
    if (!projectId || !currentSession) return null;

    const body: SubtaskCreatePayload = {
      project_id: projectId,
      name: taskName,
      reporter_id: currentSession.id,
      team_id: currentSession.team_id,
    };

    const groupBy = getCurrentGroup();
    const task = taskFormViewModel?.task;

    if (groupBy.value === GROUP_BY_STATUS_VALUE) {
      body.status_id = task?.status_id;
    } else if (groupBy.value === GROUP_BY_PRIORITY_VALUE) {
      body.priority_id = task?.priority_id;
    } else if (groupBy.value === GROUP_BY_PHASE_VALUE) {
      body.phase_id = task?.phase_id;
    }

    if (selectedTaskId) {
      body.parent_task_id = selectedTaskId;
    }

    return body;
  };

  const addInstantTask = async (taskName: string) => {
    if (!canCreateTask || isGuest || isAtMaxDepth || creatingTask || !taskName?.trim() || !connected) return;

    try {
      setCreatingTask(true);
      const body = createRequestBody(taskName);
      if (!body) return;

      socket?.emit(SocketEvents.QUICK_TASK.toString(), JSON.stringify(body));
      socket?.once(SocketEvents.QUICK_TASK.toString(), (task: IProjectTask) => {
        if (task.parent_task_id) {
          refreshSubTasks();
          dispatch(updateSubtask({ sectionId: '', subtask: task, mode: 'add' }));
        }
      });
    } catch (error) {
      console.error('Error adding subtask:', error);
    } finally {
      setCreatingTask(false);
      setNewTaskName('');
      setIsEdit(true);
    }
  };

  const handleDeleteSubTask = async (taskId?: string, parentTaskIdOverride?: string) => {
    if (!taskId) return;

    const effectiveParentId = parentTaskIdOverride || selectedTaskId || undefined;

    try {
      await tasksApiService.deleteTask(taskId);

      if (effectiveParentId) {
        dispatch(removeSubTask({ subtaskId: taskId, parentTaskId: effectiveParentId }));
      }

      dispatch(deleteTask({ taskId, parentTaskId: effectiveParentId }));

      dispatch(
        updateEnhancedKanbanSubtask({
          sectionId: '',
          subtask: {
            id: taskId,
            parent_task_id: effectiveParentId || '',
            manual_progress: false,
          },
          mode: 'delete',
        })
      );

      dispatch(
        updateSubtask({
          sectionId: '',
          subtask: {
            id: taskId,
            parent_task_id: effectiveParentId || '',
            manual_progress: false,
          },
          mode: 'delete',
        })
      );

      if (parentTaskIdOverride) {
        let remainingCount = 0;
        setChildrenByParentId(prev => {
          const siblings = prev[parentTaskIdOverride];
          const remaining = siblings ? siblings.filter(item => item.id !== taskId) : [];
          remainingCount = remaining.length;

          const next: Record<string, ISubTask[]> = {};
          for (const [key, list] of Object.entries(prev)) {
            if (key === parentTaskIdOverride) {
              next[key] = remaining;
            } else {
              next[key] = list.map(item =>
                item.id === parentTaskIdOverride
                  ? { ...item, sub_tasks_count: Math.max(0, (item.sub_tasks_count ?? 1) - 1) }
                  : item
              );
            }
          }
          if (!(parentTaskIdOverride in next)) {
            next[parentTaskIdOverride] = remaining;
          }
          return next;
        });

        setLocalSubTasks(prev =>
          prev.map(item =>
            item.id === parentTaskIdOverride
              ? { ...item, sub_tasks_count: Math.max(0, (item.sub_tasks_count ?? 1) - 1) }
              : item
          )
        );

        if (remainingCount === 0) {
          setExpandedIds(prev => ({ ...prev, [parentTaskIdOverride]: false }));
        }
      } else {
        refreshSubTasks();
      }
    } catch (error) {
      logger.error('Error deleting subtask:', error);
    }
  };

  const handleOnBlur = () => {
    if (newTaskName.trim() === '') {
      setIsEdit(true);
      return;
    }
    addInstantTask(newTaskName);
  };

  const handleInputBlur = () => {
    if (newTaskName.trim() === '') {
      setIsEdit(false);
    } else {
      handleOnBlur();
    }
  };

  useEffect(() => {
    if (isEdit && !creatingTask && newTaskName === '') {
      const inputElement = document.querySelector('.subtask-table-input') as HTMLInputElement;
      if (inputElement) {
        inputElement.focus();
      }
    }
  }, [isEdit, creatingTask, newTaskName]);

  const handleEditSubTask = (taskId: string) => {
    if (!taskId || !projectId) return;

    dispatch(setShowTaskDrawer(false));
    setTimeout(() => {
      dispatch(setSelectedTaskId(taskId));
      dispatch(setShowTaskDrawer(true));
      dispatch(fetchTask({ taskId, projectId }));
    }, 100);
  };

  const getSubTasksProgress = () => {
    const ratio = taskFormViewModel?.task?.complete_ratio || 0;
    return ratio === Infinity ? 0 : ratio;
  };

  const renderSubtaskNode = (
    subtask: ISubTask,
    treeLevel: number,
    parentIdForDelete?: string
  ): React.ReactNode => {
    const absoluteDepth =
      resolvedHierarchyDepth === null ? MAX_TASK_LEVELS - 1 : resolvedHierarchyDepth + 1 + treeLevel;
    const nodeId = subtask.id ?? '';
    const isExpanded = Boolean(nodeId && expandedIds[nodeId]);
    const isLoadingChildren = Boolean(nodeId && loadingByParentId[nodeId]);
    const hasError = Boolean(nodeId && errorByParentId[nodeId]);
    const children = nodeId ? childrenByParentId[nodeId] || [] : [];

    return (
      <div key={subtask.id ?? nanoid()} className="subtask-tree-node">
        <SortableSubtaskRow
          subtask={subtask}
          themeMode={themeMode}
          onEdit={handleEditSubTask}
          onDelete={id => handleDeleteSubTask(id, parentIdForDelete)}
          t={t}
          isGuest={isGuest}
          treeLevel={treeLevel}
          absoluteDepth={absoluteDepth}
          isNested={treeLevel > 0}
          isExpanded={isExpanded}
          isLoadingChildren={isLoadingChildren}
          onToggleExpand={handleToggleExpand}
        />
        {isExpanded && isLoadingChildren && nodeId && (
          <div
            data-drawer-subtask-loading={nodeId}
            role="status"
            style={{
              padding: `6px 8px 6px calc(var(--subtask-handle-col, 32px) + 16px + ${treeLevel} * var(--subtask-indent-step, 16px))`,
              fontSize: 12,
              color: token.colorTextSecondary,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <LoadingOutlined style={{ fontSize: 13, color: token.colorPrimary }} />
            <span>
              {typeof t === 'function'
                ? t('taskInfoTab.subTasks.loadingSubTasks', { defaultValue: 'Loading subtasks...' })
                : 'Loading subtasks...'}
            </span>
          </div>
        )}
        {isExpanded && hasError && nodeId && (
          <div
            data-drawer-subtask-error={nodeId}
            role="alert"
            style={{
              padding: `6px 8px 6px calc(var(--subtask-handle-col, 32px) + 16px + ${treeLevel} * var(--subtask-indent-step, 16px))`,
              fontSize: 12,
              color: 'var(--tl-error-text)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>
              {typeof t === 'function'
                ? t('taskInfoTab.subTasks.loadError', { defaultValue: 'Failed to load subtasks' })
                : 'Failed to load subtasks'}
            </span>
            <Button
              type="default"
              size="small"
              onClick={() => fetchNestedSubtasks(nodeId)}
            >
              {typeof t === 'function'
                ? t('taskInfoTab.subTasks.refreshSubTasks', { defaultValue: 'Refresh Sub Tasks' })
                : 'Refresh Sub Tasks'}
            </Button>
          </div>
        )}
        {isExpanded &&
          !hasError &&
          absoluteDepth < MAX_TASK_LEVELS - 1 &&
          children.map(child => renderSubtaskNode(child, treeLevel + 1, nodeId || undefined))}
      </div>
    );
  };

  return (
    <Flex vertical gap={12} data-drawer-subtasks-section="true">
      <Flex vertical gap={6}>
        {localSubTasks.length > 0 && (
          <DndContext
            sensors={isGuest ? [] : sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
              <div
                className={`subtask-list-wrapper${hasRightScrollOverflow ? ' has-right-overflow' : ''}`}
              >
                <div
                  ref={subtaskListRef}
                  className="subtask-list"
                  onScroll={updateScrollOverflow}
                >
                  {localSubTasks.map(subtask => renderSubtaskNode(subtask, 0))}
                </div>
              </div>
            </SortableContext>

            <DragOverlay>
              {activeSubtask && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '32px 1fr 80px 80px 100px 48px 72px',
                    alignItems: 'center',
                    gap: 8,
                    padding: '4px 8px',
                    borderRadius: 4,
                    minHeight: 36,
                    background: token.colorBgElevated,
                    border: `1px solid ${token.colorBorder}`,
                    boxShadow: token.boxShadowSecondary,
                    opacity: 0.95,
                  }}
                >
                  <HolderOutlined style={{ color: token.colorTextTertiary, textAlign: 'center' }} />
                  <span style={{ fontSize: 13 }}>{activeSubtask.name}</span>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        )}

        {!isAtMaxDepth && isEdit && !isGuest && canCreateTask ? (
          <Input
            autoFocus
            value={newTaskName}
            onChange={e => setNewTaskName(e.target.value)}
            style={{ border: 'none', boxShadow: 'none', height: 38 }}
            placeholder={
              typeof t === 'function'
                ? t('taskInfoTab.subTasks.addSubTaskInputPlaceholder', {
                    defaultValue: 'Type your task and hit enter',
                  })
                : 'Type your task and hit enter'
            }
            onBlur={handleInputBlur}
            onPressEnter={handleOnBlur}
            size="small"
            className="subtask-table-input"
            aria-label={
              typeof t === 'function'
                ? t('taskInfoTab.subTasks.addSubTaskInputPlaceholder', {
                    defaultValue: 'Type your task and hit enter',
                  })
                : 'Type your task and hit enter'
            }
          />
        ) : !isAtMaxDepth && !isGuest ? (
          <Button
            type="text"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            style={{
              width: 'fit-content',
              color: canCreateTask ? colors.skyBlue : undefined,
              padding: 0,
              opacity: !canCreateTask ? 0.4 : 1,
              cursor: !canCreateTask ? 'not-allowed' : 'pointer',
            }}
            disabled={!canCreateTask}
            onClick={() => canCreateTask && setIsEdit(true)}
            aria-label={
              typeof t === 'function'
                ? t('taskInfoTab.subTasks.addSubTask', {
                    defaultValue: '+ Add new sub task',
                  })
                : '+ Add new sub task'
            }
          >
            {t('taskInfoTab.subTasks.addSubTask', {
              defaultValue: '+ Add new sub task',
            })}
          </Button>
        ) : isConfirmedAtMaxDepth ? (
          <div
            data-drawer-max-depth-hint="true"
            style={{
              fontSize: 12,
              color: token.colorTextSecondary,
              padding: '4px 0',
            }}
          >
            {typeof t === 'function'
              ? t('taskInfoTab.subTasks.maxDepthReached', {
                  count: MAX_TASK_LEVELS,
                  defaultValue: `Maximum nesting depth (${MAX_TASK_LEVELS} levels) reached`,
                })
              : `Maximum nesting depth (${MAX_TASK_LEVELS} levels) reached`}
          </div>
        ) : null}
      </Flex>
    </Flex>
  );
};

export default SubTaskTable;
