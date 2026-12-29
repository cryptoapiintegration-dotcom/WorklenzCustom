import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Modal, message } from '@/shared/antd-imports';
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
  pinButtonProps: [] as Array<Record<string, unknown>>,
  dragEndHandlers: [] as Array<(event: { active: { id: string }; over: { id: string } | null }) => void>,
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
  default: (props: Record<string, unknown>) => {
    mocks.pinButtonProps.push(props);
    return (
      <button type="button" data-admin-only={String(Boolean(props.adminOnly))}>
        Pin
      </button>
    );
  },
}));

vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props: any) => {
      if (typeof props.onDragEnd === 'function') {
        mocks.dragEndHandlers.push(props.onDragEnd);
      }
      return <actual.DndContext {...props} />;
    },
  };
});

vi.mock('@/shared/antd-imports', async () => {
  const actual = await vi.importActual<typeof import('@/shared/antd-imports')>('@/shared/antd-imports');
  return {
    ...actual,
    // Static message and Modal.confirm render into their own React roots, which testing-library
    // does not unmount: work left there ran after jsdom teardown ("window is not defined").
    message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
    ColorPicker: (props: any) => (
      <div>
        {props.children}
        <button
          type="button"
          data-testid="mock-color-pick-red"
          onClick={() => {
            props.onChange?.({ toHexString: () => '#ef4444ff' });
            props.onOpenChange?.(false);
          }}
        >
          Pick Red
        </button>
      </div>
    ),
  };
});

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
    mocks.pinButtonProps.length = 0;
    mocks.dragEndHandlers.length = 0;
    mocks.getStatusCategories.mockResolvedValue({ done: true, body: CATEGORIES });
    mocks.getDefaultStatuses.mockResolvedValue({ done: true, body: DEFAULT_STATUSES });
  });

  it('renders categories and default statuses, passes adminOnly: true to pin button, and disables delete when only 1 status in category', async () => {
    render(<DefaultStatusesSettings />);

    await waitFor(() => {
      expect(screen.getByText('Default Task Statuses')).toBeInTheDocument();
    });

    expect(screen.getByText('To Do')).toBeInTheDocument();
    expect(screen.getAllByText('Doing').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Done').length).toBeGreaterThan(0);

    const deleteTodoBtn = screen.getByLabelText('Delete To Do');
    expect(deleteTodoBtn).toBeDisabled();

    expect(mocks.pinButtonProps.some(p => p.adminOnly === true)).toBe(true);
    expect(screen.getByText('Pin')).toHaveAttribute('data-admin-only', 'true');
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

  it('keeps edit mode open when rename fails and closes it when rename succeeds', async () => {
    mocks.updateDefaultStatusName
      .mockResolvedValueOnce({ done: false, message: 'A status with this name already exists.' })
      .mockResolvedValueOnce({ done: true, body: { id: 'st-1', name: 'Backlog' } });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByText('To Do')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('Rename To Do'));
    const input = screen.getByLabelText('Status name');
    fireEvent.change(input, { target: { value: 'Doing' } });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => {
      expect(mocks.updateDefaultStatusName).toHaveBeenCalledWith('st-1', 'Doing');
    });
    // Edit mode must remain open after failure
    expect(screen.getByLabelText('Status name')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Status name'), { target: { value: 'Backlog' } });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => {
      expect(screen.queryByLabelText('Status name')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Backlog')).toBeInTheDocument();
  });

  it('updates color on success and rolls back swatch color on error', async () => {
    mocks.updateDefaultStatusColor
      .mockResolvedValueOnce({
        done: false,
        message: 'Color update failed',
      })
      .mockResolvedValueOnce({
        done: true,
        body: { id: 'st-1', color_code: '#ef4444', color_code_dark: '#ef4444' },
      });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByLabelText('Change color for To Do')).toBeInTheDocument();
    });

    const row = screen.getByTestId('default-status-row-st-1');
    const swatch = screen.getByLabelText('Change color for To Do');
    expect(swatch).toHaveStyle({ backgroundColor: '#a9a9a9' });

    // First attempt fails -> swatch rolls back to #a9a9a9
    fireEvent.click(within(row).getByTestId('mock-color-pick-red'));
    await waitFor(() => {
      expect(mocks.updateDefaultStatusColor).toHaveBeenCalledWith('st-1', '#ef4444');
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Change color for To Do')).toHaveStyle({ backgroundColor: '#a9a9a9' });
    });

    // Second attempt succeeds -> swatch updates to #ef4444
    fireEvent.click(within(row).getByTestId('mock-color-pick-red'));
    await waitFor(() => {
      expect(screen.getByLabelText('Change color for To Do')).toHaveStyle({ backgroundColor: '#ef4444' });
    });
  });

  it('changes category of a status when >= 2 statuses exist in its category', async () => {
    const statusesWithTwoInTodo = [
      ...DEFAULT_STATUSES,
      { id: 'st-4', name: 'Backlog', category_id: 'cat-todo', color_code: '#a9a9a9', sort_order: 3 },
    ];
    mocks.getDefaultStatuses.mockResolvedValue({ done: true, body: statusesWithTwoInTodo });
    mocks.updateDefaultStatusCategory.mockResolvedValue({
      done: true,
      body: { id: 'st-4', category_id: 'cat-doing', color_code: '#3b82f6', color_code_dark: '#60a5fa' },
    });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByText('Backlog')).toBeInTheDocument();
    });

    const row = screen.getByTestId('default-status-row-st-4');
    const selectTrigger = within(row).getByRole('combobox');
    fireEvent.mouseDown(selectTrigger);
    const doingOptions = await screen.findAllByTitle('Doing');
    const selectOption = doingOptions.find(el => el.classList.contains('ant-select-item-option')) ?? doingOptions[doingOptions.length - 1];
    fireEvent.click(selectOption);

    await waitFor(() => {
      expect(mocks.updateDefaultStatusCategory).toHaveBeenCalledWith('st-4', 'cat-doing');
    });
  });

  it('deletes a status when another status remains in the same category', async () => {
    const statusesWithTwoInTodo = [
      ...DEFAULT_STATUSES,
      { id: 'st-4', name: 'Backlog', category_id: 'cat-todo', color_code: '#a9a9a9', sort_order: 3 },
    ];
    mocks.getDefaultStatuses.mockResolvedValue({ done: true, body: statusesWithTwoInTodo });
    mocks.deleteDefaultStatus.mockResolvedValue({ done: true, body: { id: 'st-4' } });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByText('Backlog')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('Delete Backlog'));
    const confirmTitle = await screen.findByText('Delete this default status?');
    const popover = confirmTitle.closest('.ant-popover-inner') as HTMLElement;
    fireEvent.click(within(popover).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(mocks.deleteDefaultStatus).toHaveBeenCalledWith('st-4');
    });
    await waitFor(() => {
      expect(screen.queryByText('Backlog')).not.toBeInTheDocument();
    });
  });

  it('reorders statuses and rolls back if reorder API fails', async () => {
    const statusesWithTwoInDoing = [
      DEFAULT_STATUSES[0],
      DEFAULT_STATUSES[1],
      { id: 'st-4', name: 'In Review', category_id: 'cat-doing', color_code: '#3b82f6', sort_order: 2 },
      { ...DEFAULT_STATUSES[2], sort_order: 3 },
    ];
    mocks.getDefaultStatuses.mockResolvedValue({ done: true, body: statusesWithTwoInDoing });
    mocks.updateDefaultStatusOrder
      .mockResolvedValueOnce({ done: false, message: 'Reorder failed' })
      .mockResolvedValueOnce({ done: true, body: { updated_count: 4 } });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByText('In Review')).toBeInTheDocument();
    });

    // Doing is the 2nd category DndContext
    const doingDragEnd = mocks.dragEndHandlers[mocks.dragEndHandlers.length - 2];
    doingDragEnd({ active: { id: 'st-4' }, over: { id: 'st-2' } });

    await waitFor(() => {
      expect(mocks.updateDefaultStatusOrder).toHaveBeenCalledWith(['st-1', 'st-4', 'st-2', 'st-3']);
    });

    // Rolled back on error; now succeed
    const doingDragEndAfter = mocks.dragEndHandlers[mocks.dragEndHandlers.length - 2];
    doingDragEndAfter({ active: { id: 'st-4' }, over: { id: 'st-2' } });

    await waitFor(() => {
      expect(mocks.updateDefaultStatusOrder).toHaveBeenCalledTimes(2);
    });
  });

  it('resets workspace default statuses after confirmation', async () => {
    mocks.resetDefaultStatuses.mockResolvedValue({ done: true, body: DEFAULT_STATUSES });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByText('Reset to defaults')).toBeInTheDocument();
    });

    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    try {
      fireEvent.click(screen.getByRole('button', { name: /Reset to defaults/i }));
      expect(confirmSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Reset to default statuses?', okText: 'Reset to defaults' })
      );
      expect(mocks.resetDefaultStatuses).not.toHaveBeenCalled();

      await act(async () => {
        await confirmSpy.mock.calls[0][0].onOk?.();
      });
      expect(mocks.resetDefaultStatuses).toHaveBeenCalledTimes(1);
      expect(message.success).toHaveBeenCalledWith('Workspace default statuses reset.');
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it('renders all 7 WorklenzCustom default statuses and shows updated reset confirmation text', async () => {
    const sevenStatuses = [
      { id: '00000000-0000-4000-8000-000000000001', name: 'Backlog', category_id: 'cat-todo', color_code: '#64748b', sort_order: 0, is_default: true },
      { id: '00000000-0000-4000-8000-000000000002', name: 'To Do', category_id: 'cat-todo', color_code: '#3b82f6', sort_order: 1, is_default: true },
      { id: '00000000-0000-4000-8000-000000000003', name: 'In Progress', category_id: 'cat-doing', color_code: '#0ea5e9', sort_order: 2, is_default: true },
      { id: '00000000-0000-4000-8000-000000000004', name: 'In Review', category_id: 'cat-doing', color_code: '#8b5cf6', sort_order: 3, is_default: true },
      { id: '00000000-0000-4000-8000-000000000005', name: 'QA', category_id: 'cat-doing', color_code: '#f59e0b', sort_order: 4, is_default: true },
      { id: '00000000-0000-4000-8000-000000000006', name: 'Blocked', category_id: 'cat-doing', color_code: '#ef4444', sort_order: 5, is_default: true },
      { id: '00000000-0000-4000-8000-000000000007', name: 'Done', category_id: 'cat-done', color_code: '#10b981', sort_order: 6, is_default: true },
    ];
    mocks.getDefaultStatuses.mockResolvedValue({ done: true, body: sevenStatuses });

    render(<DefaultStatusesSettings />);
    await waitFor(() => {
      expect(screen.getByText('Backlog')).toBeInTheDocument();
    });

    for (const status of sevenStatuses) {
      expect(screen.getAllByText(status.name).length).toBeGreaterThan(0);
    }

    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    try {
      fireEvent.click(screen.getByRole('button', { name: /Reset to defaults/i }));
      expect(confirmSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          content:
            'This restores the workspace default statuses to the system defaults. Existing projects are not affected.',
        })
      );
    } finally {
      confirmSpy.mockRestore();
    }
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
