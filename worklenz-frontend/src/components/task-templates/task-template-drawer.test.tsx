import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import TaskTemplateDrawer, { countTasksBeyondDepth } from './task-template-drawer';

const mockDispatch = vi.fn();
const mockCreateTemplate = vi.fn();
const mockUpdateTemplate = vi.fn();
const mockGetTemplate = vi.fn();

let mockSelectedTasks: any[] = [];

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; count?: number; label?: string }) => {
      let text = options?.defaultValue ?? key;
      if (options?.count !== undefined) {
        text = text.replace(/\{\{count\}\}/g, String(options.count));
      }
      if (options?.label !== undefined) {
        text = text.replace(/\{\{label\}\}/g, options.label);
      }
      return text;
    },
  }),
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => mockDispatch,
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: any) => any) =>
    selector({
      bulkActionReducer: {
        selectedTasks: mockSelectedTasks,
      },
      themeReducer: {
        mode: 'light',
      },
    }),
}));

vi.mock('@/api/task-templates/task-templates.api.service', () => ({
  taskTemplatesApiService: {
    createTemplate: (...args: any[]) => mockCreateTemplate(...args),
    updateTemplate: (...args: any[]) => mockUpdateTemplate(...args),
    getTemplate: (...args: any[]) => mockGetTemplate(...args),
  },
}));

vi.mock('@/utils/errorLogger', () => ({
  default: { error: vi.fn() },
}));

function buildNestedProjectTasks(levels: number) {
  let node: any = {
    id: `task-${levels}`,
    name: `Level ${levels} Task`,
    total_minutes: 10,
  };
  for (let level = levels - 1; level >= 1; level -= 1) {
    node = {
      id: `task-${level}`,
      name: `Level ${level} Task`,
      total_minutes: 10,
      sub_tasks: [node],
    };
  }
  return [node];
}

describe('TaskTemplateDrawer depth warning and confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectedTasks = [];
    mockCreateTemplate.mockResolvedValue({ done: true, body: { id: 'tpl-1' } });
  });

  it('counts tasks beyond depth 3 accurately', () => {
    expect(countTasksBeyondDepth(buildNestedProjectTasks(3))).toBe(0);
    expect(countTasksBeyondDepth(buildNestedProjectTasks(5))).toBe(2);
    expect(countTasksBeyondDepth(buildNestedProjectTasks(9))).toBe(6);
  });

  it('does not show warning and allows immediate save for 3-level tasks', async () => {
    mockSelectedTasks = buildNestedProjectTasks(3);
    const onClose = vi.fn();

    render(
      <TaskTemplateDrawer showDrawer selectedTemplateId={null} onClose={onClose} />
    );

    expect(
      screen.queryByText(/deeper than level 3 will not be included/i)
    ).not.toBeInTheDocument();

    const saveBtn = screen.getByRole('button', { name: 'saveButton' });
    expect(saveBtn).not.toBeDisabled();

    const nameInput = screen.getByLabelText('templateNameText');
    fireEvent.change(nameInput, { target: { value: 'Three Level Template' } });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockCreateTemplate).toHaveBeenCalledTimes(1);
    });
  });

  it('shows warning and requires confirmation before saving when tasks exceed 3 levels', async () => {
    mockSelectedTasks = buildNestedProjectTasks(5);
    const onClose = vi.fn();
    const onSaved = vi.fn();

    render(
      <TaskTemplateDrawer
        showDrawer
        selectedTemplateId={null}
        onClose={onClose}
        onSaved={onSaved}
      />
    );

    expect(
      screen.getByText(
        '2 task(s) deeper than level 3 will not be included in the template'
      )
    ).toBeInTheDocument();

    const saveBtn = screen.getByRole('button', { name: 'saveButton' });
    expect(saveBtn).toBeDisabled();

    const nameInput = screen.getByLabelText('templateNameText');
    fireEvent.change(nameInput, { target: { value: 'Deep Template' } });

    // Confirm excluding deeper tasks
    const confirmCheckbox = screen.getByLabelText(
      'I understand that 2 task(s) deeper than level 3 will be excluded'
    );
    fireEvent.click(confirmCheckbox);
    expect(saveBtn).not.toBeDisabled();

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockCreateTemplate).toHaveBeenCalledTimes(1);
    });

    // Payload is truncated to 3 levels (L1 -> L2 -> L3, no L4/L5)
    const payload = mockCreateTemplate.mock.calls[0][0];
    expect(payload.name).toBe('Deep Template');
    expect(payload.tasks).toHaveLength(1);
    expect(payload.tasks[0].sub_tasks).toHaveLength(1);
    expect(payload.tasks[0].sub_tasks[0].sub_tasks).toHaveLength(1);
    expect(payload.tasks[0].sub_tasks[0].sub_tasks[0].sub_tasks).toBeUndefined();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('hides warning and includes all tasks as top-level when subtask hierarchy is unchecked', async () => {
    mockSelectedTasks = buildNestedProjectTasks(5);

    render(
      <TaskTemplateDrawer showDrawer selectedTemplateId={null} onClose={vi.fn()} />
    );

    expect(
      screen.getByText(
        '2 task(s) deeper than level 3 will not be included in the template'
      )
    ).toBeInTheDocument();

    const hierarchyCheckbox = screen.getByRole('checkbox', {
      name: /Include subtask hierarchy/i,
    });
    fireEvent.click(hierarchyCheckbox);

    expect(
      screen.queryByText(/deeper than level 3 will not be included/i)
    ).not.toBeInTheDocument();

    const saveBtn = screen.getByRole('button', { name: 'saveButton' });
    expect(saveBtn).not.toBeDisabled();

    const nameInput = screen.getByLabelText('templateNameText');
    fireEvent.change(nameInput, { target: { value: 'Flattened Template' } });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockCreateTemplate).toHaveBeenCalledTimes(1);
    });

    const payload = mockCreateTemplate.mock.calls[0][0];
    expect(payload.tasks).toHaveLength(5);
  });
});
