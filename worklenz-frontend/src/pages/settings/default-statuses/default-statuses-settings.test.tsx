import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultStatusesSettings } from './default-statuses-settings';

const mocks = vi.hoisted(() => ({
  getStatusCategories: vi.fn(),
  getDefaultStatuses: vi.fn(),
  createDefaultStatus: vi.fn(),
  updateDefaultStatusName: vi.fn(),
  updateDefaultStatusColor: vi.fn(),
  updateDefaultStatusCategory: vi.fn(),
  updateDefaultStatusOrder: vi.fn(),
  deleteDefaultStatus: vi.fn(),
  resetDefaultStatuses: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string; name?: string }) => {
      let text = options?.defaultValue ?? _key;
      if (options?.name) {
        text = text.replace('{{name}}', options.name);
      }
      return text;
    },
  }),
}));

vi.mock('@/hooks/useDoumentTItle', () => ({
  useDocumentTitle: vi.fn(),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: { themeReducer: { mode: string } }) => unknown) =>
    selector({ themeReducer: { mode: 'light' } }),
}));

vi.mock('@/components/PinRouteToNavbarButton', () => ({
  default: () => <button type="button">Pin</button>,
}));

vi.mock('@/api/taskAttributes/status/status.api.service', () => ({
  statusApiService: {
    getStatusCategories: mocks.getStatusCategories,
  },
}));

vi.mock('@/api/taskAttributes/status/team-default-status.api.service', () => ({
  teamDefaultStatusApiService: {
    getDefaultStatuses: mocks.getDefaultStatuses,
    createDefaultStatus: mocks.createDefaultStatus,
    updateDefaultStatusName: mocks.updateDefaultStatusName,
    updateDefaultStatusColor: mocks.updateDefaultStatusColor,
    updateDefaultStatusCategory: mocks.updateDefaultStatusCategory,
    updateDefaultStatusOrder: mocks.updateDefaultStatusOrder,
    deleteDefaultStatus: mocks.deleteDefaultStatus,
    resetDefaultStatuses: mocks.resetDefaultStatuses,
  },
}));

const CATEGORIES = [
  { id: 'cat-todo', name: 'To do', color_code: '#a9a9a9', color_code_dark: '#888888', description: '' },
  { id: 'cat-doing', name: 'Doing', color_code: '#3b82f6', color_code_dark: '#60a5fa', description: '' },
  { id: 'cat-done', name: 'Done', color_code: '#10b981', color_code_dark: '#34d399', description: '' },
];

const DEFAULT_STATUSES = [
  { id: 'st-1', name: 'To Do', category_id: 'cat-todo', color_code: '#a9a9a9', sort_order: 0 },
  { id: 'st-2', name: 'Doing', category_id: 'cat-doing', color_code: '#3b82f6', sort_order: 1 },
  { id: 'st-3', name: 'Done', category_id: 'cat-done', color_code: '#10b981', sort_order: 2 },
];

describe('DefaultStatusesSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getStatusCategories.mockResolvedValue({ done: true, body: CATEGORIES });
    mocks.getDefaultStatuses.mockResolvedValue({ done: true, body: DEFAULT_STATUSES });
  });

  it('renders categories and default statuses and disables delete when only 1 status in category', async () => {
    render(<DefaultStatusesSettings />);

    await waitFor(() => {
      expect(screen.getByText('Default Task Statuses')).toBeInTheDocument();
    });

    expect(screen.getByText('To Do')).toBeInTheDocument();
    expect(screen.getAllByText('Doing').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Done').length).toBeGreaterThan(0);

    const deleteTodoBtn = screen.getByLabelText('Delete To Do');
    expect(deleteTodoBtn).toBeDisabled();
  });

  it('creates a new default status inside a category', async () => {
    mocks.createDefaultStatus.mockResolvedValue({
      done: true,
      body: {
        id: 'st-4',
        name: 'In Review',
        category_id: 'cat-doing',
        color_code: '#3b82f6',
        sort_order: 3,
      },
    });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getAllByText('Doing').length).toBeGreaterThan(0);
    });

    const addButtons = screen.getAllByText('Add status');
    fireEvent.click(addButtons[1]); // Doing category

    const input = screen.getByPlaceholderText('Enter status name');
    expect(input).toHaveAttribute('maxLength', '50');
    fireEvent.change(input, { target: { value: 'In Review' } });
    fireEvent.click(screen.getByText('Add'));

    await waitFor(() => {
      expect(mocks.createDefaultStatus).toHaveBeenCalledWith({
        name: 'In Review',
        category_id: 'cat-doing',
      });
    });
    expect(await screen.findByText('In Review')).toBeInTheDocument();
  });

  it('shows error alert with retry when loading statuses fails', async () => {
    mocks.getDefaultStatuses.mockResolvedValue({ done: false, message: 'Server error' });

    render(<DefaultStatusesSettings />);

    await waitFor(() => {
      expect(screen.getByText('Unable to load default statuses')).toBeInTheDocument();
    });
    expect(screen.getByText('Retry')).toBeInTheDocument();
  });

  it('shows error alert with retry when loading categories fails', async () => {
    mocks.getStatusCategories.mockResolvedValue({ done: false, message: 'Category load failed' });

    render(<DefaultStatusesSettings />);

    await waitFor(() => {
      expect(screen.getByText('Unable to load default statuses')).toBeInTheDocument();
    });
    expect(screen.getByText('Category load failed')).toBeInTheDocument();
  });
});
