import { Key, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import dayjs, { Dayjs } from 'dayjs';

import {
  Alert,
  Button,
  DatePicker,
  Flex,
  Select,
  Table,
  Tag,
  theme,
  Typography,
} from '@/shared/antd-imports';
import {
  useGetAttendanceQuery,
  useGetCurrentWorkdayQuery,
} from '@/api/workday/workday.api.service';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { formatElapsed } from '@/features/workday/workday-format';
import { useRefetchOnFocus } from '@/features/workday/useRefetchOnFocus';
import { useAuthService } from '@/hooks/useAuth';
import { useDocumentTitle } from '@/hooks/useDoumentTItle';
import { IWorkdayEmployee } from '@/types/workday/workday.types';
import {
  DATE_PRESET_FORMAT,
  formatResolvedRange,
  REPORTING_DATE_PRESET_LABELS,
  REPORTING_DATE_PRESETS,
  ReportingCustomRange,
  ReportingDatePreset,
  resolveReportingDateRange,
} from '@/utils/date-presets';
import { isSessionGuest } from '@/utils/guest-session';
import EmployeeWorkdayDetails from './EmployeeWorkdayDetails';
import { useWorkdayDateTime } from './useWorkdayDateTime';

/** Matches the server's limit. */
const MAX_RANGE_DAYS = 366;
const POLLING_INTERVAL_MS = 60_000;

// "All time" is left out: the server only answers bounded ranges.
const PRESETS = REPORTING_DATE_PRESETS.filter(preset => preset !== 'all_time');

const AttendanceView = ({ teamId }: { teamId: string }) => {
  const { t } = useTranslation('attendance');
  const { t: tPreset } = useTranslation('time-report');
  const { token } = theme.useToken();
  // `type="secondary"` is below 4.5:1 on the table header and rows; this token is the readable muted one.
  const mutedText = { color: token.colorTextSecondary };
  const [datePreset, setDatePreset] = useState<ReportingDatePreset>('this_week');
  const [customRange, setCustomRange] = useState<ReportingCustomRange>(null);
  const [expandedKeys, setExpandedKeys] = useState<readonly Key[] | null>(null);

  // Its `today` is the viewer's profile-zone day, so presets do not depend on the device clock.
  const workday = useGetCurrentWorkdayQuery(teamId);
  const today = workday.data?.today;
  const range = today ? resolveReportingDateRange({ datePreset, customRange }, dayjs(today)) : null;

  const attendance = useGetAttendanceQuery(
    {
      teamId,
      from: range?.from ?? '',
      to: range?.to ?? '',
      weekStartDay: dayjs(today).startOf('week').day(),
    },
    { skip: !range, pollingInterval: POLLING_INTERVAL_MS, refetchOnMountOrArgChange: true }
  );
  useRefetchOnFocus(attendance.refetch, !!range);

  const data = attendance.currentData;
  const formatDateTime = useWorkdayDateTime(data?.timezone);
  const employees = data?.employees ?? [];
  const expandedRowKeys = expandedKeys ?? (employees.length === 1 ? [employees[0].user_id] : []);

  const hasError = attendance.isError || (workday.isError && !workday.data);
  const retry = () => (today ? attendance.refetch() : workday.refetch());

  return (
    <Flex vertical gap={16} style={{ paddingBlock: 16 }}>
      <Flex justify="space-between" align="flex-end" wrap="wrap" gap={12}>
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {t('title', { defaultValue: 'Attendance' })}
          </Typography.Title>
          {data && (
            <Typography.Text type="secondary" data-testid="attendance-timezone">
              {t('timezoneNote', {
                timezone: data.timezone,
                defaultValue: 'Days are shown in your time zone: {{timezone}}',
              })}
            </Typography.Text>
          )}
        </div>

        <Flex gap={8} wrap="wrap">
          <Select<ReportingDatePreset>
            aria-label={t('dateRange', { defaultValue: 'Date range' })}
            style={{ minWidth: 180 }}
            value={datePreset}
            onChange={setDatePreset}
            options={PRESETS.map(preset => ({
              value: preset,
              label: tPreset(REPORTING_DATE_PRESET_LABELS[preset].key, {
                defaultValue: REPORTING_DATE_PRESET_LABELS[preset].defaultValue,
              }),
            }))}
          />
          {datePreset === 'custom' && (
            <DatePicker.RangePicker
              allowClear={false}
              value={customRange ? [dayjs(customRange[0]), dayjs(customRange[1])] : null}
              onChange={values => {
                const [from, to] = values ?? [];
                if (from && to) {
                  setCustomRange([from.format(DATE_PRESET_FORMAT), to.format(DATE_PRESET_FORMAT)]);
                }
              }}
              disabledDate={(current: Dayjs, { from }) =>
                !!from && Math.abs(current.diff(from, 'day')) >= MAX_RANGE_DAYS
              }
            />
          )}
        </Flex>
      </Flex>

      {hasError && (
        <Alert
          type="error"
          showIcon
          message={t('loadError', { defaultValue: 'Could not load attendance.' })}
          action={
            <Button size="small" onClick={retry}>
              {t('retry', { defaultValue: 'Retry' })}
            </Button>
          }
        />
      )}

      {datePreset === 'custom' && !customRange && (
        <Typography.Text type="secondary">
          {t('pickRange', { defaultValue: 'Choose a start and end date.' })}
        </Typography.Text>
      )}

      <Table<IWorkdayEmployee>
        rowKey="user_id"
        size="middle"
        loading={!data && !hasError && (!today || !!range)}
        dataSource={employees}
        scroll={{ x: 'max-content' }}
        pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }}
        locale={{ emptyText: t('noEmployees', { defaultValue: 'No employees to show.' }) }}
        expandable={{
          expandedRowKeys,
          onExpandedRowsChange: setExpandedKeys,
          expandedRowRender: employee =>
            data && (
              <EmployeeWorkdayDetails
                teamId={teamId}
                userId={employee.user_id}
                from={data.from}
                to={data.to}
                timeZone={data.timezone}
                pollingInterval={POLLING_INTERVAL_MS}
              />
            ),
        }}
        columns={[
          {
            key: 'employee',
            title: t('employee', { defaultValue: 'Employee' }),
            render: (_, employee) => (
              <Flex align="center">
                <SingleAvatar
                  avatarUrl={employee.avatar_url ?? undefined}
                  name={employee.name}
                  fontSize={14}
                />
                <Typography.Text>{employee.name}</Typography.Text>
                {employee.is_removed && (
                  <Tag style={{ marginInlineStart: 8 }}>
                    {t('removed', { defaultValue: 'Removed' })}
                  </Tag>
                )}
              </Flex>
            ),
          },
          {
            key: 'status',
            title: t('status', { defaultValue: 'Status' }),
            render: (_, employee) =>
              employee.open_session_started_at ? (
                <Flex vertical align="flex-start" gap={2}>
                  <Tag color="success">{t('working', { defaultValue: 'Working' })}</Tag>
                  <Typography.Text style={{ ...mutedText, fontSize: 12 }}>
                    {t('since', {
                      time: formatDateTime(employee.open_session_started_at),
                      defaultValue: 'since {{time}}',
                    })}
                  </Typography.Text>
                </Flex>
              ) : (
                <Tag>{t('notWorking', { defaultValue: 'Not working' })}</Tag>
              ),
          },
          {
            key: 'lastClockIn',
            title: t('lastClockIn', { defaultValue: 'Last clock-in' }),
            render: (_, employee) => formatDateTime(employee.last_clock_in),
          },
          {
            key: 'lastClockOut',
            title: t('lastClockOut', { defaultValue: 'Last clock-out' }),
            render: (_, employee) => formatDateTime(employee.last_clock_out),
          },
          {
            key: 'today',
            title: t('today', { defaultValue: 'Today' }),
            align: 'right',
            render: (_, employee) => formatElapsed(employee.today_seconds),
          },
          {
            key: 'week',
            title: t('thisWeek', { defaultValue: 'This week' }),
            align: 'right',
            render: (_, employee) => formatElapsed(employee.week_seconds),
          },
          {
            key: 'range',
            title: (
              <>
                {t('selectedRange', { defaultValue: 'Selected range' })}
                {data && (
                  <Typography.Text
                    style={{ ...mutedText, display: 'block', fontSize: 12, fontWeight: 400 }}
                  >
                    {formatResolvedRange(data)}
                  </Typography.Text>
                )}
              </>
            ),
            align: 'right',
            render: (_, employee) => formatElapsed(employee.range_seconds),
          },
        ]}
      />
    </Flex>
  );
};

const AttendancePage = () => {
  const { t } = useTranslation('attendance');
  const session = useAuthService().getCurrentSession();
  useDocumentTitle(t('title', { defaultValue: 'Attendance' }));

  if (isSessionGuest(session)) return <Navigate to="/worklenz/unauthorized" replace />;
  if (!session?.team_id) return null;
  return <AttendanceView teamId={session.team_id} />;
};

export default AttendancePage;
