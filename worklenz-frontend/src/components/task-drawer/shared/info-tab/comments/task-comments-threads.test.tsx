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
import { resetCommentDraftMemory } from './comment-drafts';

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

const ASSIGNEE = {
  assignee_id: 'user-2',
  assignee: { id: 'user-2', team_member_id: 'tm-2', name: 'Bob', email: null, avatar_url: null },
};
const assigned = (id: string, extra: Record<string, unknown> = {}) =>
  comment(id, { ...ASSIGNEE, ...extra });
const resolved = (id: string, extra: Record<string, unknown> = {}) =>
  comment(id, { resolved_at: iso(20), resolved_by: { id: 'user-1', name: 'Alice' }, ...extra });

const setComments = (list: any[]) => api.getByTaskId.mockResolvedValue({ done: true, body: list });
const renderComments = async (props: { isGuest?: boolean } = {}) => {
  const view = render(<TaskComments taskId="task-1" t={t} {...props} />);
  await waitFor(() => expect(api.getByTaskId).toHaveBeenCalled());
  return view;
};

describe('task-comments threads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Drafts and the open reply composer outlive a test otherwise.
    resetCommentDraftMemory();
    localStorage.clear();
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

  const openReply = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Reply$/ }));
    return screen.findByRole('textbox', { name: 'Write a reply…' });
  };
  const replyField = () => screen.queryByRole('textbox', { name: 'Write a reply…' });
  const reload = (unmount: () => void) => {
    unmount();
    window.dispatchEvent(new Event('pagehide'));
    resetCommentDraftMemory();
  };

  it.each([
    ['the drawer is reopened', (unmount: () => void) => unmount()],
    ['the page is reloaded', reload],
  ])('restores the open reply composer and its draft after %s', async (_case, leave) => {
    setComments([comment('root')]);
    const first = await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'half a reply' } });
    leave(first.unmount);

    await renderComments();

    expect(await screen.findByRole('textbox', { name: 'Write a reply…' })).toHaveValue(
      'half a reply'
    );
  });

  it('keeps the draft of each thread while another composer is open', async () => {
    setComments([comment('root-a'), comment('root-b', { created_at: iso(1) })]);
    await renderComments();
    const [a, b] = await screen.findAllByTestId('comment-thread');
    await userEvent.click(within(a).getByRole('button', { name: /Reply$/ }));
    fireEvent.change(replyField()!, { target: { value: 'for a' } });
    await userEvent.click(within(b).getByRole('button', { name: /Reply$/ }));
    expect(replyField()).toHaveValue('');
    await userEvent.click(within(a).getByRole('button', { name: /Reply$/ }));
    expect(replyField()).toHaveValue('for a');
  });

  it('discards the reply draft on Cancel', async () => {
    setComments([comment('root')]);
    const first = await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'throw away' } });
    const composer = screen.getByTestId('reply-composer');
    await userEvent.click(within(composer).getAllByRole('button', { name: 'Cancel' })[1]);
    reload(first.unmount);

    await renderComments();
    await screen.findByTestId('comment-thread');
    expect(replyField()).not.toBeInTheDocument();
    expect(await openReply()).toHaveValue('');
  });

  it('clears the reply draft after a successful send', async () => {
    setComments([comment('root')]);
    const first = await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'sent' } });
    await userEvent.click(
      within(screen.getByTestId('reply-composer')).getByRole('button', { name: 'Reply' })
    );
    await waitFor(() => expect(replyField()).not.toBeInTheDocument());
    reload(first.unmount);

    await renderComments();
    await screen.findByTestId('comment-thread');
    expect(replyField()).not.toBeInTheDocument();
    expect(await openReply()).toHaveValue('');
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

  it('resolves an unassigned root comment from its header', async () => {
    setComments([comment('root')]);
    await renderComments();
    expect(await screen.findByText('root text')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Resolve/ }));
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

  it('shows resolved threads inline with their replies, without a toggle', async () => {
    setComments([
      comment('open-root', { created_at: iso(0) }),
      resolved('done-root', { created_at: iso(5) }),
      comment('done-reply', { parent_comment_id: 'done-root', created_at: iso(6) }),
    ]);
    await renderComments();

    expect(await screen.findByText('done-root text')).toBeInTheDocument();
    expect(screen.getByText('done-reply text')).toBeInTheDocument();
    expect(screen.getByText('open-root text')).toBeInTheDocument();
    expect(screen.getByText(/^Resolved by Alice · /)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByText(/Show resolved/)).not.toBeInTheDocument();
    expect(screen.queryByText('All threads are resolved.')).not.toBeInTheDocument();
  });

  const commentItem = (id: string) => document.getElementById(`comment-${id}`) as HTMLElement;
  const headerOf = (id: string) => commentItem(id).querySelector('.wl-comment-header') as HTMLElement;
  const headerControls = (id: string) =>
    Array.from(headerOf(id).querySelectorAll('button')).map(button =>
      button.getAttribute('aria-label')
    );

  it('renders regular, own, assigned, resolved and reply comments with one layout', async () => {
    setComments([
      comment('regular', { created_at: iso(0) }),
      comment('own', { user_id: 'user-1', member_name: 'Alice', created_at: iso(1) }),
      assigned('assigned', { created_at: iso(2) }),
      resolved('resolved', { ...ASSIGNEE, created_at: iso(3) }),
      comment('reply', { parent_comment_id: 'assigned', created_at: iso(4) }),
    ]);
    await renderComments();
    await screen.findByText('reply text');

    for (const id of ['regular', 'own', 'assigned', 'resolved', 'reply']) {
      const item = commentItem(id);
      expect(item).toHaveClass('wl-comment-item');
      expect(item.querySelectorAll(':scope > .comment-wrapper > .wl-comment-header')).toHaveLength(1);
      expect(item.querySelectorAll(':scope > .comment-wrapper > .wl-comment-body')).toHaveLength(1);
      expect(item.querySelectorAll(':scope > .comment-wrapper > .comment-hover-bar')).toHaveLength(1);
      expect(headerOf(id).querySelector('time')).toHaveAttribute('datetime');
    }
  });

  it('puts Assign, Reply and Resolve in the header of an open root, and none on a reply', async () => {
    setComments([comment('root'), comment('reply', { parent_comment_id: 'root', created_at: iso(1) })]);
    await renderComments();
    await screen.findByText('reply text');

    expect(headerControls('root')).toEqual(['Assign', 'Reply', 'Resolve']);
    expect(headerControls('reply')).toEqual([]);
  });

  it('swaps the Assign button for the assignee chip in the header of an assigned root', async () => {
    setComments([assigned('root')]);
    await renderComments();
    await screen.findByText('root text');

    expect(within(headerOf('root')).getByTestId('comment-assignee-chip')).toBeInTheDocument();
    expect(headerControls('root')).toEqual([
      'Assigned to Bob. Change assignee',
      'Remove assignee',
      'Reply',
      'Resolve',
    ]);
  });

  it('offers no controls on a deleted root', async () => {
    setComments([assigned('root', { is_deleted: true })]);
    await renderComments();
    expect(await screen.findByText('This message was deleted')).toBeInTheDocument();

    expect(headerControls('root')).toEqual([]);
    expect(screen.queryByTestId('comment-assignee-chip')).not.toBeInTheDocument();
  });

  it('resolves from the check, keeps the thread visible and keeps focus on the check', async () => {
    const reply = comment('reply', { parent_comment_id: 'root', created_at: iso(1) });
    setComments([assigned('root'), reply]);
    await renderComments();
    const check = await screen.findByRole('button', { name: 'Resolve' });

    setComments([resolved('root', ASSIGNEE), reply]);
    await userEvent.click(check);

    await waitFor(() => expect(api.resolve).toHaveBeenCalledWith('root'));
    expect(await screen.findByText(/^Resolved by Alice · /)).toBeInTheDocument();
    expect(screen.getByText('root text')).toBeInTheDocument();
    expect(screen.getByText('reply text')).toBeInTheDocument();
    expect(commentItem('root')).toHaveClass('is-resolved');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reopen' })).toHaveFocus());
    // the assignee stays, read-only; no Assign or Reply
    expect(screen.getByTestId('comment-assignee-chip')).toHaveClass('is-readonly');
    expect(headerControls('root')).toEqual(['Reopen']);
  });

  it('reopens from the header check and keeps focus on it', async () => {
    setComments([resolved('root', ASSIGNEE)]);
    await renderComments();
    const reopen = await screen.findByRole('button', { name: 'Reopen' });

    setComments([assigned('root')]);
    await userEvent.click(reopen);

    await waitFor(() => expect(api.reopen).toHaveBeenCalledWith('root'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resolve' })).toHaveFocus());
    expect(commentItem('root')).not.toHaveClass('is-resolved');
  });

  it('keeps focus on the assignee control when unassigning swaps it for the Assign button', async () => {
    setComments([assigned('root')]);
    await renderComments();
    const clear = await screen.findByRole('button', { name: 'Remove assignee' });

    setComments([comment('root')]);
    await userEvent.click(clear);

    await waitFor(() => expect(api.assign).toHaveBeenCalledWith('root', null));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Assign' })).toHaveFocus());
  });

  it('keeps the check focused and ignores repeated presses while saving', async () => {
    let finish!: (value: unknown) => void;
    api.resolve.mockImplementation(() => new Promise(resolve => (finish = resolve)));
    setComments([assigned('root')]);
    await renderComments();
    const check = await screen.findByRole('button', { name: 'Resolve' });

    await userEvent.click(check);
    expect(check).toHaveAccessibleName('Resolving…');
    expect(check).toHaveAttribute('aria-busy', 'true');
    expect(check).toHaveAttribute('aria-disabled', 'true');
    expect(check).toHaveFocus();
    await userEvent.click(check);
    expect(api.resolve).toHaveBeenCalledTimes(1);

    await act(async () => finish({ done: false }));
    expect(await screen.findByText(/Couldn't resolve thread\./)).toBeInTheDocument();
    expect(check).toHaveAccessibleName('Resolve');
    expect(check).toHaveFocus();
  });

  it('shows a resolved thread with a deleted root as resolved, without a control', async () => {
    setComments([resolved('root', { is_deleted: true })]);
    await renderComments();

    expect(await screen.findByText('This message was deleted')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Resolved' })).toBeInTheDocument();
    expect(screen.getByText(/^Resolved by Alice · /)).toBeInTheDocument();
    expect(headerControls('root')).toEqual([]);
  });

  it('shows guests the resolved state without any resolve control', async () => {
    setComments([
      assigned('open-root', { created_at: iso(0) }),
      resolved('done-root', { ...ASSIGNEE, created_at: iso(5) }),
    ]);
    await renderComments({ isGuest: true });

    expect(await screen.findByText('done-root text')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Resolved' })).toBeInTheDocument();
    for (const name of [/Resolve$/, /Reopen/, /Reply$/, /Assign/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    const chips = screen.getAllByTestId('comment-assignee-chip');
    expect(chips).toHaveLength(2);
    chips.forEach(chip => expect(chip).toHaveClass('is-readonly'));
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
