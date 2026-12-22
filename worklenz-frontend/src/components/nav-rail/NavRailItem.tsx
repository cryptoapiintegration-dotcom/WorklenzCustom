import React, { useMemo, useCallback, useEffect, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { Tooltip, theme } from '@/shared/antd-imports';
import { PushpinFilled, PushpinOutlined } from '@/shared/antd-imports';
import type { NavItem } from '@/features/navigation/nav-registry.types';
import './nav-rail.css';

interface NavRailItemProps {
  item: NavItem;
  label: React.ReactNode;
  active: boolean;
  collapsed: boolean;
  isDark: boolean;
  isPinned: boolean;
  badgeValue?: number;
  draggable: boolean;
  onSelect: () => void;
  onTogglePin: () => void;
}

// Closer of the rail tooltip that is currently open, so a newly opened one closes it.
let closeActiveTooltip: (() => void) | null = null;

// Fires `action` on Enter/Space, mirroring a native <button>'s keyboard
// behavior for the plain <span role="button"> affordances below.
const activateOnKey = (action: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    action();
  }
};

const NavRailItem: React.FC<NavRailItemProps> = ({
  item,
  label,
  active,
  collapsed,
  isDark,
  isPinned,
  badgeValue,
  draggable,
  onSelect,
  onTogglePin,
}) => {
  const { token } = theme.useToken();
  const { t } = useTranslation('home');
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: item.key,
    disabled: !draggable,
  });

  const clickDisabled = item.soon && !item.soonClickable;
  const showNewBadge =
    !!item.newUntil && !item.soon && Date.parse(item.newUntil) > Date.now();

  const pinLabel = isPinned
    ? t('nav.unpinView', { defaultValue: 'Unpin this view' })
    : t('nav.pinView', { defaultValue: 'Pin as default view' });
  const tooltipTitle = isPinned
    ? `${label} (${t('nav.pinned', { defaultValue: 'Pinned' })})`
    : label;

  // Only the values that change per frame stay inline; everything else is CSS.
  const wrapperStyle = useMemo(
    () =>
      ({
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        zIndex: isDragging ? 1 : undefined,
      }) as React.CSSProperties,
    [transform, transition, isDragging],
  );

  const [tooltipOpen, setTooltipOpen] = useState(false);
  const closeTooltip = useCallback(() => setTooltipOpen(false), []);
  const handleTooltipOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        // Only one rail tooltip at a time: a hover on another row closes the focus tooltip.
        if (closeActiveTooltip && closeActiveTooltip !== closeTooltip) closeActiveTooltip();
        closeActiveTooltip = closeTooltip;
      } else if (closeActiveTooltip === closeTooltip) {
        closeActiveTooltip = null;
      }
      setTooltipOpen(open);
    },
    [closeTooltip],
  );
  useEffect(
    () => () => {
      if (closeActiveTooltip === closeTooltip) closeActiveTooltip = null;
    },
    [closeTooltip],
  );

  const tooltipProps = useMemo(
    () => ({
      color: isDark ? undefined : token.colorBgElevated,
      styles: {
        body: isDark ? undefined : { color: token.colorText, boxShadow: token.boxShadowSecondary },
      },
    }),
    [isDark, token.colorText, token.colorBgElevated, token.boxShadowSecondary],
  );

  // ─── Stable callbacks ────────────────────────────────────────────────────────

  const handleSelect = useCallback(() => {
    if (!clickDisabled) onSelect();
  }, [clickDisabled, onSelect]);

  // Keep navigation activation strictly on Enter or Space for the item itself.
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleSelect();
      }
    },
    [handleSelect],
  );

  // Pin click: stop propagation so surrounding elements don't trigger.
  const handlePinClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onTogglePin();
    },
    [onTogglePin],
  );

  const handlePinKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      e.stopPropagation();
      activateOnKey(onTogglePin)(e);
    },
    [onTogglePin],
  );

  // Intercept DnD pointer events on the pin so they don't start a drag.
  const handlePinPointerDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
  }, []);

  const handleReorderKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>) => {
      listeners?.onKeyDown?.(e);
    },
    [listeners],
  );

  const reorderLabel = t('customize.dragHandle', {
    defaultValue: 'Reorder {{name}}. Press space to pick up, then use the arrow keys.',
    name: typeof item.label === 'string' ? item.label : item.label.defaultValue,
  });

  const hasBadge = typeof badgeValue === 'number' && badgeValue > 0;
  const pinVisible = active || isPinned;

  return (
    <div
      ref={setNodeRef}
      style={wrapperStyle}
      className={`nav-rail-item-wrapper${collapsed ? ' is-collapsed' : ''}${pinVisible ? ' has-pin-visible' : ''}`}
    >
      {/* Pin affordance: independent sibling outside the interactive row so it
          never nests inside the sortable item. */}
      <span
        role="button"
        tabIndex={0}
        aria-label={pinLabel}
        title={pinLabel}
        className={`wl-nav-icon-button nav-rail-pin-affordance${pinVisible ? ' nav-rail-pin-visible' : ''}${isPinned ? ' is-pinned' : ''}`}
        onClick={handlePinClick}
        onKeyDown={handlePinKeyDown}
        onPointerDown={handlePinPointerDown}
      >
        {isPinned ? <PushpinFilled /> : <PushpinOutlined />}
      </span>

      {draggable && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          aria-label={reorderLabel}
          title={reorderLabel}
          className="nav-rail-affordance"
          onKeyDown={handleReorderKeyDown}
        />
      )}

      {/* Navigation row (navigates on click/Enter/Space; whole row supports mouse drag) */}
      <Tooltip
        title={tooltipTitle}
        placement="right"
        trigger={['hover', 'focus']}
        open={tooltipOpen}
        onOpenChange={handleTooltipOpenChange}
        mouseEnterDelay={0.3}
        mouseLeaveDelay={0}
        {...tooltipProps}
      >
        <div
          role="button"
          tabIndex={clickDisabled ? -1 : 0}
          aria-disabled={clickDisabled}
          aria-current={active ? 'page' : undefined}
          aria-label={collapsed && typeof label === 'string' ? label : undefined}
          onClick={handleSelect}
          onKeyDown={handleKeyDown}
          onPointerDown={draggable && listeners ? e => listeners.onPointerDown(e) : undefined}
          className={`wl-nav-item${collapsed ? ' is-collapsed' : ''}${item.soon ? ' is-disabled' : ''}`}
        >
          <span className="wl-nav-item__icon">{item.icon}</span>

          {!collapsed && <span className="wl-nav-item__label">{label}</span>}

          {!collapsed && (hasBadge || item.soon || showNewBadge) && (
            <span className="wl-nav-item__trail">
              {item.soon && (
                <span className="wl-nav-item__tag">
                  {t('nav.soon', { defaultValue: 'Soon' })}
                </span>
              )}
              {showNewBadge && (
                <span className="wl-nav-item__tag wl-nav-item__tag--new">
                  {t('newBadge', { defaultValue: 'NEW', ns: 'reporting-sidebar' })}
                </span>
              )}
              {hasBadge && (
                <span className="wl-nav-item__count wl-nav-item__count--urgent">
                  {badgeValue > 99 ? '99+' : badgeValue}
                </span>
              )}
            </span>
          )}
        </div>
      </Tooltip>
    </div>
  );
};

export default React.memo(NavRailItem);
