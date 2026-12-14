import React from 'react';
import { CheckSquareOutlined, Tooltip, theme } from '@/shared/antd-imports';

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
  const { token } = theme.useToken();

  if (totalCount <= 0) {
    return null;
  }

  const isAllDone = resolvedCount >= totalCount;

  return (
    <Tooltip title={tooltip}>
      <span
        data-testid="checklist-progress-badge"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '1px 6px',
          borderRadius: token.borderRadiusSM,
          fontSize: 11,
          lineHeight: '16px',
          fontWeight: 500,
          whiteSpace: 'nowrap',
          color: isAllDone ? token.colorSuccess : token.colorTextSecondary,
          backgroundColor: isAllDone ? token.colorSuccessBg : token.colorFillTertiary,
          border: `1px solid ${isAllDone ? token.colorSuccessBorder : token.colorBorderSecondary}`,
        }}
      >
        <CheckSquareOutlined style={{ fontSize: 11 }} />
        <span>
          {resolvedCount}/{totalCount}
        </span>
      </span>
    </Tooltip>
  );
};
