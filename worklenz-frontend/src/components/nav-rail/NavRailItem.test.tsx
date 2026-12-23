import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NavRailItem from './NavRailItem';
import type { NavItem } from '@/features/navigation/nav-registry.types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

const item = { key: 'home', label: 'Home', icon: null } as unknown as NavItem;

const other = { key: 'projects', label: 'Projects', icon: null } as unknown as NavItem;

const renderRow = (navItem: NavItem, label: string) => (
  <NavRailItem
    item={navItem}
    label={label}
    active={false}
    collapsed
    isDark={false}
    isPinned={false}
    draggable={false}
    onSelect={vi.fn()}
    onTogglePin={vi.fn()}
  />
);

const renderItem = () =>
  render(
    <DndContext>
      <SortableContext items={[item.key, other.key]}>
        {renderRow(item, 'Home')}
        {renderRow(other, 'Projects')}
      </SortableContext>
    </DndContext>,
  );

afterEach(cleanup);

describe('NavRailItem collapsed tooltip', () => {
  it('shows the tooltip when the item receives keyboard focus', async () => {
    renderItem();
    const row = screen.getByRole('button', { name: 'Home' });

    fireEvent.focus(row);

    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Home'));
  });

  it('keeps a single tooltip when another item is hovered while one has focus', async () => {
    renderItem();
    const home = screen.getByRole('button', { name: 'Home' });
    const projects = screen.getByRole('button', { name: 'Projects' });

    fireEvent.focus(home);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Home'));

    fireEvent.mouseEnter(projects);
    await waitFor(() => {
      const visible = Array.from(document.querySelectorAll('.ant-tooltip')).filter(
        el => !el.classList.contains('ant-tooltip-hidden'),
      );
      expect(visible).toHaveLength(1);
      expect(visible[0]).toHaveTextContent('Projects');
    });
  });
});
