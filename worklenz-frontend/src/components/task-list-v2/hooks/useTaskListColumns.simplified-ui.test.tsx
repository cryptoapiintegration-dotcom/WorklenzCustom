import React from 'react';
import { renderHook } from '@testing-library/react';
import { Provider } from 'react-redux';
import { combineReducers, configureStore } from '@reduxjs/toolkit';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { useTaskListColumns } from './useTaskListColumns';
import taskManagementReducer from '@/features/task-management/task-management.slice';
import taskManagementFieldsReducer from '@/features/task-management/taskListFields.slice';
import customColumnsReducer from '@/features/projects/singleProject/task-list-custom-columns/task-list-custom-columns-slice';
import publicConfigReducer from '@/features/public-config/public-config.slice';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue || key,
  }),
}));

const renderColumns = (simplifiedUi: boolean) => {
  const store = configureStore({
    reducer: combineReducers({
      taskManagement: taskManagementReducer,
      taskManagementFields: taskManagementFieldsReducer,
      customColumns: customColumnsReducer,
      publicConfigReducer,
    }),
    preloadedState: {
      publicConfigReducer: { simplifiedUi, loaded: true, loading: false },
    } as never,
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(
    () =>
      useTaskListColumns({
        projectId: 'project-1',
        isBacklogMode: false,
        isSoftwareProject: false,
        scrollContainer: null,
      }),
    { wrapper }
  );
};

describe('useTaskListColumns and WORKLENZ_SIMPLIFIED_UI', () => {
  beforeEach(() => localStorage.clear());

  it('flag off: the timer column is visible by default', () => {
    const { result } = renderColumns(false);
    expect(result.current.visibleColumns.map(column => column.id)).toContain('timeTracking');
  });

  it('flag on: the timer column (header and cells) is removed, other columns are kept', () => {
    const off = renderColumns(false).result.current.visibleColumns.map(column => column.id);
    const { result } = renderColumns(true);
    const ids = result.current.visibleColumns.map(column => column.id);

    expect(ids).not.toContain('timeTracking');
    expect(ids).toEqual(off.filter(id => id !== 'timeTracking'));
  });
});
