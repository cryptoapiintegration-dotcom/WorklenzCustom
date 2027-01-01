import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { message } from '@/shared/antd-imports';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  dispatch: (() => undefined) as unknown as ReturnType<typeof Function>,
  editor: {} as { collapsed?: boolean; attachDisabled?: boolean; disabled?: boolean },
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
vi.mock('@/components/common/rich-comment-editor', () => ({
  RichCommentEditor: (props: any) => {
    mocks.editor = props;
    return (
      <div>
        <textarea aria-label="Add a comment..." readOnly />
        {props.attachments}
        <button type="button" data-rce-attach onClick={props.onAttach}>
          {props.attachLabel}
        </button>
      </div>
    );
  },
}));

import InfoTabFooter from './info-tab-footer';
import { resetCommentDraftMemory } from './comments/comment-drafts';

const file = (name: string, size = 2048) => new File([new Uint8Array(size)], name);
const attach = async (...files: File[]) => {
  await userEvent.upload(screen.getByTestId('composer-file-input'), files);
};

describe('InfoTabFooter composer attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A failed upload keeps its draft, which must not reach the next test.
    resetCommentDraftMemory();
    localStorage.clear();
    mocks.create.mockResolvedValue({ done: true, body: {} });
  });

  it('rests collapsed and expands when the paperclip opens the file picker', async () => {
    render(<InfoTabFooter />);
    expect(mocks.editor.collapsed).toBe(true);
    const picker = vi.spyOn(screen.getByTestId('composer-file-input'), 'click');

    await userEvent.click(screen.getByRole('button', { name: 'Attach files' }));

    expect(picker).toHaveBeenCalled();
    expect(mocks.editor.collapsed).toBe(false);
  });

  it('lists chosen files as chips and sends them with the comment', async () => {
    render(<InfoTabFooter />);
    await attach(file('notes.pdf'), file('shot.png'));

    expect(await screen.findByText('notes.pdf')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: /Comment$/ }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0].attachments.map((a: any) => a.file_name)).toEqual([
      'notes.pdf',
      'shot.png',
    ]);
    await waitFor(() => expect(screen.queryByRole('listitem')).not.toBeInTheDocument());
  });

  it('keeps the files and shows the server error once when the upload fails', async () => {
    const response = {
      status: 500,
      data: { done: false, message: 'Attachment upload failed' },
    } as AxiosResponse;
    mocks.create.mockRejectedValue(
      new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, response)
    );
    const errorToast = vi.spyOn(message, 'error');
    render(<InfoTabFooter />);
    await attach(file('shot.png'));

    await userEvent.click(screen.getByRole('button', { name: /Comment$/ }));

    await waitFor(() => expect(errorToast).toHaveBeenCalledWith('Attachment upload failed'));
    expect(errorToast).toHaveBeenCalledTimes(1);
    // The global toast is silenced, otherwise the same failure shows twice.
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), { silent: true });
    expect(screen.getByText('shot.png')).toBeInTheDocument();
  });

  it('moves focus to the next chip, then to the paperclip, as files are removed', async () => {
    render(<InfoTabFooter />);
    await attach(file('a.txt'), file('b.txt'));

    await screen.findByText('a.txt');
    await userEvent.click(screen.getAllByRole('button', { name: /Remove/ })[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: /Remove/ })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: /Remove/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Attach files' })).toHaveFocus());
  });

  it('disables the paperclip once five files are attached', async () => {
    render(<InfoTabFooter />);
    await attach(...[1, 2, 3, 4, 5].map(i => file(`${i}.txt`, 10)));

    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(5));
    expect(mocks.editor.attachDisabled).toBe(true);
  });
});
