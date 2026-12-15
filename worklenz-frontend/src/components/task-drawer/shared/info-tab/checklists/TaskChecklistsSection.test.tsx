import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import { TaskChecklistsSection } from './TaskChecklistsSection';
import { ITaskChecklist } from '@/types/tasks/task-checklist.types';

const mockState = vi.hoisted(() => ({
  dispatch: vi.fn(),
  refetch: vi.fn(),
  createChecklist: vi.fn(),
  updateChecklist: vi.fn(),
  deleteChecklist: vi.fn(),
  createChecklistItem: vi.fn(),
  updateChecklistItem: vi.fn(),
  deleteChecklistItem: vi.fn(),
  reorderChecklistItems: vi.fn(),
  queryResult: {
    currentData: [] as ITaskChecklist[] | undefined,
    isLoading: false,
    isFetching: false,
    isError: false,
  },
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => mockState.dispatch,
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      projectMemberReducer: {
        membersList: [],
      },
      taskDrawerReducer: {
        taskFormViewModel: {
          team_members: [
            { id: 'tm-1', user_id: 'u1', name: 'Alice' },
            { id: 'tm-2', user_id: 'u2', name: 'Bob' },
            { id: 'tm-3', user_id: null, name: 'Pending Invite' },
          ],
        },
      },
    }),
}));

vi.mock('@/api/tasks/task-checklists.api.service', () => ({
  useGetTaskChecklistsQuery: () => ({
    ...mockState.queryResult,
    refetch: mockState.refetch,
  }),
  useCreateChecklistMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.createChecklist(arg) }),
    { isLoading: false },
  ],
  useUpdateChecklistMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.updateChecklist(arg) }),
  ],
  useDeleteChecklistMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.deleteChecklist(arg) }),
  ],
  useCreateChecklistItemMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.createChecklistItem(arg) }),
  ],
  useUpdateChecklistItemMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.updateChecklistItem(arg) }),
  ],
  useDeleteChecklistItemMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.deleteChecklistItem(arg) }),
  ],
  useReorderChecklistItemsMutation: () => [
    (arg: unknown) => ({ unwrap: () => mockState.reorderChecklistItems(arg) }),
  ],
}));

const mockT = ((key: string, options?: { defaultValue?: string }) =>
  options?.defaultValue ?? key) as unknown as TFunction;

const sampleChecklists: ITaskChecklist[] = [
  {
    id: 'cl-1',
    task_id: 'task-1',
    name: 'Release QA',
    sort_order: 0,
    created_by: 'u1',
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
    items_count: 3,
    resolved_count: 1,
    items: [
      {
        id: 'item-1',
        checklist_id: 'cl-1',
        task_id: 'task-1',
        parent_item_id: null,
        title: 'Run smoke tests',
        resolved: true,
        assignee_id: 'u1',
        assignee_name: 'Alice',
        sort_order: 0,
        created_by: 'u1',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z',
        sub_items: [
          {
            id: 'sub-1',
            checklist_id: 'cl-1',
            task_id: 'task-1',
            parent_item_id: 'item-1',
            title: 'Verify login flow',
            resolved: false,
            assignee_id: null,
            sort_order: 0,
            created_by: 'u1',
            created_at: '2026-12-14T10:00:00.000Z',
            updated_at: '2026-12-14T10:00:00.000Z',
          },
        ],
      },
      {
        id: 'item-2',
        checklist_id: 'cl-1',
        task_id: 'task-1',
        parent_item_id: null,
        title: 'Check dark mode',
        resolved: false,
        assignee_id: null,
        sort_order: 1,
        created_by: 'u1',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z',
        sub_items: [],
      },
    ],
  },
];

describe('TaskChecklistsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.queryResult = {
      currentData: [],
      isLoading: false,
      isFetching: false,
      isError: false,
    };
    mockState.createChecklist.mockResolvedValue({});
    mockState.updateChecklist.mockResolvedValue({});
    mockState.deleteChecklist.mockResolvedValue({});
    mockState.createChecklistItem.mockResolvedValue({});
    mockState.updateChecklistItem.mockResolvedValue({});
    mockState.deleteChecklistItem.mockResolvedValue({});
    mockState.reorderChecklistItems.mockResolvedValue({});
  });

  it('renders loading skeleton while fetching', () => {
    mockState.queryResult = {
      currentData: undefined,
      isLoading: true,
      isFetching: true,
      isError: false,
    };
    const { container } = render(<TaskChecklistsSection taskId="task-1" t={mockT} />);
    expect(container.querySelector('.ant-skeleton')).toBeInTheDocument();
  });

  it('renders skeleton and skips Redux sync while switching tasks with undefined currentData', () => {
    mockState.queryResult = {
      currentData: undefined,
      isLoading: false,
      isFetching: true,
      isError: false,
    };
    const { container } = render(<TaskChecklistsSection taskId="task-2" t={mockT} />);
    expect(container.querySelector('.ant-skeleton')).toBeInTheDocument();
    expect(mockState.dispatch).not.toHaveBeenCalled();
  });

  it('renders error alert and retries on click', () => {
    mockState.queryResult = {
      currentData: [],
      isLoading: false,
      isFetching: false,
      isError: true,
    };
    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);
    expect(screen.getByText('Could not load checklists')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockState.refetch).toHaveBeenCalledTimes(1);
  });

  it('renders empty state and creates a checklist on Enter', async () => {
    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);
    expect(
      screen.getByText('No checklists yet. Break this task into smaller steps.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add checklist/i }));
    const input = screen.getByPlaceholderText('Checklist name...');
    fireEvent.change(input, { target: { value: 'Deployment' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => {
      expect(mockState.createChecklist).toHaveBeenCalledWith({
        task_id: 'task-1',
        name: 'Deployment',
      });
    });
  });

  it('renders checklists, sub-items, counters, and syncs counts to Redux', () => {
    mockState.queryResult = {
      currentData: sampleChecklists,
      isLoading: false,
      isFetching: false,
      isError: false,
    };

    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);

    expect(screen.getByText('Release QA')).toBeInTheDocument();
    expect(screen.getByTestId('checklist-counter-cl-1')).toHaveTextContent('1/3');
    expect(screen.getByText('Run smoke tests')).toBeInTheDocument();
    expect(screen.getByText('Verify login flow')).toBeInTheDocument();
    expect(screen.getByText('Check dark mode')).toBeInTheDocument();

    expect(mockState.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'taskManagement/updateTaskCounts',
        payload: {
          taskId: 'task-1',
          counts: { checklist_items_count: 3, checklist_resolved_count: 1 },
        },
      })
    );
    expect(mockState.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'enhancedKanbanReducer/updateKanbanTaskCounts',
        payload: {
          taskId: 'task-1',
          counts: { checklist_items_count: 3, checklist_resolved_count: 1 },
        },
      })
    );
    expect(mockState.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'taskDrawer/updateTaskDrawerChecklistCounts',
        payload: {
          taskId: 'task-1',
          counts: {
            checklists_count: 1,
            checklist_items_count: 3,
            checklist_resolved_count: 1,
          },
        },
      })
    );
  });

  it('toggles item resolved state and adds top-level item on Enter', async () => {
    mockState.queryResult = {
      currentData: sampleChecklists,
      isLoading: false,
      isFetching: false,
      isError: false,
    };

    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);

    const checkbox = screen.getByRole('checkbox', { name: 'Check dark mode' });
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(mockState.updateChecklistItem).toHaveBeenCalledWith({
        item_id: 'item-2',
        task_id: 'task-1',
        resolved: true,
      });
    });

    const addInput = screen.getByPlaceholderText('Add an item and press Enter...');
    fireEvent.change(addInput, { target: { value: 'New QA item' } });
    fireEvent.keyDown(addInput, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => {
      expect(mockState.createChecklistItem).toHaveBeenCalledWith({
        checklist_id: 'cl-1',
        task_id: 'task-1',
        title: 'New QA item',
      });
    });
  });

  it('adds a sub-item under a top-level item and deletes an item', async () => {
    mockState.queryResult = {
      currentData: sampleChecklists,
      isLoading: false,
      isFetching: false,
      isError: false,
    };

    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);

    const addSubButtons = screen.getAllByRole('button', { name: 'Add sub-item' });
    fireEvent.click(addSubButtons[0]);

    const subInput = screen.getByPlaceholderText('Add sub-item and press Enter...');
    fireEvent.change(subInput, { target: { value: 'Sub step' } });
    fireEvent.keyDown(subInput, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => {
      expect(mockState.createChecklistItem).toHaveBeenCalledWith({
        checklist_id: 'cl-1',
        task_id: 'task-1',
        title: 'Sub step',
        parent_item_id: 'item-1',
      });
    });

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete item' });
    fireEvent.click(deleteButtons[0]);

    await waitFor(() => {
      expect(mockState.deleteChecklistItem).toHaveBeenCalledWith({
        item_id: 'item-1',
        task_id: 'task-1',
      });
    });
  });

  it('disables mutations and hides edit controls in read-only mode', () => {
    mockState.queryResult = {
      currentData: sampleChecklists,
      isLoading: false,
      isFetching: false,
      isError: false,
    };

    render(<TaskChecklistsSection taskId="task-1" isReadOnly={true} t={mockT} />);

    expect(screen.getByRole('checkbox', { name: 'Check dark mode' })).toBeDisabled();
    expect(screen.queryByPlaceholderText('Add an item and press Enter...')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add checklist/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete item' })).not.toBeInTheDocument();
  });

  it('shows fallback assignee_name for removed member and cancels inline edit on Escape without saving', async () => {
    const withRemovedAssignee: ITaskChecklist[] = [
      {
        ...sampleChecklists[0],
        items: [
          {
            ...sampleChecklists[0].items![0],
            assignee_id: 'u-removed',
            assignee_name: 'Removed User',
            sub_items: [],
          },
        ],
      },
    ];
    mockState.queryResult = {
      currentData: withRemovedAssignee,
      isLoading: false,
      isFetching: false,
      isError: false,
    };

    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);
    expect(screen.getByText('Removed User')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit item' }));
    const editInput = screen.getByDisplayValue('Run smoke tests');
    fireEvent.change(editInput, { target: { value: 'Changed title' } });
    fireEvent.keyDown(editInput, { key: 'Escape', code: 'Escape' });
    fireEvent.blur(editInput);

    expect(mockState.updateChecklistItem).not.toHaveBeenCalled();
  });

  it('selects assignee from taskFormViewModel.team_members, sends user_id (not team_members.id), and filters user_id: null', async () => {
    mockState.queryResult = {
      currentData: sampleChecklists,
      isLoading: false,
      isFetching: false,
      isError: false,
    };

    render(<TaskChecklistsSection taskId="task-1" t={mockT} />);

    const assigneeSelects = screen.getAllByRole('combobox', { name: 'Assign checklist item' });
    fireEvent.mouseDown(assigneeSelects[2]);

    await waitFor(() => {
      expect(screen.getByText('Bob')).toBeInTheDocument();
    });
    expect(screen.queryByText('Pending Invite')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Bob'));

    await waitFor(() => {
      expect(mockState.updateChecklistItem).toHaveBeenCalledWith({
        item_id: 'item-2',
        task_id: 'task-1',
        assignee_id: 'u2',
      });
    });
  });
});
