import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockGetByTaskId, mockUpdate, mockDispatch, mockTeamMembersGet, mockGetAllProjectMembers } = vi.hoisted(() => ({
  mockGetByTaskId: vi.fn(),
  mockUpdate: vi.fn(),
  mockDispatch: vi.fn(),
  mockTeamMembersGet: vi.fn(),
  mockGetAllProjectMembers: vi.fn((projectId: string) => ({
    type: 'projectMembers/getAllProjectMembers',
    payload: projectId,
  })),
}));

vi.mock('react-i18next', async importOriginal => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? _key),
      i18n: { language: 'en' },
    }),
  };
});

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: any) => unknown) =>
    selector({
      themeReducer: { mode: 'light' },
      taskDrawerReducer: { targetCommentId: null },
      projectReducer: { projectId: 'proj-1' },
      projectMemberReducer: { currentMembersList: [] },
    }),
}));

vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({
  getAllProjectMembers: mockGetAllProjectMembers,
}));

vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => mockDispatch,
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ id: 'user-1', team_member_id: 'tm-1', subscription_type: 'business' }),
  }),
}));

vi.mock('@/hooks/useAppSumoTracking', () => ({
  useAppSumoTracking: () => ({ trackAppSumoEvent: vi.fn() }),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: null }),
}));

vi.mock('@/utils/subscription-utils', () => ({
  hasBusinessFeatureAccess: () => true,
}));

vi.mock('@/api/team-members/teamMembers.api.service', () => ({
  teamMembersApiService: {
    get: mockTeamMembersGet.mockResolvedValue({ done: true, body: { data: [] } }),
  },
}));

vi.mock('@/api/tasks/task-comments.api.service', () => ({
  default: {
    getByTaskId: mockGetByTaskId,
    update: mockUpdate,
    delete: vi.fn(),
    updateReaction: vi.fn(),
    deleteAttachment: vi.fn(),
  },
}));

vi.mock('@/components/common/rich-comment-editor', () => ({
  getRichCommentCssVars: () => ({}),
  RichCommentEditor: ({ value, onChange, disabled }: any) => (
    <textarea
      aria-label="Edit comment"
      disabled={disabled}
      value={value}
      onChange={e => onChange?.({ html: e.target.value, text: e.target.value, mentions: [] })}
    />
  ),
}));

import TaskComments from './task-comments';
import { processMentions } from './commentContentUtils';

const dummyT = ((_k: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _k) as any;

describe('task-comments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not apply processMentions inside code, pre, a, or existing mention spans', () => {
    const html =
      '<p><code>@Alice</code> <pre>@Alice</pre> <a href="https://example.com/@Alice">@Alice</a> <span class="mention" data-id="1">@Alice</span> @Alice</p>';
    const processed = processMentions(html, ['Alice']);

    expect(processed).toContain('<code>@Alice</code>');
    expect(processed).toContain('<pre>@Alice</pre>');
    expect(processed).toContain('<a href="https://example.com/@Alice">@Alice</a>');
    expect(processed).toContain('<span class="mention" data-id="1">@Alice</span>');
    expect(processed).toContain('<span class="mentions">@Alice</span>');
  });

  it('prevents double-submit in saveEdit, disables controls while saving, and resets edit state on taskId change', async () => {
    let resolveUpdate!: (value: unknown) => void;
    mockUpdate.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveUpdate = resolve;
        })
    );
    mockGetByTaskId.mockImplementation((id: string) =>
      Promise.resolve({
        done: true,
        body: [
          {
            id: id === 'task-1' ? 'c-1' : 'c-2',
            task_id: id,
            user_id: 'user-1',
            member_name: 'Alice',
            content: id === 'task-1' ? '<p>Original comment</p>' : '<p>Second task comment</p>',
            created_at: new Date().toISOString(),
            mentions: [{ team_member_id: 'tm-11', user_name: 'Eleventh' }],
          },
        ],
      })
    );

    const { container, rerender } = render(<TaskComments taskId="task-1" t={dummyT} />);

    await waitFor(() => {
      expect(screen.getByText('Original comment')).toBeInTheDocument();
    });

    const editIcon = container.querySelector('.anticon-edit')?.closest('button') as HTMLButtonElement;
    expect(editIcon).toBeTruthy();
    fireEvent.click(editIcon);

    const textarea = await screen.findByRole('textbox', { name: 'Edit comment' });
    await userEvent.clear(textarea);
    await userEvent.type(textarea, '<p>Updated comment</p>');

    const saveBtn = screen.getByRole('button', { name: 'Save' });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });

    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);

    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(textarea).toBeDisabled();
    expect(cancelBtn).toBeDisabled();

    // Changing taskId resets edit state
    rerender(<TaskComments taskId="task-2" t={dummyT} />);
    await waitFor(() => {
      expect(screen.getByText('Second task comment')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Edit comment' })).not.toBeInTheDocument();
    });

    // Open editor in task-2 so stale resolve from task-1 would close it without activeTaskIdRef guard
    const editIcon2 = container.querySelector('.anticon-edit')?.closest('button') as HTMLButtonElement;
    expect(editIcon2).toBeTruthy();
    fireEvent.click(editIcon2);
    expect(await screen.findByRole('textbox', { name: 'Edit comment' })).toBeInTheDocument();

    const callsBeforeResolve = mockGetByTaskId.mock.calls.length;
    await act(async () => {
      resolveUpdate({ done: true });
      await Promise.resolve();
    });

    expect(mockGetByTaskId.mock.calls.length).toBe(callsBeforeResolve);
    expect(screen.getByRole('textbox', { name: 'Edit comment' })).toBeInTheDocument();
    await waitFor(() => {
      expect(mockTeamMembersGet).toHaveBeenCalledWith(1, 1000, null, null, null, true);
      expect(mockGetAllProjectMembers).toHaveBeenCalledWith('proj-1');
    });
  });

  it('ignores stale saveEdit rejection after taskId changes and preserves saving state in new task', async () => {
    let rejectUpdate1!: (reason?: unknown) => void;
    let resolveUpdate2!: (value: unknown) => void;
    mockUpdate
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectUpdate1 = reject;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveUpdate2 = resolve;
          })
      );

    mockGetByTaskId.mockImplementation((id: string) =>
      Promise.resolve({
        done: true,
        body: [
          {
            id: id === 'task-1' ? 'c-1' : 'c-2',
            task_id: id,
            user_id: 'user-1',
            member_name: 'Alice',
            content: id === 'task-1' ? '<p>First task comment</p>' : '<p>Second task comment</p>',
            created_at: new Date().toISOString(),
            mentions: [],
          },
        ],
      })
    );

    const { container, rerender } = render(<TaskComments taskId="task-1" t={dummyT} />);
    await waitFor(() => {
      expect(screen.getByText('First task comment')).toBeInTheDocument();
    });

    fireEvent.click(container.querySelector('.anticon-edit')?.closest('button') as HTMLButtonElement);
    const textarea1 = await screen.findByRole('textbox', { name: 'Edit comment' });
    await userEvent.clear(textarea1);
    await userEvent.type(textarea1, '<p>Updated 1</p>');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    rerender(<TaskComments taskId="task-2" t={dummyT} />);
    await waitFor(() => {
      expect(screen.getByText('Second task comment')).toBeInTheDocument();
    });

    fireEvent.click(container.querySelector('.anticon-edit')?.closest('button') as HTMLButtonElement);
    const textarea2 = await screen.findByRole('textbox', { name: 'Edit comment' });
    await userEvent.clear(textarea2);
    await userEvent.type(textarea2, '<p>Updated 2</p>');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(textarea2).toBeDisabled();

    // Stale rejection from task-1 must not reset task-2 saving state
    await act(async () => {
      rejectUpdate1(new Error('Network error'));
      await Promise.resolve();
    });

    expect(screen.getByRole('textbox', { name: 'Edit comment' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      resolveUpdate2({ done: true });
      await Promise.resolve();
    });
  });
});
