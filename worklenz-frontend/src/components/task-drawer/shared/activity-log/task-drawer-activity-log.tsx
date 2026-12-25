import { Typography, Flex, Button, Popover } from '@/shared/antd-imports';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  IActivityLog,
  IActivityLogAttributeTypes,
  IActivityLogsLabel,
  IActivityLogsResponse,
} from '@/types/tasks/task-activity-logs-get-request';
import { taskActivityLogsApiService } from '@/api/tasks/task-activity-logs.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import logger from '@/utils/errorLogger';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAuthService } from '@/hooks/useAuth';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { stripHtmlTags } from '@/utils/sanitizeInput';
import {
  ActivityChange,
  ActivityLogSkeleton,
  ActivityMarker,
  ActivityRow,
  ActivitySource,
  ActivityValue,
  truncateActivityText,
} from './activity-log-parts';

interface TaskDrawerActivityLogProps {
  refreshTrigger?: number;
  isActive?: boolean;
}

const TaskDrawerActivityLog = ({ refreshTrigger = 0, isActive = true }: TaskDrawerActivityLogProps) => {
  const dispatch = useAppDispatch();
  const [activityLogs, setActivityLogs] = useState<IActivityLogsResponse>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);
  const { selectedTaskId, taskFormViewModel, lastDeletedTaskId } = useAppSelector(state => state.taskDrawerReducer);
  const { mode: themeMode } = useAppSelector(state => state.themeReducer);
  const { socket } = useSocket();
  const selectedTaskIdRef = useRef(selectedTaskId);
  selectedTaskIdRef.current = selectedTaskId;
  const lastDeletedTaskIdRef = useRef(lastDeletedTaskId);
  lastDeletedTaskIdRef.current = lastDeletedTaskId;
  const hasLoadedRef = useRef(false);
  // Monotonic request id so an older overlapping refresh cannot overwrite a newer one.
  const activityLogRequestIdRef = useRef(0);
  const { t, i18n } = useTranslation('task-drawer/task-drawer');
  const currentSession = useAuthService().getCurrentSession();
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');

  const fetchActivityLogs = useCallback(async (options?: { silent?: boolean }) => {
    if (!selectedTaskId || selectedTaskId === lastDeletedTaskId) return;
    const requestedTaskId = selectedTaskId;
    const requestId = ++activityLogRequestIdRef.current;
    const silent = options?.silent && hasLoadedRef.current;
    if (!silent) setLoading(true);
    try {
      const res = await taskActivityLogsApiService.getActivityLogsByTaskId(requestedTaskId);
      if (
        requestId !== activityLogRequestIdRef.current ||
        selectedTaskIdRef.current !== requestedTaskId ||
        lastDeletedTaskIdRef.current === requestedTaskId
      ) {
        return;
      }
      if (res.done) {
        setActivityLogs(res.body);
        hasLoadedRef.current = true;
      }
    } catch (error) {
      logger.error('Error fetching activity logs', error);
    } finally {
      if (
        requestId === activityLogRequestIdRef.current &&
        selectedTaskIdRef.current === requestedTaskId &&
        !silent
      ) {
        setLoading(false);
      }
    }
  }, [selectedTaskId, lastDeletedTaskId]);

  useEffect(() => {
    hasLoadedRef.current = false;
    fetchActivityLogs();
  }, [selectedTaskId, taskFormViewModel, fetchActivityLogs]);

  // Local time-log create/edit/delete bumps this from the drawer parent.
  useEffect(() => {
    if (refreshTrigger > 0) {
      void fetchActivityLogs({ silent: true });
    }
  }, [refreshTrigger, fetchActivityLogs]);

  // Catch updates that landed while this tab was hidden.
  useEffect(() => {
    if (isActive) {
      void fetchActivityLogs({ silent: true });
    }
  }, [isActive, fetchActivityLogs]);

  useEffect(() => {
    if (!socket || !selectedTaskId) return;

    const matchesSelectedTask = (taskId?: string | null) =>
      !!taskId && taskId === selectedTaskIdRef.current;

    const handleTimeLogUpdated = (data: { task_id?: string } | null) => {
      if (matchesSelectedTask(data?.task_id)) {
        void fetchActivityLogs({ silent: true });
      }
    };

    const handleTimerStop = (data: unknown) => {
      try {
        const parsed = typeof data === 'string' ? JSON.parse(data) : data;
        const payload = parsed as {
          task_id?: string;
          id?: string;
          discarded?: boolean;
          over_limit?: boolean;
        } | null;
        if (!payload || payload.discarded || payload.over_limit) return;
        const taskId = payload.task_id || payload.id;
        if (matchesSelectedTask(taskId)) {
          void fetchActivityLogs({ silent: true });
        }
      } catch (error) {
        logger.error('Error handling timer stop for activity log', error);
      }
    };

    const handleCommentsUpdated = (data: string | { task_id?: string }) => {
      const taskId = typeof data === 'string' ? data : data?.task_id;
      if (matchesSelectedTask(taskId)) {
        void fetchActivityLogs({ silent: true });
      }
    };

    socket.on(SocketEvents.TASK_TIME_LOG_UPDATED.toString(), handleTimeLogUpdated);
    socket.on(SocketEvents.TASK_TIMER_STOP.toString(), handleTimerStop);
    socket.on(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);

    return () => {
      socket.off(SocketEvents.TASK_TIME_LOG_UPDATED.toString(), handleTimeLogUpdated);
      socket.off(SocketEvents.TASK_TIMER_STOP.toString(), handleTimerStop);
      socket.off(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);
    };
  }, [socket, selectedTaskId, fetchActivityLogs]);

  const renderAttributeType = (activity: IActivityLog) => {
    const none = t('taskActivityLogTab.none', { defaultValue: 'None' });
    const weightLabel = t('taskActivityLogTab.weight', { defaultValue: 'Weight' });
    const colorFor = (item?: IActivityLogsLabel) =>
      (themeMode === 'dark' ? item?.color_code_dark || item?.color_code : item?.color_code) || undefined;
    // Plain text value with an optional dot. The tooltip is always on when `alwaysTooltip` (project,
    // time log) and otherwise only when the text was truncated.
    const renderTextValue = (text?: string | null, alwaysTooltip = false, dotColor?: string) => {
      const shown = truncateActivityText(text);
      const isTruncated = !!text && shown !== stripHtmlTags(text);
      return (
        <ActivityValue
          dotColor={dotColor}
          label={shown || none}
          fullText={alwaysTooltip || isTruncated ? stripHtmlTags(text || '') || none : undefined}
        />
      );
    };
    // Status, priority, phase and label values carry the color from the API data.
    const renderDotValue = (item?: IActivityLogsLabel) => renderTextValue(item?.name, false, colorFor(item));

    // API replaces underscores with spaces (e.g. time_log -> "time log").
    switch (activity.attribute_type?.toLowerCase().replace(/[\s_]+/g, '_')) {
      case IActivityLogAttributeTypes.ASSIGNEES: {
        const isAdd = activity.log_type === 'create' || activity.log_type === 'assign';
        return (
          <>
            {' '}
            <ActivityMarker
              kind={isAdd ? 'add' : 'remove'}
              label={
                isAdd
                  ? t('taskActivityLogTab.add', { defaultValue: 'ADD' })
                  : t('taskActivityLogTab.remove', { defaultValue: 'REMOVE' })
              }
            />
            <ActivityValue
              avatar={{ url: activity.assigned_user?.avatar_url, name: activity.assigned_user?.name }}
              label={truncateActivityText(activity.assigned_user?.name)}
            />
          </>
        );
      }

      case IActivityLogAttributeTypes.LABEL: {
        const isAdd = activity.log_type === 'create';
        return (
          <>
            {' '}
            <ActivityMarker
              kind={isAdd ? 'add' : 'remove'}
              label={
                isAdd
                  ? t('taskActivityLogTab.add', { defaultValue: 'ADD' })
                  : t('taskActivityLogTab.remove', { defaultValue: 'REMOVE' })
              }
            />
            {renderDotValue(activity.label_data)}
          </>
        );
      }

      case IActivityLogAttributeTypes.STATUS:
        return (
          <>
            <ActivityChange
              previous={renderDotValue(activity.previous_status)}
              next={renderDotValue(activity.next_status)}
            />
            {activity.source && <ActivitySource source={activity.source} />}
          </>
        );

      case IActivityLogAttributeTypes.PRIORITY:
        return (
          <ActivityChange
            previous={renderDotValue(activity.previous_priority)}
            next={renderDotValue(activity.next_priority)}
          />
        );

      case IActivityLogAttributeTypes.PHASE:
        return (
          <ActivityChange
            previous={renderDotValue(activity.previous_phase)}
            next={renderDotValue(activity.next_phase)}
          />
        );

      case IActivityLogAttributeTypes.PROJECT:
        return (
          <ActivityChange
            previous={renderTextValue(activity.previous, true)}
            next={renderTextValue(activity.current, true)}
          />
        );

      case IActivityLogAttributeTypes.PROGRESS:
        return (
          <ActivityChange
            previous={<ActivityValue label={`${activity.previous || '0'}%`} />}
            next={<ActivityValue label={`${activity.current || '0'}%`} />}
          />
        );

      case IActivityLogAttributeTypes.WEIGHT:
        return (
          <ActivityChange
            previous={
              <ActivityValue label={`${weightLabel}: ${activity.previous || '100'}`} />
            }
            next={<ActivityValue label={`${weightLabel}: ${activity.current || '100'}`} />}
          />
        );

      case IActivityLogAttributeTypes.TIME_LOG: {
        const isMove = activity.source === 'moved_to' || activity.source === 'moved_from';
        const previousLabel =
          isMove && activity.source === 'moved_from'
            ? activity.previous
              ? t('taskActivityLogTab.movedFrom', {
                  defaultValue: 'From {{location}}',
                  location: activity.previous,
                })
              : t('taskActivityLogTab.movedFromRestricted', {
                  defaultValue: 'From another project',
                })
            : activity.previous;
        const currentLabel =
          isMove && activity.source === 'moved_to'
            ? activity.current
              ? t('taskActivityLogTab.movedTo', {
                  defaultValue: 'To {{location}}',
                  location: activity.current,
                })
              : t('taskActivityLogTab.movedToRestricted', {
                  defaultValue: 'To another project',
                })
            : activity.current;
        // Moves keep a warning accent (a dot, never color alone: the text reads From/To).
        const accent = isMove ? 'var(--wl-warning-text)' : undefined;

        return (
          <ActivityChange
            previous={renderTextValue(previousLabel, true, accent)}
            next={renderTextValue(currentLabel, true, accent)}
          />
        );
      }

      default:
        return (
          <ActivityChange
            previous={renderTextValue(activity.previous)}
            next={renderTextValue(activity.current)}
          />
        );
    }
  };


  const getLocalizedAttribute = (rawAttribute?: string): string => {
    if (!rawAttribute) return '';
    const normalized = rawAttribute.toLowerCase().replace(/[\s_]+/g, '_');
    switch (normalized) {
      case 'status':
        return t('taskActivityLogTab.attributes.status', { defaultValue: 'status' });
      case 'priority':
        return t('taskActivityLogTab.attributes.priority', { defaultValue: 'priority' });
      case 'phase':
        return t('taskActivityLogTab.attributes.phase', { defaultValue: 'phase' });
      case 'progress':
        return t('taskActivityLogTab.attributes.progress', { defaultValue: 'progress' });
      case 'weight':
        return t('taskActivityLogTab.attributes.weight', { defaultValue: 'weight' });
      case 'name':
        return t('taskActivityLogTab.attributes.name', { defaultValue: 'name' });
      case 'start_date':
        return t('taskActivityLogTab.attributes.startDate', { defaultValue: 'start date' });
      case 'end_date':
        return t('taskActivityLogTab.attributes.endDate', { defaultValue: 'due date' });
      case 'estimation':
        return t('taskActivityLogTab.attributes.estimation', { defaultValue: 'time estimation' });
      case 'label':
        return t('taskActivityLogTab.attributes.label', { defaultValue: 'label' });
      case 'description':
        return t('taskActivityLogTab.attributes.description', { defaultValue: 'description' });
      case 'attachment':
        return t('taskActivityLogTab.attributes.attachment', { defaultValue: 'attachment' });
      case 'comment':
        return t('taskActivityLogTab.attributes.comment', { defaultValue: 'comment' });
      case 'time_log':
        return t('taskActivityLogTab.attributes.timeLog', { defaultValue: 'time log' });
      case 'assignee':
        return t('taskActivityLogTab.attributes.assignee', { defaultValue: 'assignee' });
      case 'project':
        return t('taskActivityLogTab.attributes.project', { defaultValue: 'project' });
      case 'archive':
        return t('taskActivityLogTab.attributes.archive', { defaultValue: 'archive' });
      case 'checklist':
        return t('taskActivityLogTab.attributes.checklist', { defaultValue: 'checklist' });
      case 'checklist_item':
        return t('taskActivityLogTab.attributes.checklistItem', { defaultValue: 'checklist item' });
      default:
        return rawAttribute;
    }
  };

  // Compact action text: "updated the status" (the trailing period is no longer rendered).
  const renderActivityAction = (activity: IActivityLog) => {
    const attribute = getLocalizedAttribute(activity.attribute_type);
    const logType = activity.log_type?.toLowerCase();
    const normalizedAttribute = activity.attribute_type?.toLowerCase().replace(/[\s_]+/g, '_');
    const isTimeLogMove =
      normalizedAttribute === 'time_log' &&
      (activity.source === 'moved_to' || activity.source === 'moved_from');

    let prefix = activity.log_text || '';
    if (isTimeLogMove) {
      prefix = t('taskActivityLogTab.movedThe', { defaultValue: 'moved the ' });
    } else if (logType === 'update') {
      prefix = t('taskActivityLogTab.updatedThe', { defaultValue: 'updated the ' });
    } else if (logType === 'create' || logType === 'assign') {
      prefix = t('taskActivityLogTab.addedA', { defaultValue: 'added ' });
    } else if (logType === 'delete' || logType === 'unassign') {
      prefix = t('taskActivityLogTab.removedA', { defaultValue: 'removed ' });
    }

    return `${prefix}${attribute}`.trim();
  };

  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const allLogs = activityLogs.logs || [];
  const visibleLogs = hasBusinessAccess
    ? allLogs
    : allLogs.filter(log => {
        if (!log.created_at) return true;
        return new Date(log.created_at).getTime() >= ninetyDaysAgo;
      });
  const lockedCount = hasBusinessAccess ? 0 : allLogs.length - visibleLogs.length;

  return loading ? (
    <ActivityLogSkeleton />
  ) : (
    <>
      <ol className="wl-activity" role="list" aria-label={t('taskActivityLogTab.title', { defaultValue: 'Activity Log' })}>
        {visibleLogs.map((activity, index) => (
          <ActivityRow
            key={`${activity.created_at ?? 'log'}-${index}`}
            actorName={activity.done_by?.name}
            actorAvatarUrl={activity.done_by?.avatar_url}
            action={renderActivityAction(activity)}
            createdAt={activity.created_at}
            language={i18n.language}
          >
            {renderAttributeType(activity)}
          </ActivityRow>
        ))}
        <ActivityRow
          actorName={activityLogs.name}
          actorAvatarUrl={activityLogs.avatar_url}
          action={t('taskActivityLogTab.createdTask', { defaultValue: 'created the task.' }).replace(/[.\u3002]$/, '')}
          createdAt={activityLogs.created_at}
          language={i18n.language}
        />
      </ol>
      {lockedCount > 0 && (
        <Flex className="wl-activity-locked" gap={8} align="center" justify="space-between">
          <Typography.Text className="wl-activity-locked-text" type="secondary">
            {t('taskActivityLogTab.historyLockedBoundary', {
              defaultValue: 'Activity history is limited to the last 90 days on this plan',
            })}
          </Typography.Text>
          <Popover
            trigger="click"
            open={isHistoryPopoverOpen}
            onOpenChange={open => {
              setIsHistoryPopoverOpen(open);
              if (isAppSumoUser) {
                trackAppSumoEvent(
                  open ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                  { feature: 'task_activity_history' }
                );
              }
            }}
            title={t('taskActivityLogTab.historyLockedTitle', {
              defaultValue: 'Activity History Locked',
            })}
            content={
              <Flex vertical gap={12} style={{ maxWidth: 280 }}>
                <Typography.Text>
                  {t('taskActivityLogTab.historyLockedBody', {
                    defaultValue:
                      'Task activity beyond 90 days is available on the Business plan.',
                  })}
                </Typography.Text>
                <Button
                  type="primary"
                  onClick={() => {
                    setIsHistoryPopoverOpen(false);
                    if (isAppSumoUser) {
                      trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, { feature: 'task_activity_history' });
                      trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'task_activity_history' });
                    }
                    dispatch(toggleUpgradeModal());
                  }}
                >
                  {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                </Button>
              </Flex>
            }
          >
            <Button size="small">
              {t('taskActivityLogTab.viewFullActivity', {
                defaultValue: 'View activity history',
              })}
            </Button>
          </Popover>
        </Flex>
      )}
    </>
  );
};

export default TaskDrawerActivityLog;
