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

const renderItem = () =>
  render(
    <DndContext>
      <SortableContext items={[item.key]}>
        <NavRailItem
          item={item}
          label="Home"
          active={false}
          collapsed
          isDark={false}
          isPinned={false}
          draggable={false}
          onSelect={vi.fn()}
          onTogglePin={vi.fn()}
        />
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
});
