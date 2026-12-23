import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  hasBusiness: true,
  listeners: {} as Record<string, (data: unknown) => void>,
  dispatch: (() => undefined) as unknown as ReturnType<typeof Function>,
  members: [
    { team_member_id: 'tm-1', user_id: 'user-1', name: 'Alice', email: 'alice@example.com' },
    { team_member_id: 'tm-2', user_id: 'user-2', name: 'Bob', email: 'bob@example.com' },
  ],
}));

const api = vi.hoisted(() => ({
  getByTaskId: vi.fn(),
  create: vi.fn(),
  assign: vi.fn(),
  resolve: vi.fn(),
  reopen: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  updateReaction: vi.fn(),
  deleteAttachment: vi.fn(),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: any) => unknown) =>
    selector({
      themeReducer: { mode: 'light' },
      taskDrawerReducer: { targetCommentId: null },
      projectReducer: { projectId: 'proj-1' },
      projectMemberReducer: { currentMembersList: state.members },
    }),
}));
vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({
  getAllProjectMembers: (id: string) => ({ type: 'projectMembers/getAll', payload: id }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => state.dispatch }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ id: 'user-1', team_member_id: 'tm-1', subscription_type: 'business' }),
  }),
}));
vi.mock('@/hooks/useAppSumoTracking', () => ({
  useAppSumoTracking: () => ({ trackAppSumoEvent: vi.fn() }),
}));
vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({
    socket: {
      on: (event: string, handler: (data: unknown) => void) => {
        state.listeners[event] = handler;
      },
      off: (event: string) => {
        delete state.listeners[event];
      },
    },
  }),
}));
vi.mock('@/utils/subscription-utils', () => ({ hasBusinessFeatureAccess: () => state.hasBusiness }));
vi.mock('@/api/team-members/teamMembers.api.service', () => ({
  teamMembersApiService: { get: vi.fn().mockResolvedValue({ done: true, body: { data: [] } }) },
}));
vi.mock('@/api/tasks/task-comments.api.service', () => ({ default: api }));
vi.mock('@/components/common/rich-comment-editor', () => ({
  getRichCommentCssVars: () => ({}),
  RichCommentEditor: ({ value, onChange, disabled, placeholder }: any) => (
    <textarea
      aria-label={placeholder}
      disabled={disabled}
      value={value}
      onChange={e => onChange?.({ html: e.target.value, text: e.target.value, mentions: [] })}
    />
  ),
}));

import TaskComments from './task-comments';

const t = ((_k: string, opts?: Record<string, any>) => {
  let text: string = opts?.defaultValue ?? _k;
  for (const [k, v] of Object.entries(opts ?? {})) text = text.replace(`{{${k}}}`, String(v));
  return text;
}) as any;

const now = Date.now();
const iso = (offsetMin: number) => new Date(now - 60 * 60 * 1000 + offsetMin * 60 * 1000).toISOString();
const comment = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  task_id: 'task-1',
  user_id: 'user-2',
  member_name: 'Bob',
  content: `<p>${id} text</p>`,
  created_at: iso(0),
  mentions: [],
  parent_comment_id: null,
  assignee_id: null,
  assignee: null,
  resolved_at: null,
  resolved_by: null,
  ...extra,
});

const setComments = (list: any[]) => api.getByTaskId.mockResolvedValue({ done: true, body: list });
const renderComments = async (props: { isGuest?: boolean } = {}) => {
  const view = render(<TaskComments taskId="task-1" t={t} {...props} />);
  await waitFor(() => expect(api.getByTaskId).toHaveBeenCalled());
  return view;
};

describe('task-comments threads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.hasBusiness = true;
    state.listeners = {};
    api.create.mockResolvedValue({ done: true, body: {} });
    api.assign.mockResolvedValue({ done: true, body: {} });
    api.resolve.mockResolvedValue({ done: true, body: {} });
    api.reopen.mockResolvedValue({ done: true, body: {} });
    api.updateReaction.mockResolvedValue({ done: true, body: {} });
    api.delete.mockResolvedValue({ done: true, body: {} });
  });

  it('nests replies under the root comment, ordered by created_at', async () => {
    setComments([
      comment('reply-b', { parent_comment_id: 'root', created_at: iso(10) }),
      comment('root', { created_at: iso(0) }),
      comment('reply-a', { parent_comment_id: 'root', created_at: iso(5) }),
    ]);
    await renderComments();
    const thread = await screen.findByTestId('comment-thread');
    const replies = within(within(thread).getByTestId('comment-replies')).getAllByRole('listitem');
    expect(replies.map(r => r.textContent)).toEqual([
      expect.stringContaining('reply-a text'),
      expect.stringContaining('reply-b text'),
    ]);
    expect(screen.getAllByTestId('comment-thread')).toHaveLength(1);
  });

  it('keeps replies whose root is hidden by the 90-day lock under a placeholder', async () => {
    state.hasBusiness = false;
    const old = new Date(now - 120 * 24 * 60 * 60 * 1000).toISOString();
    setComments([
      comment('old-root', { created_at: old }),
      comment('recent-reply', { parent_comment_id: 'old-root', created_at: iso(0) }),
    ]);
    await renderComments();
    expect(await screen.findByText('recent-reply text')).toBeInTheDocument();
    expect(
      screen.getByText('Original comment is hidden by the 90-day history limit')
    ).toBeInTheDocument();
    expect(screen.queryByText('old-root text')).not.toBeInTheDocument();
    // No thread-level mutating controls on an orphan thread
    expect(screen.queryByRole('button', { name: /Resolve/ })).not.toBeInTheDocument();
  });

  it('submits a reply to the root comment with parent_comment_id', async () => {
    setComments([comment('root')]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: /Reply$/ }));
    const editor = await screen.findByRole('textbox', { name: 'Write a reply…' });
    fireEvent.change(editor, { target: { value: '<p>hello</p>' } });
    const composer = screen.getByTestId('reply-composer');
    await userEvent.click(within(composer).getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        task_id: 'task-1',
        parent_comment_id: 'root',
        content: '<p>hello</p>',
      })
    );
    // refetch after sending
    await waitFor(() => expect(api.getByTaskId.mock.calls.length).toBeGreaterThan(1));
  });

  it('shows an inline error and keeps the draft when sending a reply fails', async () => {
    api.create.mockResolvedValue({ done: false, body: null });
    setComments([comment('root')]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: /Reply$/ }));
    const editor = await screen.findByRole('textbox', { name: 'Write a reply…' });
    fireEvent.change(editor, { target: { value: 'draft text' } });
    await userEvent.click(within(screen.getByTestId('reply-composer')).getByRole('button', { name: 'Reply' }));
    expect(await screen.findByText('Failed to send reply. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Write a reply…' })).toHaveValue('draft text');
  });

  it('assigns a comment using users.id and clears the assignee with null', async () => {
    setComments([comment('root')]);
    const { unmount } = await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: /Assign/ }));
    const option = await screen.findByRole('option', { name: /Bob/ });
    await userEvent.click(option);
    await waitFor(() => expect(api.assign).toHaveBeenCalledWith('root', 'user-2'));
    unmount();

    setComments([
      comment('root', {
        assignee_id: 'user-2',
        assignee: { id: 'user-2', team_member_id: 'tm-2', name: 'Bob', email: null, avatar_url: null },
      }),
    ]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove assignee' }));
    await waitFor(() => expect(api.assign).toHaveBeenLastCalledWith('root', null));
  });

  it('resolves a root comment and hides the thread behind the toggle', async () => {
    setComments([comment('root')]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: /Resolve/ }));
    await waitFor(() => expect(api.resolve).toHaveBeenCalledWith('root'));
  });

  it('shows an inline error with Retry when resolve fails', async () => {
    api.resolve.mockResolvedValueOnce({ done: false, body: null });
    setComments([comment('root')]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: /Resolve/ }));
    expect(await screen.findByText(/Couldn't resolve thread\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.resolve).toHaveBeenCalledTimes(2));
  });

  it('hides resolved threads by default and reopens from the summary when shown', async () => {
    setComments([
      comment('open-root', { created_at: iso(0) }),
      comment('done-root', {
        created_at: iso(5),
        resolved_at: iso(20),
        resolved_by: { id: 'user-1', name: 'Alice' },
      }),
    ]);
    const { container } = await renderComments();
    expect(await screen.findByText('open-root text')).toBeInTheDocument();
    const bodies = () => container.querySelectorAll('.rich-comment-rendered').length;
    expect(bodies()).toBe(1);
    expect(screen.queryByTestId('resolved-summary')).not.toBeInTheDocument();

    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Show resolved (1)')).toBeInTheDocument();
    await userEvent.click(toggle);

    const summary = await screen.findByTestId('resolved-summary');
    expect(summary).toHaveTextContent('Resolved by Alice');
    // collapsed by default: only the summary is rendered for the resolved thread
    expect(bodies()).toBe(1);
    await userEvent.click(within(summary).getByRole('button', { name: 'Expand thread' }));
    await waitFor(() => expect(bodies()).toBe(2));

    await userEvent.click(within(summary).getByRole('button', { name: /Reopen/ }));
    await waitFor(() => expect(api.reopen).toHaveBeenCalledWith('done-root'));
  });

  it('shows the all-resolved empty state when every thread is resolved', async () => {
    setComments([
      comment('done-root', { resolved_at: iso(20), resolved_by: { id: 'user-1', name: 'Alice' } }),
    ]);
    await renderComments();
    expect(await screen.findByText('All threads are resolved.')).toBeInTheDocument();
  });

  it('refetches comments on TASK_COMMENTS_UPDATED for the open task only', async () => {
    setComments([comment('root')]);
    await renderComments();
    await screen.findByText('root text');
    const event = Object.keys(state.listeners)[0];
    expect(event).toBeTruthy();
    const before = api.getByTaskId.mock.calls.length;

    await act(async () => state.listeners[event]('other-task'));
    expect(api.getByTaskId.mock.calls.length).toBe(before);

    await act(async () => state.listeners[event]('task-1'));
    await waitFor(() => expect(api.getByTaskId.mock.calls.length).toBe(before + 1));
    await act(async () => state.listeners[event]({ task_id: 'task-1' }));
    await waitFor(() => expect(api.getByTaskId.mock.calls.length).toBe(before + 2));
  });

  it('hides mutating thread controls for guests', async () => {
    setComments([comment('root')]);
    await renderComments({ isGuest: true });
    await screen.findByText('root text');
    expect(screen.queryByRole('button', { name: /Reply$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign/ })).not.toBeInTheDocument();
  });

  it('collapses long threads to the last two replies and expands on demand', async () => {
    setComments([
      comment('root', { created_at: iso(0) }),
      ...[1, 2, 3, 4].map(i =>
        comment(`r${i}`, { parent_comment_id: 'root', created_at: iso(i) })
      ),
    ]);
    await renderComments();
    expect(await screen.findByText('r4 text')).toBeInTheDocument();
    expect(screen.queryByText('r1 text')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Show 2 earlier replies/ }));
    expect(await screen.findByText('r1 text')).toBeInTheDocument();
  });

  it('keeps reactions, delete and attachments working on replies', async () => {
    setComments([
      comment('root'),
      comment('reply', {
        parent_comment_id: 'root',
        user_id: 'user-1',
        member_name: 'Alice',
        created_at: iso(5),
        reactions: { like: { count: 1, reacted_members: ['Bob'], reacted_member_ids: ['tm-2'] } },
        attachments: [],
      }),
    ]);
    const { container } = await renderComments();
    await screen.findByText('reply text');
    const replyEl = document.getElementById('comment-reply') as HTMLElement;
    const badge = replyEl.querySelector('.reaction') as HTMLElement;
    expect(badge).toBeTruthy();
    fireEvent.click(badge);
    await waitFor(() => expect(api.updateReaction).toHaveBeenCalledWith('reply', expect.objectContaining({ reaction_type: 'like' })));

    const deleteBtn = replyEl.querySelector('.anticon-delete')?.closest('button') as HTMLButtonElement;
    fireEvent.click(deleteBtn);
    fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('reply', 'task-1'));
    expect(container.querySelector('.comment-reply')).toBeTruthy();
  });

  it('expands a collapsed thread when a new reply arrives in real time', async () => {
    const base = [
      comment('root', { created_at: iso(0) }),
      ...[1, 2, 3, 4].map(i => comment(`r${i}`, { parent_comment_id: 'root', created_at: iso(i) })),
    ];
    setComments(base);
    await renderComments();
    await screen.findByText('r4 text');
    expect(screen.queryByText('r1 text')).not.toBeInTheDocument();

    setComments([...base, comment('r5', { parent_comment_id: 'root', created_at: iso(5) })]);
    const event = Object.keys(state.listeners)[0];
    await act(async () => state.listeners[event]('task-1'));
    expect(await screen.findByText('r5 text')).toBeInTheDocument();
    expect(await screen.findByText('r1 text')).toBeInTheDocument();
  });

  it('clears the inline action error after 8 seconds', async () => {
    api.resolve.mockResolvedValueOnce({ done: false, body: null });
    setComments([comment('root')]);
    await renderComments();
    const resolveBtn = await screen.findByRole('button', { name: /Resolve/ });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(resolveBtn);
      expect(await screen.findByText(/Couldn't resolve thread\./)).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(8100);
      });
      expect(screen.queryByText(/Couldn't resolve thread\./)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
