import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DescriptionColumn } from './TaskRowColumns';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

// The other cells of this module reach the Redux store, which needs the Vite add-on registry.
vi.mock('@/app/store', () => ({ store: { getState: () => ({}), dispatch: vi.fn() }, default: {} }));
vi.mock('@/utils/dateUtils', () => ({ formatDate: (value: string) => value }));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit: vi.fn() }, connected: true }),
}));

describe('DescriptionColumn', () => {
  it('opens the drawer instead of editing a collapsible block as plain text', () => {
    const onOpenDrawer = vi.fn();
    render(
      <DescriptionColumn
        width="200px"
        taskId="task-1"
        description="<details><summary>Title</summary><div><p>Body</p></div></details>"
        onOpenDrawer={onOpenDrawer}
      />
    );

    fireEvent.click(screen.getByText('TitleBody'));

    expect(onOpenDrawer).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
