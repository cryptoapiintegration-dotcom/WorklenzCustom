import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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
          task: { created_at: null, updated_at: null, assignee_scope_readonly: mocks.state.readonly },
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
  RichCommentEditor: ({ value, onChange }: any) => (
    <textarea
      aria-label="Add a comment..."
      value={value}
      onChange={e => onChange?.({ html: e.target.value, text: e.target.value, mentions: [] })}
    />
  ),
}));

import InfoTabFooter from './info-tab-footer';

const expandComposer = async () => {
  const editor = screen.getByRole('textbox', { name: 'Add a comment...' });
  fireEvent.click(editor);
  const expanded = await screen.findByRole('button', { name: /Comment$/ });
  return expanded;
};

describe('InfoTabFooter comment assignee', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.isGuest = false;
    mocks.state.readonly = false;
    mocks.create.mockResolvedValue({ done: true, body: {} });
  });

  it('sends assignee_id (users.id) with the new comment and clears it after sending', async () => {
    render(<InfoTabFooter />);
    await expandComposer();
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a comment...' }), {
      target: { value: '<p>hi</p>' },
    });

    await userEvent.click(screen.getByRole('button', { name: /Assign/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Bob/ }));
    expect(await screen.findByTestId('comment-assignee-chip')).toHaveTextContent('Bob');

    await userEvent.click(screen.getByRole('button', { name: /Comment$/ }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ task_id: 'task-1', content: '<p>hi</p>', assignee_id: 'user-2' }),
      { silent: true }
    );

    // The footer collapses after sending; re-open and verify the assignee was cleared
    await waitFor(() => expect(screen.queryByTestId('comment-assignee-chip')).not.toBeInTheDocument());
    await expandComposer();
    expect(screen.queryByTestId('comment-assignee-chip')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a comment...' }), {
      target: { value: '<p>second</p>' },
    });
    await userEvent.click(screen.getByRole('button', { name: /Comment$/ }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1][0]).not.toHaveProperty('assignee_id');
  });

  it('does not send assignee_id when no assignee is selected', async () => {
    render(<InfoTabFooter />);
    await expandComposer();
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a comment...' }), {
      target: { value: '<p>plain</p>' },
    });
    await userEvent.click(screen.getByRole('button', { name: /Comment$/ }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('assignee_id');
  });

  it('hides the Assign control for guests', async () => {
    mocks.state.isGuest = true;
    render(<InfoTabFooter />);
    await expandComposer();
    expect(screen.queryByRole('button', { name: /Assign/ })).not.toBeInTheDocument();
  });

  it('hides the Assign control for assignee-scope read-only users', async () => {
    mocks.state.readonly = true;
    render(<InfoTabFooter />);
    await expandComposer();
    expect(screen.queryByRole('button', { name: /Assign/ })).not.toBeInTheDocument();
  });
});
