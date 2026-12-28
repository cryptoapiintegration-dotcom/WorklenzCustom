import React from 'react';
import { Tooltip, theme } from '@/shared/antd-imports';
import { TaskAssignees } from '../home-widgets/TaskAssignees';
import { formatDateTimeWithLocale } from '@/utils/format-date-time-with-locale';
import { fromNow } from '@/utils/dateUtils';
import type { ICompletedByMember } from '@/types/home/completed-tasks.types';

/** When the task was completed: relative, with the exact time in a tooltip. */
export const CompletedTime: React.FC<{ completedAt: string }> = ({ completedAt }) => {
  const { token } = theme.useToken();
  return (
    <Tooltip title={formatDateTimeWithLocale(completedAt)}>
      <time
        dateTime={completedAt}
        style={{ fontSize: 12, whiteSpace: 'nowrap', color: token.colorTextSecondary }}
      >
        {fromNow(completedAt)}
      </time>
    </Tooltip>
  );
};

/** Who completed the task; a dash when the activity log doesn't say. */
export const CompletedByCell: React.FC<{
  member: ICompletedByMember | null;
  isDarkMode: boolean;
}> = ({ member, isDarkMode }) => (
  <TaskAssignees
    members={
      member
        ? [
            {
              team_member_id: member.team_member_id ?? undefined,
              name: member.name,
              avatar_url: member.avatar_url ?? undefined,
              color_code: member.color_code,
            },
          ]
        : []
    }
    isDarkMode={isDarkMode}
  />
);
