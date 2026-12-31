import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretRightFilled, ReloadOutlined } from '@ant-design/icons';

import { Button, Tooltip, appMessage } from '@/shared/antd-imports';
import {
  useGetCurrentWorkdayQuery,
  useStartWorkdayMutation,
  useStopWorkdayMutation,
} from '@/api/workday/workday.api.service';
import { formatElapsed } from '@/features/workday/workday-format';
import { useRefetchOnFocus } from '@/features/workday/useRefetchOnFocus';
import { useAuthService } from '@/hooks/useAuth';
import { IWorkdayState } from '@/types/workday/workday.types';
import { isSessionGuest } from '@/utils/guest-session';

const StopSquare = () => (
  <span
    aria-hidden
    style={{
      display: 'inline-block',
      width: 9,
      height: 9,
      borderRadius: 2,
      background: 'currentColor',
    }}
  />
);

/**
 * Server time between clock-in and the last answer, plus the time passed on this device since
 * that answer arrived. The client clock is never compared with a server timestamp.
 */
const elapsedSeconds = (state: IWorkdayState): number => {
  if (!state.session) return 0;
  const atAnswer = Date.parse(state.server_time) - Date.parse(state.session.started_at);
  return (atAnswer + performance.now() - state.received_at) / 1000;
};

const ElapsedTime = ({ state }: { state: IWorkdayState }) => {
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(tick => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <span data-testid="workday-elapsed" style={{ fontVariantNumeric: 'tabular-nums' }}>
      {formatElapsed(elapsedSeconds(state))}
    </span>
  );
};

const COMPACT_STYLE = { fontSize: 12, paddingInline: 8, gap: 4 };

interface WorkdayControlProps {
  /** Tighter button for the tablet and phone headers. */
  compact?: boolean;
}

const WorkdayButton = ({ teamId, compact }: WorkdayControlProps & { teamId: string }) => {
  const style = compact ? COMPACT_STYLE : undefined;
  const { t } = useTranslation('navbar');
  const {
    data: state,
    isError,
    isFetching,
    refetch,
  } = useGetCurrentWorkdayQuery(teamId, {
    refetchOnMountOrArgChange: true,
  });
  const [startWorkday, { isLoading: isStarting }] = useStartWorkdayMutation();
  const [stopWorkday, { isLoading: isStopping }] = useStopWorkdayMutation();
  useRefetchOnFocus(refetch);

  const openSession = state?.session ?? null;
  const isBusy = isStarting || isStopping;

  const toggle = async () => {
    try {
      if (openSession) {
        await stopWorkday({ teamId, sessionId: openSession.id }).unwrap();
      } else {
        await startWorkday(teamId).unwrap();
      }
    } catch {
      appMessage.error(
        t('workdayActionFailed', {
          defaultValue: 'Could not update your workday. Please try again.',
        })
      );
    }
  };

  if (!state) {
    const failed = isError && !isFetching;
    return (
      <Tooltip
        title={
          failed
            ? t('workdayLoadFailed', {
                defaultValue: 'Could not load workday status. Click to retry.',
              })
            : undefined
        }
      >
        <Button
          data-testid="workday-control"
          size="small"
          shape="round"
          style={style}
          icon={failed ? <ReloadOutlined /> : <CaretRightFilled />}
          loading={!failed}
          disabled={!failed}
          onClick={refetch}
        >
          {t('workdayRun', { defaultValue: 'Run' })}
        </Button>
      </Tooltip>
    );
  }

  return (
    <Tooltip
      title={
        openSession
          ? t('workdayStopTooltip', { defaultValue: 'End workday' })
          : t('workdayRunTooltip', { defaultValue: 'Start workday' })
      }
    >
      <Button
        data-testid="workday-control"
        size="small"
        shape="round"
        style={style}
        type={openSession ? 'default' : 'primary'}
        ghost={!openSession}
        danger={!!openSession}
        icon={openSession ? <StopSquare /> : <CaretRightFilled />}
        loading={isBusy}
        onClick={toggle}
      >
        {openSession ? (
          <>
            {t('workdayStop', { defaultValue: 'Stop' })} <ElapsedTime state={state} />
          </>
        ) : (
          t('workdayRun', { defaultValue: 'Run' })
        )}
      </Button>
    </Tooltip>
  );
};

/** Header Run/Stop control for the signed-in user's workday. Guests do not get it. */
const WorkdayControl = ({ compact }: WorkdayControlProps) => {
  const session = useAuthService().getCurrentSession();
  if (!session?.team_id || isSessionGuest(session)) return null;
  return <WorkdayButton teamId={session.team_id} compact={compact} />;
};

export default memo(WorkdayControl);
