import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockTeamMembersGet, mockDispatch, mockGetAllProjectMembers } = vi.hoisted(() => ({
  mockTeamMembersGet: vi.fn(),
  mockDispatch: vi.fn(),
  mockGetAllProjectMembers: vi.fn((projectId: string) => ({
    type: 'projectMembers/getAllProjectMembers',
    payload: projectId,
  })),
}));

const mockState = vi.hoisted(() => ({
  currentMembersList: [] as Array<{ id?: string; team_member_id?: string; name?: string }>,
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
        taskFormViewModel: { task: { created_at: null, updated_at: null } },
        selectedTaskId: 'task-1',
      },
      projectReducer: { projectId: 'proj-1' },
      themeReducer: { mode: 'light' },
      projectMemberReducer: { currentMembersList: mockState.currentMembersList },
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
    getCurrentSession: () => ({ id: 'user-1', subscription_type: 'business' }),
  }),
}));

vi.mock('@/utils/subscription-utils', () => ({
  hasBusinessFeatureAccess: () => true,
}));

vi.mock('@/hooks/useAppSumoTracking', () => ({
  useAppSumoTracking: () => ({ trackAppSumoEvent: vi.fn() }),
}));

vi.mock('@/api/team-members/teamMembers.api.service', () => ({
  teamMembersApiService: {
    get: mockTeamMembersGet,
  },
}));

vi.mock('@/api/tasks/task-comments.api.service', () => ({
  default: {
    create: vi.fn(),
  },
}));

vi.mock('@/components/common/rich-comment-editor', () => ({
  RichCommentEditor: ({ mentionOptions }: { mentionOptions: Array<{ id: string; name: string }> }) => (
    <div
      data-testid="mock-rce"
      data-mentions={JSON.stringify(mentionOptions.map(m => ({ id: m.id, name: m.name })))}
    />
  ),
}));

import InfoTabFooter from './info-tab-footer';

describe('InfoTabFooter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.currentMembersList = [];
  });

  it('loads all team members without truncating at 10 and includes GUEST members from currentMembersList', async () => {
    const twelveMembers = Array.from({ length: 12 }, (_, idx) => ({
      id: `tm-${idx + 1}`,
      name: `Member ${idx + 1}`,
      pending_invitation: false,
    }));
    mockTeamMembersGet.mockResolvedValue({ done: true, body: { data: twelveMembers } });
    mockState.currentMembersList = [
      { id: 'user-99', team_member_id: 'tm-99', name: 'Guest Member 99' },
    ];

    render(<InfoTabFooter />);

    await waitFor(() => {
      expect(mockTeamMembersGet).toHaveBeenCalledWith(1, 1000, null, null, null, true);
      expect(mockGetAllProjectMembers).toHaveBeenCalledWith('proj-1');
      expect(mockDispatch).toHaveBeenCalledWith({
        type: 'projectMembers/getAllProjectMembers',
        payload: 'proj-1',
      });
    });

    await waitFor(() => {
      const el = screen.getByTestId('mock-rce');
      const parsed = JSON.parse(el.getAttribute('data-mentions') || '[]') as Array<{
        id: string;
        name: string;
      }>;
      expect(parsed).toHaveLength(13);
      expect(parsed).toContainEqual({ id: 'tm-12', name: 'Member 12' });
      expect(parsed).toContainEqual({ id: 'tm-99', name: 'Guest Member 99' });
    });
  });
});
