import React from 'react';
import { CheckSquareOutlined, Tooltip } from '@/shared/antd-imports';
import './task-checklists.css';

interface ChecklistProgressBadgeProps {
  resolvedCount?: number;
  totalCount?: number;
  tooltip: string;
}

export const ChecklistProgressBadge: React.FC<ChecklistProgressBadgeProps> = ({
  resolvedCount = 0,
  totalCount = 0,
  tooltip,
}) => {
  if (totalCount <= 0) {
    return null;
  }

  const isAllDone = resolvedCount >= totalCount;

  return (
    <Tooltip title={tooltip}>
      <span
        data-testid="checklist-progress-badge"
        className={isAllDone ? 'wl-checklist-badge wl-checklist-badge-done' : 'wl-checklist-badge'}
      >
        <CheckSquareOutlined style={{ fontSize: 11 }} />
        <span>
          {resolvedCount}/{totalCount}
        </span>
      </span>
    </Tooltip>
  );
};
