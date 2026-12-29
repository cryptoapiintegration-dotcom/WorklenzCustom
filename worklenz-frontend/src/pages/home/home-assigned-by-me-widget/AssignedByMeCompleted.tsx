import React, { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Table, Typography, theme, type TableProps } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useGetCompletedAssignedByMeQuery } from '@/api/home-page/home-page.api.service';
import type { ICompletedAssignedByMeTask } from '@/types/home/completed-tasks.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { TaskAssignees } from '../home-widgets/TaskAssignees';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { MAX_ROWS, useRowsViewport } from '../home-widgets/useRowsViewport';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';
import { CompletedByCell, CompletedTime } from '../completed-by-me/CompletedTaskCells';

const MIN_ROWS = 3;
const TABLE_ROW_HEIGHT = 45;
const TABLE_HEADER_HEIGHT = 29;
// In pixels: a percentage gets too narrow for the heading's word in some locales.
const COMPLETED_COLUMN_WIDTH = 128;
const LIST_ROW_HEIGHT = 90;
const MY_TASKS_COMPLETED_PATH = '/worklenz/home/my-tasks?filter=assigned-by-me&tab=completed';

/** The "Recently completed" tab of the "Assigned by me" widget: a table when wide, else a list. */
export const AssignedByMeCompleted: React.FC<{ isWide: boolean }> = ({ isWide }) => {
  const { t } = useTranslation('home');
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const openTask = useOpenHomeTask();
  const isDarkMode = useAppSelector(state => state.themeReducer.mode) === 'dark';

  const { data, isLoading, isError, refetch } = useGetCompletedAssignedByMeQuery(
    { index: 1, size: MAX_ROWS },
    { refetchOnMountOrArgChange: 30 }
  );
  const tasks = useMemo(() => data?.body?.tasks ?? [], [data?.body?.tasks]);
  const total = data?.body?.total ?? 0;

  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewportLimits = useRowsViewport(scrollerRef, tasks.length, {
    rowSelector: isWide ? 'tbody > tr.ant-table-row' : '.home-widget-row',
    headerSelector: isWide ? 'thead' : undefined,
    minRows: MIN_ROWS,
    fallbackRowHeight: isWide ? TABLE_ROW_HEIGHT : LIST_ROW_HEIGHT,
    fallbackHeaderHeight: TABLE_HEADER_HEIGHT,
  });

  const columns = useMemo<TableProps<ICompletedAssignedByMeTask>['columns']>(
    () => [
      {
        key: 'name',
        title: t('tasks.name', { defaultValue: 'Task Name' }),
        width: '28%',
        render: (_, record) => (
          <button
            type="button"
            onClick={() => openTask(record.id, record.project_id)}
            style={{
              display: 'block',
              width: '100%',
              padding: 0,
              border: 'none',
              background: 'transparent',
              textAlign: 'start',
              cursor: 'pointer',
              color: token.colorText,
            }}
          >
            <Typography.Text ellipsis style={{ display: 'block' }}>
              {decodeHtmlEntities(record.name)}
            </Typography.Text>
          </button>
        ),
      },
      {
        key: 'assignee',
        title: t('myTasksView.columnAssignee', { defaultValue: 'Assignee' }),
        width: '20%',
        render: (_, record) => <TaskAssignees members={record.assignees} isDarkMode={isDarkMode} />,
      },
      {
        key: 'project',
        title: t('tasks.project', { defaultValue: 'Project' }),
        width: '18%',
        render: (_, record) => (
          <Typography.Paragraph
            ellipsis={{ rows: 1, tooltip: false }}
            onClick={() =>
              navigate(
                `/worklenz/projects/${record.project_id}?tab=tasks-list&pinned_tab=tasks-list`
              )
            }
            style={{ margin: 0, cursor: 'pointer' }}
          >
            <Badge color={record.project_color || 'blue'} style={{ marginInlineEnd: 4 }} />
            {decodeHtmlEntities(record.project_name)}
          </Typography.Paragraph>
        ),
      },
      {
        key: 'completedBy',
        title: t('completedByMe.columnCompletedBy', { defaultValue: 'Completed by' }),
        width: '20%',
        render: (_, record) => (
          <CompletedByCell member={record.completed_by} isDarkMode={isDarkMode} />
        ),
      },
      {
        key: 'completedAt',
        title: t('completedByMe.columnCompleted', { defaultValue: 'Completed' }),
        width: COMPLETED_COLUMN_WIDTH,
        render: (_, record) => <CompletedTime completedAt={record.completed_at} />,
      },
    ],
    [t, token, openTask, navigate, isDarkMode]
  );

  if (isLoading) return <WidgetLoading />;
  if (!data) return isError ? <WidgetError onRetry={refetch} /> : null;
  if (tasks.length === 0) {
    return (
      <WidgetEmpty
        text={t('completedByMe.empty', {
          defaultValue: 'No tasks you assigned to others were completed in the last 14 days.',
        })}
      />
    );
  }

  return (
    <div
      className="task-list-card"
      style={{ '--sticky-header-bg': token.colorBgContainer } as React.CSSProperties}
    >
      <div
        ref={scrollerRef}
        {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}
        style={{
          maxHeight: viewportLimits?.max,
          minHeight: viewportLimits?.min,
          overflowY: 'auto',
          overflowX: 'hidden',
          position: 'relative',
        }}
      >
        {isWide ? (
          <Table
            dataSource={tasks}
            rowKey="id"
            columns={columns}
            size="middle"
            rowClassName={() => 'custom-row-height'}
            pagination={false}
            tableLayout="fixed"
          />
        ) : (
          tasks.map(task => {
            const open = () => openTask(task.id, task.project_id);
            return (
              <button key={task.id} type="button" className="home-widget-row" onClick={open}>
                <span
                  aria-hidden
                  style={{
                    width: 8,
                    height: 8,
                    marginTop: 6,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: task.project_color || token.colorTextQuaternary,
                  }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <Typography.Text
                    ellipsis
                    style={{ display: 'block', fontSize: 13, fontWeight: 500 }}
                  >
                    {decodeHtmlEntities(task.name)}
                  </Typography.Text>
                  <Typography.Text
                    ellipsis
                    style={{ display: 'block', fontSize: 12, color: token.colorTextSecondary }}
                  >
                    {decodeHtmlEntities(task.project_name)}
                  </Typography.Text>
                  {/* The time shares this line, or takes its own, so it never narrows the name. */}
                  <span
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      columnGap: 8,
                      marginTop: 4,
                    }}
                  >
                    <TaskAssignees
                      members={task.assignees}
                      isDarkMode={isDarkMode}
                      onClick={open}
                    />
                    <span style={{ marginInlineStart: 'auto' }}>
                      <CompletedTime completedAt={task.completed_at} />
                    </span>
                  </span>
                  {task.completed_by && (
                    <Typography.Text
                      ellipsis
                      style={{
                        display: 'block',
                        marginTop: 2,
                        fontSize: 12,
                        color: token.colorTextSecondary,
                      }}
                    >
                      {t('completedByMe.completedByName', {
                        name: task.completed_by.name,
                        defaultValue: 'Completed by {{name}}',
                      })}
                    </Typography.Text>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>
      <div
        {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}
        style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}
      >
        <Button type="link" size="small" onClick={() => navigate(MY_TASKS_COMPLETED_PATH)}>
          {t('completedByMe.viewAll', {
            total,
            defaultValue: 'View all completed tasks ({{total}})',
          })}
        </Button>
      </div>
    </div>
  );
};
