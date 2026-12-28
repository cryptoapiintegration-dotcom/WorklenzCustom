import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IHomeMention } from '@/api/home-page/home-page.api.service';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { message } from '@/shared/antd-imports';
import { HomeMentionsWidget } from './HomeMentionsWidget';

// No i18n instance in tests: resolve each key to its `defaultValue`, interpolating {{vars}}.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, string> = {}) =>
      (options.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) => options[name] ?? ''),
  }),
}));

// What the feed query returns for each filter; a filter without an entry is still being fetched.
const feed = vi.hoisted(() => ({
  current: {} as Record<string, unknown[] | undefined>,
  assignedCount: 0,
  refetch: vi.fn(),
}));
vi.mock('@/api/home-page/home-page.api.service', () => ({
  useGetHomeMentionsQuery: ({ filter }: { filter: string }) => {
    const items = feed.current[filter];
    const currentData = items && { body: { items, assigned_count: feed.assignedCount } };
    return {
      data: currentData ?? { body: { items: feed.current.all, assigned_count: feed.assignedCount } },
      currentData,
      isError: false,
      refetch: feed.refetch,
    };
  },
  invalidateTags: (tags: string[]) => ({ type: 'invalidate', tags }),
}));

const dispatch = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => dispatch }));

vi.mock('@/api/tasks/task-comments.api.service', () => ({
  default: { create: vi.fn(), resolve: vi.fn() },
}));

const openTask = vi.hoisted(() => vi.fn());
vi.mock('../home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => openTask }));

const makeMention = (overrides: Partial<IHomeMention>): IHomeMention => ({
  id: 'c1',
  task_id: 't1',
  task_name: 'Fix login',
  project_id: 'p1',
  project_name: 'Web app',
  project_color: null,
  author_team_member_id: 'tm1',
  author_name: 'Alice Smith',
  author_avatar_url: null,
  excerpt: '@Me can you check this?',
  created_at: new Date().toISOString(),
  parent_comment_id: null,
  is_mention: true,
  is_assigned: false,
  can_reply: true,
  can_resolve: false,
  ...overrides,
});

const create = vi.mocked(taskCommentsApiService.create);
const resolveComment = vi.mocked(taskCommentsApiService.resolve);

beforeEach(() => {
  vi.clearAllMocks();
  feed.assignedCount = 0;
  feed.current.assigned = [];
  feed.current.mentions = [];
  feed.current.all = [
    makeMention({}),
    makeMention({
      id: 'c2',
      task_id: 't2',
      task_name: 'Ship it',
      author_team_member_id: 'tm2',
      author_name: 'Bob Jones',
      excerpt: '@Me is this ready?',
    }),
  ];
  create.mockResolvedValue({ done: true, body: {}, message: '' } as never);
  resolveComment.mockResolvedValue({ done: true, body: {}, message: '' } as never);
});

const replyBox = (name: string) => screen.getByRole('textbox', { name: `Reply to ${name}` });

describe('HomeMentionsWidget replies', () => {
  it('offers a Reply link under each comment', () => {
    render(<HomeMentionsWidget />);
    expect(screen.getByRole('button', { name: 'Reply to Alice Smith' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reply to Bob Jones' })).toBeInTheDocument();
  });

  it('replying does not open the task, but clicking the comment still does', async () => {
    const user = userEvent.setup();
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Alice Smith' }));
    expect(openTask).not.toHaveBeenCalled();

    await user.click(screen.getByText('@Me can you check this?'));
    expect(openTask).toHaveBeenCalledWith('t1', 'p1', 'c1');
  });

  it('opens a reply box that starts with an @mention of its author and says where the reply goes', async () => {
    const user = userEvent.setup();
    render(<HomeMentionsWidget />);
    await user.click(screen.getByRole('button', { name: 'Reply to Alice Smith' }));

    expect(replyBox('Alice Smith')).toHaveValue('@Alice Smith ');
    expect(screen.getByText('Posted as a comment on “Fix login”.')).toBeInTheDocument();
    // Nothing but the @mention is not a reply yet.
    expect(screen.getByRole('button', { name: 'Reply' })).toBeDisabled();
  });

  it('posts the reply in that comment’s thread, mentioning its author', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    document.addEventListener('task-comment-create', onCreated);
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Alice Smith' }));
    await user.type(replyBox('Alice Smith'), 'Looking now!');
    await user.click(screen.getByRole('button', { name: 'Reply' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith({
      task_id: 't1',
      parent_comment_id: 'c1',
      content: '@Alice Smith Looking now!',
      mentions: [{ team_member_id: 'tm1', name: 'Alice Smith' }],
      attachments: [],
    });
    // An open task drawer for that task is told, so it shows the new comment.
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect((onCreated.mock.calls[0][0] as CustomEvent).detail).toEqual({ taskId: 't1' });
    // And the box goes away, leaving the Reply link again.
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(screen.getByRole('button', { name: 'Reply to Alice Smith' })).toBeInTheDocument();
    document.removeEventListener('task-comment-create', onCreated);
  });

  it('does not notify the author when the @mention has been deleted from the reply', async () => {
    const user = userEvent.setup();
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Bob Jones' }));
    const box = replyBox('Bob Jones');
    await user.clear(box);
    await user.type(box, 'Done, thanks');
    await user.click(screen.getByRole('button', { name: 'Reply' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith({
      task_id: 't2',
      parent_comment_id: 'c2',
      content: 'Done, thanks',
      mentions: [],
      attachments: [],
    });
  });

  it('keeps what was typed when the reply could not be posted, and lets it be sent again', async () => {
    const user = userEvent.setup();
    create.mockRejectedValueOnce(new Error('network'));
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Alice Smith' }));
    await user.type(replyBox('Alice Smith'), 'Will do');
    await user.click(screen.getByRole('button', { name: 'Reply' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(replyBox('Alice Smith')).toHaveValue('@Alice Smith Will do');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reply' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('cancels without posting, and has one reply box open at a time', async () => {
    const user = userEvent.setup();
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Alice Smith' }));
    await user.click(screen.getByRole('button', { name: 'Reply to Bob Jones' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(replyBox('Bob Jones')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('answers a reply in the thread it belongs to', async () => {
    const user = userEvent.setup();
    feed.current.all = [makeMention({ id: 'r1', parent_comment_id: 'root1' })];
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Alice Smith' }));
    await user.type(replyBox('Alice Smith'), 'On it');
    await user.click(screen.getByRole('button', { name: 'Reply' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ parent_comment_id: 'root1' }));
  });
});

describe('HomeMentionsWidget feed', () => {
  it.each([
    { kind: 'assigned only', is_assigned: true, is_mention: false, badges: ['Assigned'] },
    { kind: 'mention only', is_assigned: false, is_mention: true, badges: ['Mention'] },
    { kind: 'both', is_assigned: true, is_mention: true, badges: ['Assigned', 'Mention'] },
  ])('badges a comment that is $kind', ({ is_assigned, is_mention, badges }) => {
    feed.current.all = [makeMention({ is_assigned, is_mention })];
    render(<HomeMentionsWidget />);

    expect(screen.getByText('Comments for me')).toBeInTheDocument();
    expect(screen.queryAllByText(/^(Assigned|Mention)$/).map(badge => badge.textContent)).toEqual(badges);
  });

  it('counts the assigned comments and shows the list of the chosen filter', async () => {
    const user = userEvent.setup();
    feed.assignedCount = 3;
    feed.current.assigned = [makeMention({ id: 'a1', excerpt: 'Yours to sort out', is_assigned: true })];
    render(<HomeMentionsWidget />);
    expect(screen.getByRole('radio', { name: 'All' })).toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'Assigned to me (3)' }));

    expect(screen.getByText('Yours to sort out')).toBeInTheDocument();
    expect(screen.queryByText('@Me can you check this?')).toBeNull();
  });

  it('does not show the previous filter’s comments while the chosen one loads', async () => {
    const user = userEvent.setup();
    feed.current.mentions = undefined;
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('radio', { name: 'Mentions' }));

    expect(screen.queryByText('@Me can you check this?')).toBeNull();
    expect(screen.queryByText('No one has mentioned you in a comment yet.')).toBeNull();
  });

  it.each([
    { filter: 'All', text: 'No comments are waiting for you.' },
    { filter: 'Assigned to me (0)', text: 'No open comments are assigned to you.' },
    { filter: 'Mentions', text: 'No one has mentioned you in a comment yet.' },
  ])('has its own empty state for "$filter"', async ({ filter, text }) => {
    const user = userEvent.setup();
    feed.current.all = [];
    render(<HomeMentionsWidget />);

    await user.click(screen.getByRole('radio', { name: filter }));

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('offers only the actions the server would accept', () => {
    feed.current.all = [
      makeMention({ is_assigned: true, can_reply: false, can_resolve: false }),
      makeMention({ id: 'c2', author_name: 'Bob Jones', is_assigned: false, can_resolve: true }),
    ];
    render(<HomeMentionsWidget />);

    expect(screen.queryByRole('button', { name: 'Reply to Alice Smith' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Resolve/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reply to Bob Jones' })).toBeInTheDocument();
  });
});

describe('HomeMentionsWidget resolve', () => {
  const resolveButton = () => screen.getByRole('button', { name: 'Resolve comment from Alice Smith' });

  beforeEach(() => {
    feed.current.all = [makeMention({ is_assigned: true, can_resolve: true })];
  });

  it('resolves in one click, reloads the feed and tells an open drawer', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    document.addEventListener('task-comment-create', onChanged);
    render(<HomeMentionsWidget />);

    await user.click(resolveButton());

    await waitFor(() => expect(feed.refetch).toHaveBeenCalledTimes(1));
    expect(resolveComment).toHaveBeenCalledWith('c1');
    expect(dispatch).toHaveBeenCalledWith({ type: 'invalidate', tags: ['homeMentions'] });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(openTask).not.toHaveBeenCalled();
    document.removeEventListener('task-comment-create', onChanged);
  });

  it.each([
    { failure: 'refused', arrange: () => resolveComment.mockResolvedValue({ done: false } as never) },
    { failure: 'unreachable', arrange: () => resolveComment.mockRejectedValue(new Error('network')) },
  ])('says so and keeps the comment when the server is $failure', async ({ arrange }) => {
    const user = userEvent.setup();
    const showError = vi.spyOn(message, 'error');
    arrange();
    render(<HomeMentionsWidget />);

    await user.click(resolveButton());

    await waitFor(() =>
      expect(showError).toHaveBeenCalledWith("Couldn't resolve the comment. Please try again.")
    );
    expect(screen.getByText('@Me can you check this?')).toBeInTheDocument();
    expect(feed.refetch).not.toHaveBeenCalled();
    await waitFor(() => expect(resolveButton()).toBeEnabled());
  });
});
