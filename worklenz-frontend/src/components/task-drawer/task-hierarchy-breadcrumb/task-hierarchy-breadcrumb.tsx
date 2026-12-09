import React, { useState, useEffect, useRef } from 'react';
import { Typography, Tooltip } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  fetchTask,
  setSelectedTaskId,
  setTaskHierarchyDepth,
} from '@/features/task-drawer/task-drawer.slice';
import { tasksApiService } from '@/api/tasks/tasks.api.service';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { TFunction } from 'i18next';
import './task-hierarchy-breadcrumb.css';

interface TaskHierarchyBreadcrumbProps {
  t: TFunction;
  onBackClick?: () => void;
  projectName?: string | null;
}

interface TaskHierarchyItem {
  id: string;
  name: string;
  parent_task_id?: string;
}

const truncateText = (text: string, maxLength: number = 30): string => {
  if (!text || text.length <= maxLength) return text;
  return `${text.substring(0, maxLength)}...`;
};

const TaskHierarchyBreadcrumb: React.FC<TaskHierarchyBreadcrumbProps> = ({
  t,
  onBackClick,
  projectName,
}) => {
  const dispatch = useAppDispatch();
  const { taskFormViewModel } = useAppSelector(state => state.taskDrawerReducer);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const [hierarchyPath, setHierarchyPath] = useState<TaskHierarchyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isCompactWidth, setIsCompactWidth] = useState(false);

  useEffect(() => {
    const updateCompact = () => {
      const el = containerRef.current;
      const width = el ? el.clientWidth : window.innerWidth;
      setIsCompactWidth(width > 0 && width < 520);
    };
    updateCompact();
    const el = containerRef.current;
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(updateCompact) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener('resize', updateCompact);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateCompact);
    };
  }, [hierarchyPath.length, loading]);

  const task = taskFormViewModel?.task;
  const isSubTask = task?.is_sub_task || !!task?.parent_task_id;

  const fetchHierarchyPath = async (
    currentTaskId: string
  ): Promise<{ path: TaskHierarchyItem[]; complete: boolean }> => {
    if (!projectId) return { path: [], complete: false };
    const path: TaskHierarchyItem[] = [];
    const visited = new Set<string>();
    let taskId = currentTaskId;
    while (taskId) {
      if (visited.has(taskId)) {
        return { path, complete: false };
      }
      visited.add(taskId);
      try {
        const response = await tasksApiService.getFormViewModel(taskId, projectId);
        if (response.done && response.body.task) {
          const taskData = response.body.task;
          path.unshift({
            id: taskData.id,
            name: taskData.name || '',
            parent_task_id: taskData.parent_task_id || undefined,
          });
          taskId = taskData.parent_task_id || '';
        } else {
          return { path, complete: false };
        }
      } catch (error) {
        console.error('Error fetching task in hierarchy:', error);
        return { path, complete: false };
      }
    }
    return { path, complete: true };
  };

  useEffect(() => {
    let isCancelled = false;
    const currentTaskId = task?.id ?? null;

    const loadHierarchy = async () => {
      if (!task?.id) {
        setHierarchyPath([]);
        dispatch(setTaskHierarchyDepth({ taskId: currentTaskId, depth: null }));
        return;
      }
      if (!isSubTask || !task.parent_task_id) {
        setHierarchyPath([]);
        dispatch(setTaskHierarchyDepth({ taskId: currentTaskId, depth: 0 }));
        return;
      }
      if (!projectId) {
        setHierarchyPath([]);
        dispatch(setTaskHierarchyDepth({ taskId: currentTaskId, depth: null }));
        return;
      }
      // Fail closed until the full ancestor chain is resolved.
      dispatch(setTaskHierarchyDepth({ taskId: currentTaskId, depth: null }));
      setLoading(true);
      try {
        const { path, complete } = await fetchHierarchyPath(task.parent_task_id);
        if (!isCancelled) {
          setHierarchyPath(path);
          dispatch(
            setTaskHierarchyDepth({
              taskId: currentTaskId,
              depth: complete ? path.length : null,
            })
          );
        }
      } catch (error) {
        console.error('Error loading task hierarchy:', error);
        if (!isCancelled) {
          setHierarchyPath([]);
          dispatch(setTaskHierarchyDepth({ taskId: currentTaskId, depth: null }));
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };
    loadHierarchy();

    return () => {
      isCancelled = true;
    };
  }, [task?.id, task?.parent_task_id, projectId, isSubTask, dispatch]);

  const handleNavigateToTask = (taskId: string) => {
    if (projectId) {
      if (onBackClick) onBackClick();
      dispatch(setSelectedTaskId(taskId));
      dispatch(fetchTask({ taskId, projectId }));
    }
  };

  const mutedColor = themeMode === 'dark' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)';
  const linkColor = themeMode === 'dark' ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.65)';
  const separatorColor = themeMode === 'dark' ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)';

  // Build parts: [projectName, ...parentTasks]
  const parts: React.ReactNode[] = [];

  // 1. Project name — always plain muted text, no icon, no link
  if (projectName) {
    const decodedProjectName = decodeHtmlEntities(projectName);
    parts.push(
      <Tooltip key="project" title={decodedProjectName.length > 30 ? decodedProjectName : ''} trigger="hover">
        <Typography.Text
          style={{
            color: mutedColor,
            fontSize: '12px',
            fontWeight: 400,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {truncateText(decodedProjectName, 30)}
        </Typography.Text>
      </Tooltip>
    );
  }

  // 2. Parent tasks — clickable, collapse middle ancestors when depth > 3 so root and nearest parents always stay visible
  if (isSubTask && !loading) {
    const renderAncestorNode = (hierarchyTask: TaskHierarchyItem) => {
      const truncated = truncateText(hierarchyTask.name, 25);
      const showTooltip = hierarchyTask.name.length > 25;
      return (
        <Tooltip key={hierarchyTask.id} title={showTooltip ? hierarchyTask.name : ''} trigger="hover">
          <Typography.Text
            onClick={() => handleNavigateToTask(hierarchyTask.id)}
            style={{
              color: linkColor,
              fontSize: '12px',
              fontWeight: 400,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {truncated}
          </Typography.Text>
        </Tooltip>
      );
    };

    if (hierarchyPath.length > 3 && isCompactWidth) {
      const first = hierarchyPath[0];
      const middle = hierarchyPath.slice(1, -2);
      const tail = hierarchyPath.slice(-2);
      const hiddenPathTooltip = middle.map(item => item.name).join(' / ');

      parts.push(renderAncestorNode(first));
      parts.push(
        <Tooltip key="collapsed-ancestors" title={hiddenPathTooltip} trigger="hover">
          <Typography.Text
            style={{
              color: mutedColor,
              fontSize: '12px',
              fontWeight: 400,
              whiteSpace: 'nowrap',
              flexShrink: 0,
              cursor: 'default',
            }}
          >
            …
          </Typography.Text>
        </Tooltip>
      );
      tail.forEach(item => parts.push(renderAncestorNode(item)));
    } else {
      hierarchyPath.forEach(hierarchyTask => parts.push(renderAncestorNode(hierarchyTask)));
    }
  }

  if (parts.length === 0) return null;

  // Render parts joined by " / " separator — wraps between whole crumbs without breaking words
  return (
    <div ref={containerRef} className="task-hierarchy-breadcrumb">
      {loading ? (
        <Typography.Text style={{ color: mutedColor, fontSize: '12px' }}>
          {t('taskHeader.loadingHierarchy', 'Loading...')}
        </Typography.Text>
      ) : (
        <div
          className="task-hierarchy-breadcrumb-track"
          style={{
            display: 'flex',
            alignItems: 'center',
            columnGap: 4,
            rowGap: 2,
            flexWrap: 'wrap',
            maxWidth: '100%',
          }}
        >
          {parts.map((part, index) => (
            <React.Fragment key={index}>
              {index > 0 && (
                <Typography.Text
                  style={{
                    color: separatorColor,
                    fontSize: '12px',
                    userSelect: 'none',
                    flexShrink: 0,
                  }}
                >
                  /
                </Typography.Text>
              )}
              {part}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};

export default TaskHierarchyBreadcrumb;