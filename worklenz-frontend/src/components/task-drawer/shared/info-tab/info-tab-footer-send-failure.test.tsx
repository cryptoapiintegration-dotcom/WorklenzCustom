import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  dispatch: (() => undefined) as unknown as ReturnType<typeof Function>,
  state: {
    isGuest: false,
    readonly: false,
    members: [
      { team_member_id: 'tm-1', user_id: 'user-1', name: 'Alice', email: 'alice@example.com' },
      { team_member_id: 'tm-2', user_id: 'user-2', name: 'Bob', email: 'bob@example.com' },
    ],
  },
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
      taskDrawerReducer: {
        taskFormViewModel: {
          task: {
            created_at: null,
            updated_at: null,
            assignee_scope_readonly: mocks.state.readonly,
          },
        },
        selectedTaskId: 'task-1',
      },
      projectReducer: { projectId: 'proj-1', project: { is_guest: mocks.state.isGuest } },
      themeReducer: { mode: 'light' },
      projectMemberReducer: { currentMembersList: mocks.state.members },
    }),
}));
vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({
  getAllProjectMembers: (id: string) => ({ type: 'projectMembers/getAll', payload: id }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({
    getCurrentSession: () => ({ id: 'user-1', subscription_type: 'business' }),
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

// jsdom has no layout; ProseMirror reads these when it scrolls or handles a click.
const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
document.elementFromPoint = () => null;

const commentButton = () => screen.getByRole('button', { name: /Comment$/ });

/** Expands the composer (real editor) and returns it in Visual mode. */
const openComposer = async () => {
  render(<InfoTabFooter />);
  const visual = await screen.findByRole('textbox', { name: 'Comment input' });
  fireEvent.focus(visual);
  await userEvent.click(visual);
  await screen.findByRole('button', { name: 'Markdown' });
  return visual;
};

const markdownField = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Comment input' });
};

/** Sends twice with a failing API: the text must stay and be resent unchanged. */
const expectKeptAndResent = async (field: HTMLTextAreaElement, text: string) => {
  for (const attempt of [1, 2]) {
    await waitFor(() => expect(commentButton()).toBeEnabled());
    await userEvent.click(commentButton());
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(attempt));
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue(text);
  }
  expect(mocks.create.mock.calls.map(call => call[0].content)).toEqual([
    `<p>${text}</p>`,
    `<p>${text}</p>`,
  ]);
};

describe('InfoTabFooter failed send in Markdown mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ done: false, message: 'Server said no' });
  });

  it('keeps and resends text typed only in Markdown', async () => {
    await openComposer();
    const field = await markdownField();
    await userEvent.type(field, 'only markdown');

    await expectKeptAndResent(field, 'only markdown');
  });

  it('does not fall back to the older Visual draft', async () => {
    const visual = await openComposer();
    await userEvent.type(visual, 'first draft');
    const field = await markdownField();
    await userEvent.clear(field);
    await userEvent.type(field, 'second draft');

    await expectKeptAndResent(field, 'second draft');
  });
});
