import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import DeleteStatusDrawer from './delete-status-drawer';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue || _key,
  }),
}));

vi.mock('@/hooks/useTabSearchParam', () => ({
  default: () => ({ projectView: 'kanban' }),
}));

vi.mock('@/hooks/useMixpanelTracking', () => ({
  useMixpanelTracking: () => ({ trackMixpanelEvent: vi.fn() }),
}));

describe('DeleteStatusDrawer', () => {
  it('preserves user-selected replacement status without resetting to the first option', () => {
    const store = configureStore({
      reducer: {
        enhancedKanbanReducer: (state = { editableSectionId: null, groupBy: 'status' }) => state,
        deleteStatusReducer: (
          state = {
            isDeleteStatusDrawerOpen: true,
            status: { id: 's-cancelled', name: 'Cancelled', category_id: 'cat-cancelled' },
          }
        ) => state,
        taskStatusReducer: (
          state = {
            status: [
              { id: 's-cancelled', name: 'Cancelled', category_id: 'cat-cancelled' },
              { id: 's-todo', name: 'To Do', category_id: 'cat-todo' },
              { id: 's-done', name: 'Done', category_id: 'cat-done' },
            ],
            statusCategories: [
              { id: 'cat-todo', name: 'To Do', is_todo: true },
              { id: 'cat-done', name: 'Done', is_done: true },
              { id: 'cat-cancelled', name: 'Cancelled', is_cancelled: true },
            ],
          }
        ) => state,
        projectReducer: (state = { projectId: 'proj-1' }) => state,
        themeReducer: (state = { mode: 'light' }) => state,
      },
    });

    render(
      <Provider store={store}>
        <DeleteStatusDrawer />
      </Provider>
    );

    const combobox = screen.getByRole('combobox');
    fireEvent.mouseDown(combobox);

    const doneOptions = screen.getAllByText('Done');
    fireEvent.click(doneOptions[doneOptions.length - 1]);

    expect(
      combobox.closest('.ant-select')?.querySelector('.ant-select-selection-item')
    ).toHaveTextContent('Done');
  });
});
