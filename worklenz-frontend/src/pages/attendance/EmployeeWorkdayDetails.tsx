import { useTranslation } from 'react-i18next';

import { Alert, Button, Flex, Table, Typography } from '@/shared/antd-imports';
import { useGetEmployeeAttendanceQuery } from '@/api/workday/workday.api.service';
import { formatElapsed } from '@/features/workday/workday-format';
import { useRefetchOnFocus } from '@/features/workday/useRefetchOnFocus';
import { IWorkdayDayTotal, IWorkdaySession } from '@/types/workday/workday.types';
import { formatCalendarDate } from '@/utils/date-presets';
import { useWorkdayDateTime } from './useWorkdayDateTime';

interface EmployeeWorkdayDetailsProps {
  teamId: string;
  userId: string;
  from: string;
  to: string;
  timeZone: string;
  pollingInterval: number;
}

const EmployeeWorkdayDetails = ({
  teamId,
  userId,
  from,
  to,
  timeZone,
  pollingInterval,
}: EmployeeWorkdayDetailsProps) => {
  const { t } = useTranslation('attendance');
  const formatDateTime = useWorkdayDateTime(timeZone);
  const { data, isError, refetch } = useGetEmployeeAttendanceQuery(
    { teamId, userId, from, to },
    { pollingInterval, refetchOnMountOrArgChange: true }
  );
  useRefetchOnFocus(refetch);

  if (isError) {
    return (
      <Alert
        type="error"
        showIcon
        message={t('detailsError', { defaultValue: 'Could not load the session history.' })}
        action={
          <Button size="small" onClick={refetch}>
            {t('retry', { defaultValue: 'Retry' })}
          </Button>
        }
      />
    );
  }

  const emptyText = t('noSessions', { defaultValue: 'No sessions in this range.' });

  return (
    // The row is as wide as the whole table; keep the history within the screen on narrow ones.
    <Flex
      gap={24}
      wrap="wrap"
      align="flex-start"
      data-testid="workday-details"
      style={{ position: 'sticky', left: 0, width: 'min(100%, calc(100vw - 64px))' }}
    >
      <Flex vertical gap={8} style={{ flex: '1 1 240px' }}>
        <Typography.Text strong>
          {t('dailyTotals', { defaultValue: 'Totals by day' })}
        </Typography.Text>
        <Table<IWorkdayDayTotal>
          size="small"
          rowKey="date"
          data-testid="workday-days"
          loading={!data}
          dataSource={data?.days}
          locale={{ emptyText }}
          pagination={{ pageSize: 31, hideOnSinglePage: true }}
          columns={[
            {
              key: 'date',
              title: t('date', { defaultValue: 'Date' }),
              render: (_, day) => formatCalendarDate(day.date),
            },
            {
              key: 'total',
              title: t('total', { defaultValue: 'Total' }),
              align: 'right',
              render: (_, day) => formatElapsed(day.seconds),
            },
          ]}
        />
      </Flex>

      <Flex vertical gap={8} style={{ flex: '2 1 360px', minWidth: 0 }}>
        <Typography.Text strong>
          {t('sessionHistory', { defaultValue: 'Session history' })}
        </Typography.Text>
        <Table<IWorkdaySession>
          size="small"
          rowKey="id"
          data-testid="workday-sessions"
          loading={!data}
          dataSource={data?.sessions}
          locale={{ emptyText }}
          scroll={{ x: 'max-content' }}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
          columns={[
            {
              key: 'start',
              title: t('clockIn', { defaultValue: 'Clock-in' }),
              render: (_, session) => formatDateTime(session.started_at),
            },
            {
              key: 'end',
              title: t('clockOut', { defaultValue: 'Clock-out' }),
              render: (_, session) =>
                session.ended_at
                  ? formatDateTime(session.ended_at)
                  : t('inProgress', { defaultValue: 'In progress' }),
            },
            {
              key: 'duration',
              title: t('duration', { defaultValue: 'Duration' }),
              align: 'right',
              render: (_, session) => formatElapsed(session.duration_seconds),
            },
          ]}
        />
      </Flex>
    </Flex>
  );
};

export default EmployeeWorkdayDetails;
