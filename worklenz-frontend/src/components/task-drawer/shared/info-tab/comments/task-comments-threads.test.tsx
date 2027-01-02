import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  hasBusiness: true,
  listeners: {} as Record<string, (data: unknown) => void>,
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
  markRead: vi.fn(),
}));

// The open thread lives in the drawer slice, so the tests use a real store.
vi.mock('@/hooks/useAppSelector', async () => ({
  useAppSelector: (await import('react-redux')).useSelector,
}));
vi.mock('@/hooks/useAppDispatch', async () => ({
  useAppDispatch: (await import('react-redux')).useDispatch,
}));
vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({
  getAllProjectMembers: (id: string) => ({ type: 'projectMembers/getAll', payload: id }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({
      id: 'user-1',
      team_member_id: 'tm-1',
      subscription_type: 'business',
    }),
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
vi.mock('@/utils/subscription-utils', () => ({
  hasBusinessFeatureAccess: () => state.hasBusiness,
}));
vi.mock('@/api/team-members/teamMembers.api.service', () => ({
  teamMembersApiService: { get: vi.fn().mockResolvedValue({ done: true, body: { data: [] } }) },
}));
vi.mock('@/api/tasks/task-comments.api.service', () => ({ default: api }));
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}));
vi.mock('@/components/common/rich-comment-editor', () => ({
  getRichCommentCssVars: () => ({}),
  RichCommentEditor: ({ value, onChange, disabled, placeholder, autoFocus }: any) => (
    <textarea
      autoFocus={autoFocus}
      aria-label={placeholder}
      disabled={disabled}
      value={value}
      onChange={e => onChange?.({ html: e.target.value, text: e.target.value, mentions: [] })}
    />
  ),
}));

import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import taskDrawerReducer, {
  setSelectedTaskId,
  setTargetCommentId,
} from '@/features/task-drawer/task-drawer.slice';
import InfoTabFooter from '../info-tab-footer';
import TaskComments from './task-comments';
import { READ_DEBOUNCE_MS } from './use-comment-read-marking';
import { resetCommentDraftMemory } from './comment-drafts';

const t = ((_k: string, opts?: Record<string, any>) => {
  let text: string = opts?.defaultValue ?? _k;
  for (const [k, v] of Object.entries(opts ?? {})) text = text.replace(`{{${k}}}`, String(v));
  return text;
}) as any;

const now = Date.now();
const iso = (offsetMin: number) =>
  new Date(now - 60 * 60 * 1000 + offsetMin * 60 * 1000).toISOString();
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

const createStore = () =>
  configureStore({
    reducer: {
      themeReducer: () => ({ mode: 'light' }),
      taskDrawerReducer,
      projectReducer: () => ({ projectId: 'proj-1', project: { is_guest: false } }),
      projectMemberReducer: () => ({ currentMembersList: state.members }),
    },
    middleware: getDefault => getDefault({ serializableCheck: false }),
  });
let store = createStore();

const setComments = (list: any[]) => api.getByTaskId.mockResolvedValue({ done: true, body: list });
/** The feed with the drawer's composer under it, as the drawer has them. */
const renderComments = async (props: { isGuest?: boolean } = {}) => {
  store = createStore();
  store.dispatch(setSelectedTaskId('task-1'));
  const view = render(
    <Provider store={store}>
      <TaskComments taskId="task-1" t={t} {...props} />
      <InfoTabFooter />
    </Provider>
  );
  await waitFor(() => expect(api.getByTaskId).toHaveBeenCalled());
  return view;
};
const refetch = () => act(async () => state.listeners[Object.keys(state.listeners)[0]]('task-1'));

const pill = () => screen.findByTestId('thread-pill');
const threadView = () => screen.queryByTestId('comment-thread-view');
const openThread = async () => {
  await userEvent.click(await pill());
  return screen.findByTestId('comment-thread-view');
};

/** Lets a test decide which comments are on screen. */
const observed = new Map<Element, IntersectionObserverCallback>();
class FakeIntersectionObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(element: Element) {
    observed.set(element, this.callback);
  }
  unobserve(element: Element) {
    observed.delete(element);
  }
  disconnect() {
    for (const [element, callback] of observed) {
      if (callback === this.callback) observed.delete(element);
    }
  }
}
const show = (...ids: string[]) => showIn(document.body, ...ids);
/** As `show`, for the copies inside `scope` only: the feed stays hidden under a thread view. */
const showIn = (scope: HTMLElement, ...ids: string[]) =>
  act(async () => {
    for (const [element, callback] of [...observed]) {
      if (!scope.contains(element)) continue;
      if (!ids.includes((element as HTMLElement).dataset.unreadId as string)) continue;
      callback(
        [
          {
            target: element,
            isIntersecting: true,
            intersectionRatio: 1,
            intersectionRect: { height: 60 },
            rootBounds: { height: 600 },
          } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver
      );
    }
  });

describe('task-comments threads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Drafts and the open reply composer outlive a test otherwise.
    resetCommentDraftMemory();
    localStorage.clear();
    state.hasBusiness = true;
    state.listeners = {};
    observed.clear();
    // jsdom has no scrolling; a deep link scrolls to its comment.
    Element.prototype.scrollTo = () => undefined;
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    api.markRead.mockResolvedValue({ done: true, body: {} });
    api.create.mockResolvedValue({ done: true, body: {} });
    api.assign.mockResolvedValue({ done: true, body: {} });
    api.resolve.mockResolvedValue({ done: true, body: {} });
    api.reopen.mockResolvedValue({ done: true, body: {} });
    api.updateReaction.mockResolvedValue({ done: true, body: {} });
    api.delete.mockResolvedValue({ done: true, body: {} });
  });

  it('keeps a thread collapsed under one pill and shows its replies in order in its view', async () => {
    setComments([
      comment('reply-b', { parent_comment_id: 'root', created_at: iso(10) }),
      comment('root', { created_at: iso(0) }),
      comment('reply-a', { parent_comment_id: 'root', created_at: iso(5) }),
    ]);
    await renderComments();

    expect(await pill()).toHaveTextContent(/2 replies.*Last reply/);
    expect(screen.queryByText('reply-a text')).not.toBeInTheDocument();
    expect(threadView()).not.toBeInTheDocument();

    const view = await openThread();
    const replies = within(view).getAllByRole('listitem');
    expect(replies.map(r => r.textContent)).toEqual([
      expect.stringContaining('reply-a text'),
      expect.stringContaining('reply-b text'),
    ]);
    expect(within(view).getByText('root text')).toBeInTheDocument();
    expect(store.getState().taskDrawerReducer.commentThread).toEqual({
      rootId: 'root',
      canReply: true,
      focusComposer: false,
    });
  });

  it('shows no pill for a comment without replies', async () => {
    setComments([comment('root')]);
    await renderComments();
    await screen.findByText('root text');
    expect(screen.queryByTestId('thread-pill')).not.toBeInTheDocument();
  });

  it('caps the reply count of the pill at 99+', async () => {
    setComments([
      comment('root'),
      ...Array.from({ length: 101 }, (_, i) =>
        comment(`r${i}`, { parent_comment_id: 'root', created_at: iso(i) })
      ),
    ]);
    await renderComments();
    expect(await pill()).toHaveTextContent('99+ replies');
  });

  it.each([
    ['Back', async () => userEvent.click(screen.getByRole('button', { name: /Back to comments/ }))],
    ['Escape', async () => userEvent.keyboard('{Escape}')],
  ])('returns to the feed with %s and focuses the pill', async (_case, leave) => {
    setComments([comment('root'), comment('reply', { parent_comment_id: 'root' })]);
    await renderComments();
    await openThread();
    expect(screen.getByRole('button', { name: /Back to comments/ })).toHaveFocus();

    await leave();

    expect(threadView()).not.toBeInTheDocument();
    expect(store.getState().taskDrawerReducer.commentThread).toBeNull();
    expect(screen.getByTestId('thread-pill')).toHaveFocus();
  });

  it('opens the thread from Reply with the one composer expanded and focused', async () => {
    setComments([comment('root')]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: /Reply$/ }));

    const view = await screen.findByTestId('comment-thread-view');
    expect(within(view).getByText('No replies yet')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Write a reply…' })).toHaveFocus();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(
      within(screen.getByTestId('thread-composer')).queryByRole('button', { name: /assign/i })
    ).not.toBeInTheDocument();
  });

  it('keeps replies whose root is hidden by the 90-day lock reachable and read-only', async () => {
    state.hasBusiness = false;
    const old = new Date(now - 120 * 24 * 60 * 60 * 1000).toISOString();
    setComments([
      comment('old-root', { created_at: old }),
      comment('recent-reply', { parent_comment_id: 'old-root', created_at: iso(0) }),
    ]);
    await renderComments();
    const view = await openThread();

    expect(within(view).getByText('recent-reply text')).toBeInTheDocument();
    expect(
      within(view).getByText('Original comment is hidden by the 90-day history limit')
    ).toBeInTheDocument();
    expect(within(view).getByTestId('thread-notice')).toHaveTextContent(
      'This thread is read-only.'
    );
    expect(screen.queryByText('old-root text')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve/ })).not.toBeInTheDocument();
    expect(store.getState().taskDrawerReducer.commentThread?.canReply).toBe(false);
  });

  it('offers Reopen and no composer in a resolved thread', async () => {
    setComments([resolved('root'), comment('reply', { parent_comment_id: 'root' })]);
    await renderComments();
    const view = await openThread();

    expect(store.getState().taskDrawerReducer.commentThread?.canReply).toBe(false);
    expect(view).toHaveAttribute('data-quote-disabled', 'true');
    const notice = within(view).getByTestId('thread-notice');
    expect(notice).toHaveTextContent('This thread is resolved.');

    setComments([comment('root'), comment('reply', { parent_comment_id: 'root' })]);
    await userEvent.click(within(notice).getByRole('button', { name: 'Reopen' }));

    await waitFor(() => expect(api.reopen).toHaveBeenCalledWith('root'));
    await waitFor(() =>
      expect(store.getState().taskDrawerReducer.commentThread?.canReply).toBe(true)
    );
    expect(within(view).queryByTestId('thread-notice')).not.toBeInTheDocument();
  });

  it('keeps a thread with a deleted first comment read-only, even when resolved', async () => {
    setComments([
      resolved('root', { is_deleted: true }),
      comment('reply', { parent_comment_id: 'root' }),
    ]);
    await renderComments();
    const view = await openThread();

    const notice = within(view).getByTestId('thread-notice');
    expect(notice).toHaveTextContent('The first comment was deleted. This thread is read-only.');
    expect(within(notice).queryByRole('button')).not.toBeInTheDocument();
    expect(store.getState().taskDrawerReducer.commentThread?.canReply).toBe(false);
  });

  const replyField = () => screen.queryByRole('textbox', { name: 'Write a reply…' });
  const openReply = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /^Reply$/ }));
    return screen.findByRole('textbox', { name: 'Write a reply…' });
  };
  const back = () => userEvent.click(screen.getByRole('button', { name: /Back to comments/ }));
  const send = () =>
    userEvent.click(
      within(screen.getByTestId('thread-composer')).getByRole('button', { name: 'Reply' })
    );
  const reload = (unmount: () => void) => {
    unmount();
    window.dispatchEvent(new Event('pagehide'));
    resetCommentDraftMemory();
  };

  it('submits from the drawer composer to the open thread', async () => {
    setComments([comment('root')]);
    await renderComments();
    fireEvent.change(await openReply(), { target: { value: '<p>hello</p>' } });
    await send();

    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledWith(
      {
        task_id: 'task-1',
        content: '<p>hello</p>',
        mentions: [],
        attachments: [],
        parent_comment_id: 'root',
      },
      expect.anything()
    );
    // refetch after sending
    await waitFor(() => expect(api.getByTaskId.mock.calls.length).toBeGreaterThan(1));
    expect(threadView()).toBeInTheDocument();
  });

  it('shows an error and keeps the draft when sending a reply fails', async () => {
    api.create.mockResolvedValue({ done: false, body: null });
    setComments([comment('root')]);
    await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'draft text' } });
    await send();

    expect(await screen.findByText('Failed to send reply. Try again.')).toBeInTheDocument();
    expect(replyField()).toHaveValue('draft text');
  });

  it('keeps one draft per thread and one for the feed', async () => {
    setComments([comment('root-a'), comment('root-b', { created_at: iso(1) })]);
    await renderComments();
    const [a, b] = await screen.findAllByTestId('comment-thread');
    const replyTo = (thread: HTMLElement) =>
      userEvent.click(within(thread).getByRole('button', { name: /^Reply$/ }));

    await replyTo(a);
    fireEvent.change(replyField()!, { target: { value: 'for a' } });
    await back();
    expect(screen.getByRole('textbox', { name: 'Add a comment...' })).toHaveValue('');
    await replyTo(b);
    expect(replyField()).toHaveValue('');
    await back();
    await replyTo(a);
    expect(replyField()).toHaveValue('for a');
  });

  it.each([
    ['the drawer is reopened', (unmount: () => void) => unmount()],
    ['the page is reloaded', reload],
  ])('keeps the reply draft after %s', async (_case, leave) => {
    setComments([comment('root')]);
    const first = await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'half a reply' } });
    leave(first.unmount);

    await renderComments();

    expect(await openReply()).toHaveValue('half a reply');
  });

  it('discards the reply draft on Cancel', async () => {
    setComments([comment('root')]);
    const first = await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'throw away' } });
    await userEvent.click(
      within(screen.getByTestId('thread-composer')).getByRole('button', { name: 'Cancel' })
    );
    reload(first.unmount);

    await renderComments();
    expect(await openReply()).toHaveValue('');
  });

  it('clears the reply draft after a successful send', async () => {
    setComments([comment('root')]);
    const first = await renderComments();
    fireEvent.change(await openReply(), { target: { value: 'sent' } });
    await send();
    await waitFor(() => expect(replyField()).toHaveValue(''));
    reload(first.unmount);

    await renderComments();
    expect(await openReply()).toHaveValue('');
  });

  it('opens the thread of a deep-linked reply', async () => {
    setComments([comment('root'), comment('reply', { parent_comment_id: 'root' })]);
    await renderComments();
    await screen.findByText('root text');

    await act(async () => {
      store.dispatch(setTargetCommentId('reply'));
    });

    const view = await screen.findByTestId('comment-thread-view');
    expect(within(view).getByText('reply text')).toBeInTheDocument();
  });

  // ─── Unread ──────────────────────────────────────────────────────────────

  const unreadThread = () => [
    comment('root', { is_unread: true, created_at: iso(0) }),
    comment('seen', { parent_comment_id: 'root', created_at: iso(1) }),
    comment('fresh', { parent_comment_id: 'root', is_unread: true, created_at: iso(2) }),
  ];
  const dots = () => document.querySelectorAll('.wl-unread-dot');

  it('marks a root comment read only once it is visible, and keeps its dot', async () => {
    setComments(unreadThread());
    await renderComments();
    await screen.findByText('root text');

    expect(await pill()).toHaveTextContent('1 new');
    expect(screen.getByTestId('new-divider')).toBeInTheDocument();
    expect(dots()).toHaveLength(1);
    expect(api.markRead).not.toHaveBeenCalled();

    await show('root');
    await waitFor(() => expect(api.markRead).toHaveBeenCalledTimes(1));
    expect(api.markRead).toHaveBeenCalledWith('task-1', {
      thread_root_id: null,
      read_until: iso(0),
    });
    expect(dots()).toHaveLength(1);
    // the replies stay unread until the thread is opened
    expect(screen.getByTestId('thread-pill')).toHaveTextContent('1 new');
    expect(api.getByTaskId).toHaveBeenCalledTimes(1);
  });

  it('marks the replies of an opened thread read and drops the dots once it is left', async () => {
    setComments(unreadThread());
    await renderComments();
    const view = await openThread();

    expect(within(view).getByTestId('new-divider')).toBeInTheDocument();
    expect(view.querySelectorAll('.wl-unread-dot')).toHaveLength(1);

    await show('fresh');
    await waitFor(() =>
      expect(api.markRead).toHaveBeenCalledWith('task-1', {
        thread_root_id: 'root',
        read_until: iso(2),
      })
    );
    expect(view.querySelectorAll('.wl-unread-dot')).toHaveLength(1);

    await back();
    expect(screen.getByTestId('thread-pill')).not.toHaveTextContent('new');
    const reopened = await openThread();
    expect(reopened.querySelectorAll('.wl-unread-dot')).toHaveLength(0);
    expect(within(reopened).queryByTestId('new-divider')).not.toBeInTheDocument();
  });

  it('sends what was seen when the thread is left before the debounce ends', async () => {
    setComments(unreadThread());
    await renderComments();
    await openThread();
    await show('fresh');
    await back();

    expect(api.markRead).toHaveBeenCalledWith('task-1', {
      thread_root_id: 'root',
      read_until: iso(2),
    });
  });

  const afterDebounce = () =>
    act(() => new Promise<void>(resolve => setTimeout(resolve, READ_DEBOUNCE_MS + 100)));

  it('keeps the replies that were never on screen unread, however far down the reader was', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `r${String(i + 1).padStart(2, '0')}`);
    setComments([
      comment('root'),
      ...ids.map((id, i) =>
        comment(id, { parent_comment_id: 'root', is_unread: true, created_at: iso(i + 1) })
      ),
    ]);
    await renderComments();
    await userEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    await screen.findByTestId('comment-thread-view');

    // "Reply" opens at the end: only the last four are on screen.
    await show(...ids.slice(16));
    await afterDebounce();
    expect(api.markRead).not.toHaveBeenCalled();
    await back();
    expect(screen.getByTestId('thread-pill')).toHaveTextContent('20 new');

    // The watermark follows the reader up to the first reply still unseen.
    await openThread();
    await show(...ids.slice(0, 5));
    await back();
    expect(api.markRead).toHaveBeenLastCalledWith('task-1', {
      thread_root_id: 'root',
      read_until: iso(5),
    });
    expect(screen.getByTestId('thread-pill')).toHaveTextContent('15 new');

    // Once the gap closes, the replies seen earlier go with it.
    await openThread();
    await show(...ids.slice(5, 16));
    await back();
    expect(api.markRead).toHaveBeenLastCalledWith('task-1', {
      thread_root_id: 'root',
      read_until: iso(20),
    });
    expect(screen.getByTestId('thread-pill')).not.toHaveTextContent('new');
  }, 20000);

  it('marks the pinned root read, but not past an older comment never seen', async () => {
    setComments([comment('older', { is_unread: true, created_at: iso(-10) }), ...unreadThread()]);
    await renderComments();
    await screen.findByText('older text');
    await act(async () => {
      store.dispatch(setTargetCommentId('fresh'));
    });
    const view = await screen.findByTestId('comment-thread-view');

    await showIn(view, 'root');
    await afterDebounce();
    expect(api.markRead).not.toHaveBeenCalled();

    await back();
    await show('older');
    await waitFor(() =>
      expect(api.markRead).toHaveBeenCalledWith('task-1', {
        thread_root_id: null,
        read_until: iso(0),
      })
    );
    expect(api.markRead).toHaveBeenCalledTimes(1);
  });

  it('marks a root read that was only seen pinned above its thread', async () => {
    setComments(unreadThread());
    await renderComments();
    await screen.findByText('root text');
    await act(async () => {
      store.dispatch(setTargetCommentId('fresh'));
    });

    await showIn(await screen.findByTestId('comment-thread-view'), 'root');
    await waitFor(() =>
      expect(api.markRead).toHaveBeenCalledWith('task-1', {
        thread_root_id: null,
        read_until: iso(0),
      })
    );
  });

  it('closes the assignee picker with Escape before the thread, wherever the focus is', async () => {
    setComments([comment('root'), comment('reply', { parent_comment_id: 'root' })]);
    await renderComments();
    const view = await openThread();
    const assign = within(view).getByRole('button', { name: /Assign/ });
    await userEvent.click(assign);
    await screen.findByRole('option', { name: /Bob/ });
    // In a browser the search field does not take the focus: it stays on the button.
    act(() => assign.focus());

    await userEvent.keyboard('{Escape}');
    expect(threadView()).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(threadView()).not.toBeInTheDocument();
  });

  it('raises the badge for a live reply instead of opening the thread', async () => {
    const base = [
      comment('root'),
      comment('r1', { parent_comment_id: 'root', created_at: iso(1) }),
    ];
    setComments(base);
    await renderComments();
    expect(await pill()).not.toHaveTextContent('new');

    setComments([
      ...base,
      comment('r2', { parent_comment_id: 'root', is_unread: true, created_at: iso(2) }),
    ]);
    await refetch();

    await waitFor(() =>
      expect(screen.getByTestId('thread-pill')).toHaveTextContent(/2 replies.*1 new/)
    );
    expect(threadView()).not.toBeInTheDocument();
    expect(screen.queryByText('r2 text')).not.toBeInTheDocument();
    expect(api.markRead).not.toHaveBeenCalled();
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
        assignee: {
          id: 'user-2',
          team_member_id: 'tm-2',
          name: 'Bob',
          email: null,
          avatar_url: null,
        },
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

  it('shows resolved threads in the feed with their pill, without a toggle', async () => {
    setComments([
      comment('open-root', { created_at: iso(0) }),
      resolved('done-root', { created_at: iso(5) }),
      comment('done-reply', { parent_comment_id: 'done-root', created_at: iso(6) }),
    ]);
    await renderComments();

    expect(await screen.findByText('done-root text')).toBeInTheDocument();
    expect(screen.getByTestId('thread-pill')).toBeInTheDocument();
    expect(screen.getByText('open-root text')).toBeInTheDocument();
    expect(screen.getByText(/^Resolved by Alice · /)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByText(/Show resolved/)).not.toBeInTheDocument();
    expect(screen.queryByText('All threads are resolved.')).not.toBeInTheDocument();
  });

  const commentItem = (id: string) => document.getElementById(`comment-${id}`) as HTMLElement;
  const headerOf = (id: string) =>
    commentItem(id).querySelector('.wl-comment-header') as HTMLElement;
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
    await screen.findByText('regular text');

    const check = (id: string) => {
      const item = commentItem(id);
      expect(item).toHaveClass('wl-comment-item');
      expect(item.querySelectorAll(':scope > .comment-wrapper > .wl-comment-header')).toHaveLength(
        1
      );
      expect(item.querySelectorAll(':scope > .comment-wrapper > .wl-comment-body')).toHaveLength(1);
      expect(item.querySelectorAll(':scope > .comment-wrapper > .comment-hover-bar')).toHaveLength(
        1
      );
      expect(headerOf(id).querySelector('time')).toHaveAttribute('datetime');
    };
    ['regular', 'own', 'assigned', 'resolved'].forEach(check);
    await openThread();
    check('reply');
  });

  it('puts Assign, Reply and Resolve in the header of an open root, and none on a reply', async () => {
    setComments([
      comment('root'),
      comment('reply', { parent_comment_id: 'root', created_at: iso(1) }),
    ]);
    await renderComments();
    await screen.findByText('root text');

    expect(headerControls('root')).toEqual(['Assign', 'Reply', 'Resolve']);
    await openThread();
    // the pinned root has no Reply: the composer is right there
    expect(headerControls('root')).toEqual(['Assign', 'Resolve']);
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
    expect(screen.getByTestId('thread-pill')).toHaveTextContent('1 replies');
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
    await renderComments();
    await openThread();
    const replyEl = document.getElementById('comment-reply') as HTMLElement;
    const badge = replyEl.querySelector('.reaction') as HTMLElement;
    expect(badge).toBeTruthy();
    fireEvent.click(badge);
    await waitFor(() =>
      expect(api.updateReaction).toHaveBeenCalledWith(
        'reply',
        expect.objectContaining({ reaction_type: 'like' })
      )
    );

    const deleteBtn = replyEl
      .querySelector('.anticon-delete')
      ?.closest('button') as HTMLButtonElement;
    fireEvent.click(deleteBtn);
    fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('reply', 'task-1'));
    expect(replyEl).toHaveClass('comment-reply');
  });

  it('closes the delete confirmation with Escape before the thread', async () => {
    setComments([
      comment('root'),
      comment('reply', { parent_comment_id: 'root', user_id: 'user-1', member_name: 'Alice' }),
    ]);
    await renderComments();
    await openThread();
    const replyEl = document.getElementById('comment-reply') as HTMLElement;
    fireEvent.click(replyEl.querySelector('.anticon-delete')!.closest('button')!);
    await screen.findByRole('button', { name: 'Yes' });

    await userEvent.keyboard('{Escape}');
    expect(threadView()).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(threadView()).not.toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('closes the attachment delete confirmation with Escape before the thread', async () => {
    setComments([
      comment('root'),
      comment('reply', {
        parent_comment_id: 'root',
        attachments: [
          { id: 'file-1', name: 'totals.txt', type: 'txt', url: 'https://files/totals' },
        ],
      }),
    ]);
    await renderComments();
    await openThread();
    await userEvent.click(screen.getByTitle('Remove file'));
    await screen.findByText('Are you sure you want to delete this attachment?');

    await userEvent.keyboard('{Escape}');
    expect(threadView()).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(threadView()).not.toBeInTheDocument();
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
