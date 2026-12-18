import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockGetByTaskId, mockUpdate, mockDispatch, mockTeamMembersGet } = vi.hoisted(() => ({
  mockGetByTaskId: vi.fn(),
  mockUpdate: vi.fn(),
  mockDispatch: vi.fn(),
  mockTeamMembersGet: vi.fn(),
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
    }),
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

import TaskComments, { processMentions } from './task-comments';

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
    mockGetByTaskId.mockResolvedValue({
      done: true,
      body: [
        {
          id: 'c-1',
          task_id: 'task-1',
          user_id: 'user-1',
          member_name: 'Alice',
          content: '<p>Original comment</p>',
          created_at: new Date().toISOString(),
          mentions: [{ team_member_id: 'tm-11', user_name: 'Eleventh' }],
        },
      ],
    });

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
      expect(screen.queryByRole('textbox', { name: 'Edit comment' })).not.toBeInTheDocument();
    });

    const callsBeforeResolve = mockGetByTaskId.mock.calls.length;
    resolveUpdate({ done: true });
    await waitFor(() => {
      expect(mockTeamMembersGet).toHaveBeenCalledWith(1, 1000, null, null, null, true);
    });
    expect(mockGetByTaskId.mock.calls.length).toBe(callsBeforeResolve);
  });
});
