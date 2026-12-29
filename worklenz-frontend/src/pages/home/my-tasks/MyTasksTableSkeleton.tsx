import React from 'react';
import Skeleton from 'antd/es/skeleton';
import { theme } from '@/shared/antd-imports';

export interface SkeletonColumn {
  width: string;
  shape: 'text' | 'avatar' | 'pill';
}

/** The My Tasks table while it loads: rows of blocks in the shape of its columns. */
export const MyTasksTableSkeleton: React.FC<{ rows: number; columns: SkeletonColumn[] }> = ({
  rows,
  columns,
}) => {
  const { token } = theme.useToken();
  return (
    <div
      aria-busy="true"
      data-testid="my-tasks-skeleton"
      style={{
        borderRadius: 10,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgContainer,
        maxHeight: 'calc(100vh - 320px)',
        overflowY: 'auto',
      }}
    >
      {Array.from({ length: rows }).map((_, row) => (
        <div
          key={row}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            height: 45,
            boxSizing: 'border-box',
            padding: '0 16px',
            borderBottom: row < rows - 1 ? `1px solid ${token.colorBorderSecondary}` : 'none',
          }}
        >
          {columns.map((col, i) => (
            <div key={i} style={{ width: col.width, flexShrink: 0 }}>
              {col.shape === 'avatar' ? (
                <Skeleton.Avatar active size={26} shape="circle" />
              ) : col.shape === 'pill' ? (
                <Skeleton.Button
                  active
                  size="small"
                  block
                  style={{ height: 22, minWidth: 0, borderRadius: 4 }}
                />
              ) : (
                <Skeleton.Input active size="small" block style={{ height: 16, minWidth: 0 }} />
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};
