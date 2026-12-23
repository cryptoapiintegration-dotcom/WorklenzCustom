import React, { useMemo } from 'react';
import { shallowEqual } from 'react-redux';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { MenuFoldOutlined, MenuUnfoldOutlined } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import type { NavItem, ResolvedNavState } from '@/features/navigation/nav-registry.types';
import { useTranslation } from 'react-i18next';
import NavRailItem from './NavRailItem';

interface NavRailProps {
  resolved: ResolvedNavState;
  activeKey: string;
  isDark: boolean;
  onSelect: (key: string) => void;
  isPinned: (itemKey: string) => boolean;
  onPin: (itemKey: string) => void;
  onUnpin: () => void;
  onReorder: (groupKey: string, order: string[]) => void;
  onToggleCollapse: () => void;
  renderLabel?: (item: NavItem) => React.ReactNode;
  renderGroupLabel?: (label: NavItem['label']) => React.ReactNode;
}

const defaultRenderLabel = (item: NavItem): React.ReactNode =>
  typeof item.label === 'string' ? item.label : item.label.defaultValue;

const defaultRenderGroupLabel = (label: NavItem['label']): React.ReactNode =>
  typeof label === 'string' ? label : label.defaultValue;

// The one template every left rail (Home, Planner, Reporting, Client Portal)
// mounts for its item list — collapse, themed tooltip, pin-as-default, and
// drag-to-reorder live here exactly once instead of once per page.
const NavRail: React.FC<NavRailProps> = ({
  resolved,
  activeKey,
  isDark,
  onSelect,
  isPinned,
  onPin,
  onUnpin,
  onReorder,
  onToggleCollapse,
  renderLabel = defaultRenderLabel,
  renderGroupLabel = defaultRenderGroupLabel,
}) => {
  const { t } = useTranslation('home');
  const { groups, collapsed } = resolved;

  const badgeValues = useAppSelector(state => {
    const values: Record<string, number> = {};
    for (const group of groups) {
      for (const item of group.items) {
        if (item.badgeSelector) values[item.key] = item.badgeSelector(state);
      }
    }
    return values;
  }, shallowEqual);

  const groupKeyByItemKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of groups) {
      for (const item of group.items) map.set(item.key, group.key);
    }
    return map;
  }, [groups]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const activeGroupKey = groupKeyByItemKey.get(active.id as string);
    const overGroupKey = groupKeyByItemKey.get(over.id as string);
    // Different group (or an unrecognized drop target) — reject silently;
    // not calling onReorder leaves the saved order untouched, so the item
    // snaps back to its original position. Group keys are often '' (the
    // default, ungrouped bucket used by every surface but Reporting), so
    // this must check for a missing map entry specifically, not falsiness.
    if (activeGroupKey === undefined || activeGroupKey !== overGroupKey) return;

    const group = groups.find(g => g.key === activeGroupKey);
    if (!group) return;

    const orderedKeys = group.items.filter(item => !item.lockedOrder).map(item => item.key);
    const oldIndex = orderedKeys.indexOf(active.id as string);
    const newIndex = orderedKeys.indexOf(over.id as string);
    if (oldIndex === -1 || newIndex === -1) return;

    onReorder(activeGroupKey, arrayMove(orderedKeys, oldIndex, newIndex));
  };

  const handleTogglePin = (itemKey: string) => {
    if (isPinned(itemKey)) onUnpin();
    else onPin(itemKey);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div
        style={{
          padding: 'var(--wl-nav-item-pad-start)',
          display: 'flex',
          justifyContent: collapsed ? 'center' : 'flex-start',
        }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? t('nav.expand', { defaultValue: 'Expand' }) : t('nav.collapse', { defaultValue: 'Collapse' })}
          aria-label={collapsed ? t('nav.expand', { defaultValue: 'Expand' }) : t('nav.collapse', { defaultValue: 'Collapse' })}
          aria-expanded={!collapsed}
          className="wl-nav-icon-button wl-nav-icon-button--lg"
        >
          {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
        </button>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={handleDragEnd}>
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            overflowX: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--wl-nav-item-gap)',
            padding: '0 var(--wl-nav-item-pad-start)',
          }}
        >
          {groups.map((group, groupIndex) => {
            const sortableIds = group.items.filter(item => !item.lockedOrder).map(item => item.key);
            return (
              <React.Fragment key={group.key || `group-${groupIndex}`}>
                {groupIndex > 0 &&
                  (collapsed ? (
                    <div className="wl-nav-group-divider" role="separator" />
                  ) : (
                    group.label ? (
                      <div className="wl-nav-group-label">{renderGroupLabel(group.label)}</div>
                    ) : (
                      <div className="wl-nav-group-spacer" aria-hidden="true" />
                    )
                  ))}
                <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
                  {group.items.map(item => (
                    <NavRailItem
                      key={item.key}
                      item={item}
                      label={renderLabel(item)}
                      active={activeKey === item.key}
                      collapsed={collapsed}
                      isDark={isDark}
                      isPinned={isPinned(item.key)}
                      badgeValue={badgeValues[item.key]}
                      draggable={!item.lockedOrder}
                      onSelect={() => onSelect(item.key)}
                      onTogglePin={() => handleTogglePin(item.key)}
                    />
                  ))}
                </SortableContext>
              </React.Fragment>
            );
          })}
        </div>
      </DndContext>
    </div>
  );
};

export default NavRail;
