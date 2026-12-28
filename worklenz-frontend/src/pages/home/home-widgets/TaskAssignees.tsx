import React from 'react';
import { Typography, theme } from '@/shared/antd-imports';
import AvatarGroup from '@/components/AvatarGroup';

export interface AssigneeMember {
  team_member_id?: string;
  name?: string;
  avatar_url?: string;
  color_code?: string;
}

interface TaskAssigneesProps {
  members: AssigneeMember[];
  isDarkMode: boolean;
  /** AvatarGroup гасит всплытие клика, поэтому кликабельная строка передаёт своё действие сюда. */
  onClick?: () => void;
}

/** Who a task is given to: their avatars, and the name when there is just one. */
export const TaskAssignees: React.FC<TaskAssigneesProps> = ({ members, isDarkMode, onClick }) => {
  const { token } = theme.useToken();
  if (members.length === 0) return <span style={{ color: token.colorTextQuaternary }}>—</span>;
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <AvatarGroup
        members={members}
        maxCount={3}
        size={24}
        isDarkMode={isDarkMode}
        onClick={onClick}
      />
      {members.length === 1 && (
        <Typography.Text
          ellipsis
          style={{ fontSize: 12, color: token.colorTextSecondary, minWidth: 0 }}
        >
          {members[0].name}
        </Typography.Text>
      )}
    </span>
  );
};
