import { CSSProperties } from 'react';
import { theme } from 'antd';
import { useTranslation } from 'react-i18next';

import type { ResizableDrawerWidth } from './use-resizable-drawer-width';

interface TaskDrawerResizeHandleProps {
  resize: ResizableDrawerWidth;
}

const HANDLE_ACTIVE_MIX = '40%';

/**
 * Strip on the left edge of the task drawer. It is rendered next to `.ant-drawer-content`
 * (inside the drawer's absolutely positioned content wrapper), so it moves with the drawer edge.
 * It never calls `onClose`: pointer events stop here.
 */
export const TaskDrawerResizeHandle = ({ resize }: TaskDrawerResizeHandleProps) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const { token } = theme.useToken();

  if (!resize.isResizable) return null;

  const style = {
    '--wl-resize-handle-active': `color-mix(in srgb, ${token.colorPrimary} ${HANDLE_ACTIVE_MIX}, transparent)`,
    '--wl-resize-handle-idle': token.colorBorder,
  } as CSSProperties;

  const now = Math.min(Math.max(resize.width ?? resize.min, resize.min), resize.max);

  return (
    <div
      className="wl-task-drawer-resize-handle"
      data-testid="task-drawer-resize-handle"
      data-dragging={resize.isDragging ? 'true' : 'false'}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('resizeHandle.label', { defaultValue: 'Resize task drawer' })}
      aria-valuemin={resize.min}
      aria-valuemax={resize.max}
      aria-valuenow={now}
      tabIndex={0}
      style={style}
      {...resize.handleProps}
    />
  );
};
