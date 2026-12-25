import { useState } from 'react';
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
 * It never calls `onClose`: pointer events stop here. The highlight uses the antd primary token and
 * is applied only while the handle is hovered, focused or dragged, so it follows Light and Dark.
 */
export const TaskDrawerResizeHandle = ({ resize }: TaskDrawerResizeHandleProps) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const { token } = theme.useToken();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  if (!resize.isResizable) return null;

  const isActive = isHovered || isFocused || resize.isDragging;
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
      style={
        isActive
          ? {
              backgroundColor: `color-mix(in srgb, ${token.colorPrimary} ${HANDLE_ACTIVE_MIX}, transparent)`,
            }
          : undefined
      }
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      {...resize.handleProps}
    />
  );
};
