import React, { useEffect, useMemo, useState } from 'react';
import { Button, Card, Drawer, Flex, Switch, Table, Typography, DownloadOutlined, PaperClipOutlined, theme } from '@/shared/antd-imports';
import type { TableColumnsType } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMessage } from '@/hooks/useMessage';
import { useGetTasksQuery, useGetThreadsQuery, usePostCommentMutation } from '@/store/api-v2';
import { useClientAccess } from '@/hooks/useClientAccess';
import { useFormatters } from '@/hooks/useFormatters';
import { useFileAccess } from '@/hooks/useFileActions';
import { CommentComposer, EmptyState, FilterButton, MessageList, QueryState, RichTextView, StatusTag, UnavailableBanner } from '@/components/v2';
import type { FilterGroup } from '@/components/v2';
import type { ClientProjectV2, ClientTaskV2, TaskStatus } from '@/types/v2';
import { decodeHtmlEntities } from '@/utils/html-entities';
import './tasks-tab.css';

const TASK_STATUS_OPTIONS: Array<{ value: TaskStatus; key: string; defaultLabel: string }> = [
  { value: 'not_started', key: 'status.task.not_started', defaultLabel: 'Not started' },
  { value: 'in_progress', key: 'status.task.in_progress', defaultLabel: 'In progress' },
  { value: 'done', key: 'status.task.done', defaultLabel: 'Done' },
  { value: 'cancelled', key: 'status.task.cancelled', defaultLabel: 'Cancelled' },
];

/** Read-only table of the tasks the team shared, with a detail drawer. `?task=` opens one. */
export const TasksTab: React.FC<{ project: ClientProjectV2 }> = ({ project }) => {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const [searchParams, setSearchParams] = useSearchParams();
  const wanted = searchParams.get('task');
  const query = useGetTasksQuery(project.id);
  const { date } = useFormatters();
  const [openId, setOpenId] = useState<string | null>(wanted);
  const [showCancelled, setShowCancelled] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);

  useEffect(() => {
    if (wanted) setOpenId(wanted);
  }, [wanted]);

  const tasks = useMemo(() => query.data ?? [], [query.data]);
  const open = tasks.find(task => task.id === openId);
  const missing = Boolean(wanted) && query.isSuccess && !tasks.some(task => task.id === wanted);

  const visibleTasks = useMemo(() => {
    const allowCancelled = showCancelled || statusFilter.includes('cancelled');
    return tasks.filter(task => {
      if (task.status === 'cancelled' && !allowCancelled) return false;
      if (statusFilter.length > 0 && !statusFilter.includes(task.status)) return false;
      return true;
    });
  }, [tasks, showCancelled, statusFilter]);

  const filterGroups: FilterGroup[] = useMemo(
    () => [
      {
        key: 'status',
        label: t('tasks.status', { defaultValue: 'Status' }),
        options: TASK_STATUS_OPTIONS.map(option => ({
          value: option.value,
          label: t(option.key, { defaultValue: option.defaultLabel }),
        })),
        value: statusFilter,
        onChange: setStatusFilter,
      },
    ],
    [t, statusFilter]
  );

  const close = () => {
    setOpenId(null);
    if (searchParams.has('task')) {
      const next = new URLSearchParams(searchParams);
      next.delete('task');
      setSearchParams(next, { replace: true });
    }
  };

  const columns: TableColumnsType<ClientTaskV2> = [
    {
      title: t('tasks.task', { defaultValue: 'Task' }),
      dataIndex: 'title',
      render: (title: string, task) => (
        <Button
          type="link"
          className="cp-tasks-link"
          style={{ padding: 0, fontWeight: 600, height: 'auto', whiteSpace: 'normal', textAlign: 'start' }}
          onClick={() => setOpenId(task.id)}
        >
          {decodeHtmlEntities(title)}
        </Button>
      ),
    },
    {
      title: t('tasks.status', { defaultValue: 'Status' }),
      dataIndex: 'status',
      render: (status: string) => <StatusTag kind="task" status={status} />,
    },
    {
      title: t('tasks.due', { defaultValue: 'Due' }),
      dataIndex: 'due_date',
      responsive: ['sm'],
      render: (value: string | null) => (value ? date(value) : '—'),
    },
    {
      title: t('tasks.about', { defaultValue: 'About' }),
      dataIndex: 'description',
      responsive: ['lg'],
      render: (value: string) => <Typography.Text type="secondary">{value}</Typography.Text>,
    },
  ];

  const isDark = token.colorBgContainer === '#1f1f1f';
  const containerStyle = isDark
    ? ({
        '--cp-tasks-link': '#69b1ff',
        '--cp-tasks-tag-processing': '#69b1ff',
        '--cp-tasks-tag-green': '#95de64',
      } as React.CSSProperties)
    : undefined;

  return (
    <div className="cp-tasks-container" style={containerStyle}>
      <QueryState {...query} refetch={query.refetch}>
        {missing && <UnavailableBanner what="task" />}
        {tasks.length === 0 ? (
          <EmptyState
            title={t('tasks.none', { defaultValue: 'No tasks are shared with you yet.' })}
            description={t('tasks.noneHelp', { defaultValue: 'Your team shares the ones that matter to you.' })}
          />
        ) : (
          <>
            <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ marginBottom: token.marginSM }}>
              <Flex align="center" gap={8}>
                <Switch
                  id="tasks-show-cancelled"
                  className="cp-tasks-focusable"
                  size="small"
                  checked={showCancelled}
                  onChange={setShowCancelled}
                  aria-label={t('tasks.showCancelled', { defaultValue: 'Show cancelled' })}
                />
                <label htmlFor="tasks-show-cancelled" style={{ cursor: 'pointer', color: token.colorText }}>
                  {t('tasks.showCancelled', { defaultValue: 'Show cancelled' })}
                </label>
              </Flex>
              <FilterButton groups={filterGroups} onClear={() => setStatusFilter([])} />
            </Flex>
            {visibleTasks.length === 0 ? (
              <EmptyState title={t('tasks.noneMatching', { defaultValue: 'No tasks match your filters.' })} />
            ) : (
              <Card styles={{ body: { padding: 0 } }}>
                <Table<ClientTaskV2> rowKey="id" columns={columns} dataSource={visibleTasks} pagination={false} />
              </Card>
            )}
            <Typography.Paragraph type="secondary" style={{ marginTop: 10, fontSize: 12 }}>
              {t('tasks.readOnly', { defaultValue: 'You see the tasks your team chose to share. You cannot edit them.' })}
            </Typography.Paragraph>
          </>
        )}
        <TaskDrawer task={open} projectId={project.id} onClose={close} />
      </QueryState>
    </div>
  );
};

const TaskDrawer = ({ task, projectId, onClose }: { task: ClientTaskV2 | undefined; projectId: string; onClose: () => void }) => {
  const { t } = useTranslation();
  const message = useMessage();
  const { token } = theme.useToken();
  const { can } = useClientAccess();
  const { date } = useFormatters();
  const { openFile } = useFileAccess();
  const { data: threads } = useGetThreadsQuery({ projectId });
  const [postComment] = usePostCommentMutation();

  const thread = task ? threads?.find(x => x.context.type === 'task' && x.context.ref_id === task.id) : undefined;

  const send = async (text: string) => {
    if (!task) return;
    try {
      await postComment({ project_id: projectId, context: { type: 'task', ref_id: task.id }, text }).unwrap();
      void message.success(t('discussions.posted', { defaultValue: 'Comment posted. Your team is notified.' }));
    } catch (error) {
      void message.error(t('discussions.postFailed', { defaultValue: 'We could not post your comment. Please try again.' }));
      throw error;
    }
  };

  return (
    <Drawer
      open={Boolean(task)}
      onClose={onClose}
      width={460}
      title={decodeHtmlEntities(task?.title)}
      destroyOnClose
    >
      {task && (
        <>
          <Flex gap={8} align="center" style={{ marginBottom: 12 }}>
            <StatusTag kind="task" status={task.status} />
            {task.due_date && (
              <Typography.Text type="secondary">
                {t('tasks.dueOn', { date: date(task.due_date), defaultValue: 'Due {{date}}' })}
              </Typography.Text>
            )}
          </Flex>
          <div style={{ lineHeight: 1.6, marginBottom: 12 }}>
            <RichTextView value={task.description} />
          </div>

          {task.attachments.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <Typography.Text type="secondary" strong style={{ fontSize: token.fontSizeSM }}>
                {t('tasks.attachmentsLabel', { defaultValue: 'ATTACHMENTS' })}
              </Typography.Text>
              {task.attachments.map(file => (
                <Flex key={file.id} align="center" gap={8} style={{ padding: '6px 0' }}>
                  <PaperClipOutlined aria-hidden />
                  <span style={{ flex: 1 }}>
                    {file.name} <Typography.Text type="secondary">v{file.version}</Typography.Text>
                  </span>
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    aria-label={`${t('files.download', { defaultValue: 'Download' })} ${file.name}`}
                    onClick={() => void openFile(file, 'download', file.version)}
                  />
                </Flex>
              ))}
            </div>
          )}

          <Typography.Text type="secondary" strong style={{ fontSize: token.fontSizeSM }}>
            {t('tasks.comments', { defaultValue: 'COMMENTS' })}
          </Typography.Text>
          <div style={{ marginTop: 8 }}>
            <MessageList messages={thread?.messages ?? []} emptyText={t('tasks.noCommentsYet', { defaultValue: 'No comments yet.' })} />
          </div>
          <CommentComposer
            canComment={can.comment}
            placeholder={t('tasks.addComment', { defaultValue: 'Add a comment…' })}
            lockedText={t('locked.comment', { defaultValue: "Client Viewers can't comment." })}
            onSend={send}
          />
        </>
      )}
    </Drawer>
  );
};
