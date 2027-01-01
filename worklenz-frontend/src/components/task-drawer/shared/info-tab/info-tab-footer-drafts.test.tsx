import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const BOB = vi.hoisted(() => ({
  team_member_id: 'tm-2',
  user_id: 'user-2',
  name: 'Bob',
  email: 'bob@example.com',
}));
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  dispatch: (() => undefined) as unknown as ReturnType<typeof Function>,
  taskId: 'task-1' as string | null,
  userId: 'user-1',
  members: [] as (typeof BOB)[],
}));

vi.mock('react-i18next', async importOriginal => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
      i18n: { language: 'en' },
    }),
  };
});
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      taskDrawerReducer: { taskFormViewModel: { task: {} }, selectedTaskId: mocks.taskId },
      projectReducer: { projectId: 'proj-1', project: { is_guest: false } },
      themeReducer: { mode: 'light' },
      projectMemberReducer: { currentMembersList: mocks.members },
    }),
}));
vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({
  getAllProjectMembers: (id: string) => ({ type: 'projectMembers/getAll', payload: id }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ id: mocks.userId, subscription_type: 'business' }),
  }),
}));
vi.mock('@/utils/subscription-utils', () => ({ hasBusinessFeatureAccess: () => true }));
vi.mock('@/hooks/useAppSumoTracking', () => ({
  useAppSumoTracking: () => ({ trackAppSumoEvent: vi.fn() }),
}));
vi.mock('@/api/team-members/teamMembers.api.service', () => ({
  teamMembersApiService: { get: vi.fn().mockResolvedValue({ done: true, body: { data: [] } }) },
}));
vi.mock('@/api/tasks/task-comments.api.service', () => ({ default: { create: mocks.create } }));

import InfoTabFooter from './info-tab-footer';
import { commentDraftKey, resetCommentDraftMemory } from './comments/comment-drafts';

// jsdom has no layout; ProseMirror reads these when it scrolls or handles a click.
const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
document.elementFromPoint = () => null;

const storageKey = (taskId = 'task-1') => commentDraftKey('user-1', taskId, 'main');
const composer = () => screen.findByRole('textbox', { name: 'Comment input' });
const commentButton = () => screen.getByRole('button', { name: /Comment$/ });

const type = async (text: string) => {
  const field = await composer();
  await userEvent.click(field);
  await userEvent.type(field, text);
  return field;
};

const attach = async (name: string) => {
  await userEvent.upload(
    screen.getByTestId('composer-file-input'),
    new File(['x'], name, { type: 'text/plain' })
  );
  await screen.findByText(name);
};

/** What a page reload keeps: localStorage only. */
const reload = (unmount: () => void) => {
  unmount();
  window.dispatchEvent(new Event('pagehide'));
  resetCommentDraftMemory();
};

describe('InfoTabFooter drafts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetCommentDraftMemory();
    localStorage.clear();
    mocks.taskId = 'task-1';
    mocks.userId = 'user-1';
    mocks.members = [BOB];
    mocks.create.mockResolvedValue({ done: true });
  });

  it('keeps text, assignee and files when the composer is remounted by a tab switch', async () => {
    const first = render(<InfoTabFooter />);
    await type('half a thought');
    await userEvent.click(screen.getByRole('button', { name: /assign/i }));
    await userEvent.click(await screen.findByText('Bob'));
    await attach('notes.txt');
    first.unmount();

    render(<InfoTabFooter />);

    expect(await composer()).toHaveTextContent('half a thought');
    expect(screen.getByText('notes.txt')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(commentButton()).toBeEnabled();
  });

  it('writes to localStorage only after the debounce, without attachments', async () => {
    render(<InfoTabFooter />);
    const field = await composer();
    await userEvent.click(field);
    await attach('notes.txt');

    fireEvent.paste(field, {
      clipboardData: { getData: (kind: string) => (kind === 'text/plain' ? '**bold**' : '') },
    });
    expect(localStorage.getItem(storageKey())).toBeNull();

    await waitFor(() => expect(localStorage.getItem(storageKey())).not.toBeNull());
    const stored = localStorage.getItem(storageKey())!;
    expect(JSON.parse(stored).html).toContain('<strong>bold</strong>');
    expect(stored).not.toContain('notes.txt');
  });

  it('restores the draft after a reload and submits it, then clears it', async () => {
    const first = render(<InfoTabFooter />);
    await type('survives reload');
    await userEvent.click(screen.getByRole('button', { name: /assign/i }));
    await userEvent.click(await screen.findByText('Bob'));
    await attach('notes.txt');
    reload(first.unmount);

    render(<InfoTabFooter />);
    expect(await composer()).toHaveTextContent('survives reload');
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
    await userEvent.click(commentButton());

    await waitFor(async () => expect(await composer()).toHaveTextContent(''));
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ content: '<p>survives reload</p>', assignee_id: 'user-2' }),
      { silent: true }
    );
    expect(localStorage.getItem(storageKey())).toBeNull();
  });

  const draftForBobAndReload = async () => {
    const first = render(<InfoTabFooter />);
    await type('for Bob');
    await userEvent.click(screen.getByRole('button', { name: /assign/i }));
    await userEvent.click(await screen.findByText('Bob'));
    reload(first.unmount);
  };
  const chip = () => screen.queryByTestId('comment-assignee-chip');

  it.each([
    { list: 'is unavailable', members: [], shown: true },
    {
      list: 'no longer has them',
      members: [{ ...BOB, user_id: 'user-3', name: 'Carol' }],
      shown: false,
    },
  ])(
    'sends the restored assignee only if shown, when the member list $list',
    async ({ members, shown }) => {
      await draftForBobAndReload();
      mocks.members = members;

      render(<InfoTabFooter />);
      await composer();
      expect(Boolean(chip())).toBe(shown);
      await userEvent.click(commentButton());

      await waitFor(() => expect(mocks.create).toHaveBeenCalled());
      expect(mocks.create.mock.calls[0][0].assignee_id).toBe(shown ? 'user-2' : undefined);
    }
  );

  it('lets the user remove an assignee while the member list is unavailable', async () => {
    await draftForBobAndReload();
    mocks.members = [];

    render(<InfoTabFooter />);
    await userEvent.click(await screen.findByRole('button', { name: /remove assignee/i }));
    expect(chip()).not.toBeInTheDocument();
    await userEvent.click(commentButton());

    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('assignee_id');
  });

  it('restores a mention after a reload and sends it', async () => {
    // The global selection stub lacks what the mention command calls.
    const selection = { rangeCount: 0, removeAllRanges: vi.fn(), collapseToEnd: vi.fn() };
    vi.mocked(window.getSelection).mockReturnValue(selection as unknown as Selection);
    const first = render(<InfoTabFooter />);
    await type('ask @Bo');
    await screen.findByRole('option', { name: /Bob/ });
    await userEvent.keyboard('{Enter}');
    reload(first.unmount);

    render(<InfoTabFooter />);
    expect(await composer()).toHaveTextContent('ask @Bob');
    await userEvent.click(commentButton());

    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0].mentions).toEqual([
      { team_member_id: 'tm-2', name: 'Bob' },
    ]);
  });

  it('keeps each task and user to its own draft', async () => {
    const view = render(<InfoTabFooter />);
    await type('for task one');

    mocks.taskId = 'task-2';
    view.rerender(<InfoTabFooter />);
    expect(await composer()).toHaveTextContent('');
    await type('for task two');
    // Undo must not reach into the previous task's text.
    await userEvent.keyboard('{Control>}zzzzzzzzzzzzzzzzzzzz{/Control}');
    expect(await composer()).not.toHaveTextContent('task one');

    mocks.taskId = 'task-1';
    view.rerender(<InfoTabFooter />);
    expect(await composer()).toHaveTextContent('for task one');

    mocks.userId = 'user-9';
    view.rerender(<InfoTabFooter />);
    expect(await composer()).toHaveTextContent('');
  });

  it('keeps text and files when the send fails', async () => {
    mocks.create.mockRejectedValue(new Error('offline'));
    render(<InfoTabFooter />);
    await type('not sent yet');
    await attach('notes.txt');

    await userEvent.click(commentButton());

    await waitFor(() => expect(commentButton()).toBeEnabled());
    expect(await composer()).toHaveTextContent('not sent yet');
    expect(screen.getByText('notes.txt')).toBeInTheDocument();
  });

  it('clears the draft of the sent task when the answer arrives after the composer is gone', async () => {
    let answer: (value: { done: boolean }) => void = () => undefined;
    mocks.create.mockReturnValue(new Promise(resolve => (answer = resolve)));
    const first = render(<InfoTabFooter />);
    await type('in flight');
    await userEvent.click(commentButton());
    first.unmount();

    render(<InfoTabFooter />);
    // Still sending: it cannot be sent a second time.
    expect(await composer()).toHaveAttribute('contenteditable', 'false');
    await act(async () => answer({ done: true }));

    expect(await composer()).toHaveTextContent('');
    expect(localStorage.getItem(storageKey())).toBeNull();
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('discards the draft on Cancel', async () => {
    const first = render(<InfoTabFooter />);
    await type('throw away');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    reload(first.unmount);

    render(<InfoTabFooter />);

    expect(await composer()).toHaveTextContent('');
    expect(localStorage.getItem(storageKey())).toBeNull();
  });

  it('discards the draft when the text is emptied', async () => {
    const first = render(<InfoTabFooter />);
    const field = await type('oops');
    await userEvent.clear(field);
    reload(first.unmount);

    expect(localStorage.getItem(storageKey())).toBeNull();
  });
});
