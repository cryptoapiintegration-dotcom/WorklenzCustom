import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Input,
  SearchOutlined,
  Table,
  theme,
  type TableProps,
} from '@/shared/antd-imports';
import PlannerMultiFilterDropdown from '@/features/schedule/PlannerMultiFilterDropdown';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useResponsive } from '@/hooks/useResponsive';
import {
  useGetCompletedAssignedByMeFilterOptionsQuery,
  useGetCompletedAssignedByMeQuery,
} from '@/api/home-page/home-page.api.service';
import type { ICompletedAssignedByMeTask } from '@/types/home/completed-tasks.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { TaskAssignees } from '../home-widgets/TaskAssignees';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { MyTasksPagination } from '../my-tasks/MyTasksPagination';
import { MyTasksTableSkeleton, type SkeletonColumn } from '../my-tasks/MyTasksTableSkeleton';
import { CompletedByCell, CompletedTime } from './CompletedTaskCells';

const SEARCH_DEBOUNCE_MS = 300;

const COLUMN_WIDTHS = {
  id: '8%',
  task: '28%',
  project: '18%',
  assignee: '17%',
  completedBy: '17%',
  completed: '12%',
};

const SKELETON_COLUMNS: SkeletonColumn[] = [
  { width: COLUMN_WIDTHS.id, shape: 'text' },
  { width: COLUMN_WIDTHS.task, shape: 'text' },
  { width: COLUMN_WIDTHS.project, shape: 'text' },
  { width: COLUMN_WIDTHS.assignee, shape: 'avatar' },
  { width: COLUMN_WIDTHS.completedBy, shape: 'avatar' },
  { width: COLUMN_WIDTHS.completed, shape: 'text' },
];

/** My Tasks > Assigned by me > Recently completed: filtered and paginated on the server. */
export const MyTasksCompletedByMe: React.FC = () => {
  const { t } = useTranslation('home');
  const { token } = theme.useToken();
  const { isDesktop } = useResponsive();
  const openTask = useOpenHomeTask();
  const isDarkMode = useAppSelector(state => state.themeReducer.mode) === 'dark';

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [search]);

  // A new filter starts from the first page. The reset happens during render, not in an effect,
  // so that no extra request goes out with the old page number.
  const filtersSignature = JSON.stringify([debouncedSearch, projectIds, assigneeIds]);
  const [previousSignature, setPreviousSignature] = useState(filtersSignature);
  if (previousSignature !== filtersSignature) {
    setPreviousSignature(filtersSignature);
    setPage(1);
  }

  const { data, currentData, isLoading, isError, refetch } = useGetCompletedAssignedByMeQuery(
    {
      index: page,
      size: pageSize,
      search: debouncedSearch || undefined,
      projects: projectIds.length ? projectIds : undefined,
      assignees: assigneeIds.length ? assigneeIds : undefined,
    },
    { refetchOnMountOrArgChange: true }
  );
  const { data: filterOptionsData } = useGetCompletedAssignedByMeFilterOptionsQuery(undefined, {
    refetchOnMountOrArgChange: true,
  });

  const tasks = useMemo(() => data?.body?.tasks ?? [], [data?.body?.tasks]);
  const total = data?.body?.total ?? 0;
  const hasError = isError && !currentData;

  // A task was reopened and the last page no longer exists.
  const totalPages = Math.max(1, Math.ceil((currentData?.body?.total ?? 0) / pageSize));
  if (currentData && page > totalPages) setPage(totalPages);

  const projectOptions = useMemo(
    () =>
      (filterOptionsData?.body?.projects ?? []).map(p => ({
        value: p.project_id,
        label: decodeHtmlEntities(p.project_name),
      })),
    [filterOptionsData?.body?.projects]
  );
  const assigneeOptions = useMemo(
    () =>
      (filterOptionsData?.body?.assignees ?? []).map(a => ({
        value: a.team_member_id,
        label: a.name || a.team_member_id,
      })),
    [filterOptionsData?.body?.assignees]
  );

  const hasFilters = search.trim() !== '' || projectIds.length > 0 || assigneeIds.length > 0;
  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setProjectIds([]);
    setAssigneeIds([]);
  };

  const columns = useMemo<TableProps<ICompletedAssignedByMeTask>['columns']>(
    () => [
      {
        key: 'id',
        title: t('myTasksView.columnId', { defaultValue: 'ID' }),
        width: COLUMN_WIDTHS.id,
        ellipsis: true,
        render: (_, record) => record.task_key || record.id.slice(-4),
      },
      {
        key: 'name',
        title: t('myTasksView.columnTask', { defaultValue: 'Task' }),
        width: COLUMN_WIDTHS.task,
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
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {decodeHtmlEntities(record.name)}
          </button>
        ),
      },
      {
        key: 'project',
        title: t('tasks.project', { defaultValue: 'Project' }),
        width: COLUMN_WIDTHS.project,
        ellipsis: true,
        render: (_, record) => (
          <>
            <span
              aria-hidden
              style={{
                display: 'inline-block',
                width: 8,
                height: 8,
                marginInlineEnd: 6,
                borderRadius: '50%',
                background: record.project_color || token.colorTextQuaternary,
              }}
            />
            {decodeHtmlEntities(record.project_name)}
          </>
        ),
      },
      {
        key: 'assignee',
        title: t('myTasksView.columnAssignee', { defaultValue: 'Assignee' }),
        width: COLUMN_WIDTHS.assignee,
        render: (_, record) => <TaskAssignees members={record.assignees} isDarkMode={isDarkMode} />,
      },
      {
        key: 'completedBy',
        title: t('completedByMe.columnCompletedBy', { defaultValue: 'Completed by' }),
        width: COLUMN_WIDTHS.completedBy,
        render: (_, record) => (
          <CompletedByCell member={record.completed_by} isDarkMode={isDarkMode} />
        ),
      },
      {
        key: 'completedAt',
        title: t('completedByMe.columnCompleted', { defaultValue: 'Completed' }),
        width: COLUMN_WIDTHS.completed,
        render: (_, record) => <CompletedTime completedAt={record.completed_at} />,
      },
    ],
    [t, token, openTask, isDarkMode]
  );

  const emptyState = (title: string, subtitle: string, action?: React.ReactNode) => (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
        textAlign: 'center',
        padding: '40px 16px',
      }}
    >
      <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
      <p style={{ color: token.colorTextSecondary, fontSize: 12, margin: 0, maxWidth: 320 }}>
        {subtitle}
      </p>
      {action}
    </div>
  );

  const renderContent = () => {
    if (hasError) {
      return emptyState(
        t('completedByMe.loadError', { defaultValue: "Couldn't load completed tasks." }),
        t('completedByMe.loadErrorHint', { defaultValue: 'Check your connection and try again.' }),
        <Button size="small" onClick={refetch}>
          {t('widgets.state.retry', { defaultValue: 'Retry' })}
        </Button>
      );
    }
    if (tasks.length === 0) {
      return hasFilters
        ? emptyState(
            t('myTasksView.emptyFilteredTitle', { defaultValue: 'No matching tasks' }),
            t('myTasksView.emptyFilteredSubtitle', {
              defaultValue: 'Try adjusting your filters or search term.',
            }),
            <Button size="small" onClick={clearFilters}>
              {t('myTasksView.clearFilters', { defaultValue: 'Clear filters' })}
            </Button>
          )
        : emptyState(
            t('completedByMe.emptyTitle', { defaultValue: 'Nothing completed recently' }),
            t('completedByMe.empty', {
              defaultValue: 'No tasks you assigned to others were completed in the last 14 days.',
            })
          );
    }
    return (
      <div
        className="my-tasks-table-card"
        style={
          {
            '--my-tasks-sticky-bg': token.colorBgContainer,
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
          } as React.CSSProperties
        }
      >
        <Table
          dataSource={tasks}
          rowKey="id"
          columns={columns}
          size="middle"
          rowClassName="custom-row-height"
          pagination={false}
          tableLayout="fixed"
        />
      </div>
    );
  };

  return (
    <>
      <div
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          marginBottom: 16,
          flexWrap: 'wrap',
          flexShrink: 0,
          padding: '10px 12px',
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: 8,
          background: token.colorBgContainer,
        }}
      >
        <PlannerMultiFilterDropdown
          label={t('myTasksView.filterProjects', { defaultValue: 'Projects' })}
          options={projectOptions}
          selected={projectIds}
          onChange={setProjectIds}
        />
        <PlannerMultiFilterDropdown
          label={t('myTasksView.columnAssignee', { defaultValue: 'Assignee' })}
          options={assigneeOptions}
          selected={assigneeIds}
          onChange={setAssigneeIds}
        />
        <Input
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          placeholder={t('myTasksView.searchPlaceholder', { defaultValue: 'Search tasks...' })}
          value={search}
          onChange={e => setSearch(e.target.value)}
          allowClear
          style={{
            width: isDesktop ? 220 : '100%',
            flex: isDesktop ? undefined : '1 1 100%',
            height: 32,
            fontSize: 12,
            borderRadius: 7,
            marginLeft: isDesktop ? 'auto' : 0,
          }}
        />
      </div>

      {isLoading ? (
        <MyTasksTableSkeleton rows={pageSize} columns={SKELETON_COLUMNS} />
      ) : (
        <div
          style={{
            borderRadius: 10,
            border: `1px solid ${token.colorBorderSecondary}`,
            overflow: 'hidden',
            background: token.colorBgContainer,
            maxHeight: 'calc(100vh - 220px)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {renderContent()}
          {!hasError && (
            <MyTasksPagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={size => {
                setPageSize(size);
                setPage(1);
              }}
            />
          )}
        </div>
      )}
    </>
  );
};
