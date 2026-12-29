import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockDispatch = vi.fn(
  (_action?: unknown): Promise<unknown> =>
    Promise.resolve({ unwrap: () => Promise.resolve({ done: true }) })
);
const mockUpdateStatusCategory = vi.fn();
const mockMessageError = vi.fn();

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts?.defaultValue && typeof opts.defaultValue === 'string') {
        return opts.defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts[k] ?? ''));
      }
      return key;
    },
  }),
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => mockDispatch,
}));

const MOCK_STATE = {
  projectReducer: { projectId: 'proj-1' },
  taskStatusReducer: {
    status: [
      {
        id: 'st-done',
        name: 'Done',
        category_id: 'cat-done',
        is_closed: false,
        color_code: '#52c41a',
      },
    ],
  },
};

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector(MOCK_STATE),
}));

const CATEGORY_ORDER = ['cat-done'];

vi.mock('@/features/project/project.slice', () => ({
  resetStatusCategoryOrder: vi.fn(),
  saveStatusCategoryOrder: vi.fn(),
  selectEffectiveStatusCategoryOrder: () => CATEGORY_ORDER,
}));

vi.mock('@/hooks/useProjectPermissions', () => ({
  useProjectPermissions: () => ({ permissions: { statuses: false } }),
}));

vi.mock('@/features/taskAttributes/taskStatusSlice', () => ({
  createStatus: vi.fn(),
  fetchStatuses: vi.fn(() => ({ type: 'fetchStatuses' })),
  fetchStatusesCategories: vi.fn(() => ({ type: 'fetchStatusesCategories' })),
}));

vi.mock('@/features/task-management/task-management.slice', () => ({
  fetchTasksV3: vi.fn(() => ({ type: 'fetchTasksV3' })),
}));

vi.mock('@/features/enhanced-kanban/enhanced-kanban.slice', () => ({
  updateGroupColor: vi.fn(),
  fetchEnhancedKanbanGroups: vi.fn(() => ({ type: 'fetchEnhancedKanbanGroups' })),
}));

vi.mock('@/api/taskAttributes/status/status.api.service', () => ({
  statusApiService: {
    updateStatusCategory: (...args: unknown[]) => mockUpdateStatusCategory(...args),
  },
}));

vi.mock('@/shared/antd-imports', () => ({
  Modal: { error: vi.fn(), confirm: vi.fn() },
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
  Typography: {
    Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  },
  Tooltip: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  ColorPicker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Checkbox: ({
    checked,
    onChange,
    children,
    ...rest
  }: {
    checked?: boolean;
    onChange?: (e: { target: { checked: boolean } }) => void;
    children?: React.ReactNode;
    'aria-label'?: string;
  }) => (
    <label>
      <input
        type="checkbox"
        checked={Boolean(checked)}
        onChange={e => onChange?.({ target: { checked: e.target.checked } })}
        aria-label={rest['aria-label']}
      />
      {children}
    </label>
  ),
  Tag: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  theme: {
    useToken: () => ({
      token: {
        colorPrimary: '#1677ff',
        colorFillSecondary: '#f0f0f0',
        colorFillTertiary: '#fafafa',
        colorBorderSecondary: '#d9d9d9',
        colorBorder: '#d9d9d9',
        colorTextTertiary: '#999',
        colorTextSecondary: '#666',
        colorBgContainer: '#fff',
        colorBgElevated: '#fff',
        boxShadowSecondary: 'none',
      },
    }),
  },
  ArrowUpOutlined: () => null,
  ArrowDownOutlined: () => null,
  PlusOutlined: () => null,
  HolderOutlined: () => null,
  EditOutlined: () => null,
  DeleteOutlined: () => null,
  message: {
    success: vi.fn(),
    error: (...args: unknown[]) => mockMessageError(...args),
  },
}));

import ManageStatusContent from './ManageStatusContent';

describe('ManageStatusContent handleToggleClosed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDispatch.mockImplementation(action => {
      if (
        action &&
        typeof action === 'object' &&
        'type' in action &&
        action.type === 'fetchStatusesCategories'
      ) {
        return Promise.resolve({
          payload: [{ id: 'cat-done', name: 'Done', is_done: true }],
        });
      }
      return Promise.resolve({ unwrap: () => Promise.resolve({ done: true }) });
    });
  });

  it('reverts checkbox state and shows message.error when updateStatusCategory returns done: false', async () => {
    mockUpdateStatusCategory.mockResolvedValue({
      done: false,
      message: 'Cannot mark last done status as closed',
    });

    render(<ManageStatusContent projectId="proj-1" />);

    const checkbox = await screen.findByRole('checkbox', { name: /Mark Done as closed/i });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(mockUpdateStatusCategory).toHaveBeenCalledWith('st-done', 'cat-done', 'proj-1', true);
      expect(mockMessageError).toHaveBeenCalledWith('Cannot mark last done status as closed');
      expect(checkbox).not.toBeChecked();
    });
  });

  it('reverts checkbox state and shows message.error when updateStatusCategory rejects', async () => {
    mockUpdateStatusCategory.mockRejectedValue(new Error('Network error'));

    render(<ManageStatusContent projectId="proj-1" />);

    const checkbox = await screen.findByRole('checkbox', { name: /Mark Done as closed/i });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(mockMessageError).toHaveBeenCalledWith('Failed to update closed status');
      expect(checkbox).not.toBeChecked();
    });
  });
});
