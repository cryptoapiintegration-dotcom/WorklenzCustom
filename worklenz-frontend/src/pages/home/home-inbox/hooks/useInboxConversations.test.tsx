import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { useInboxConversations } from './useInboxConversations';

const clientChats = vi.hoisted(() => ({
  result: {} as { data?: unknown; isError?: boolean },
  refetch: vi.fn(),
}));
vi.mock('@/api/client-portal/client-portal-api', () => ({
  useGetOrganizationChatsQuery: () => ({
    isLoading: false,
    refetch: clientChats.refetch,
    ...clientChats.result,
  }),
}));

vi.mock('@/api/projects/comments/project-comments.api.service', () => ({
  projectCommentsApiService: {
    getInboxConversations: vi.fn(),
    markConversationRead: vi.fn(),
  },
}));

vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ id: 'u1' }) }),
}));
vi.mock('@/hooks/useAppSelector', () => ({ useAppSelector: () => [] }));

const getConversations = vi.mocked(projectCommentsApiService.getInboxConversations);

const row = {
  id: 'p1',
  name: 'Web app',
  color_code: '#000000',
  last_comment_id: 'c1',
  last_preview: 'Hello',
  last_at: '2027-01-01T10:00:00Z',
  author_name: 'Alice',
  unread_count: 0,
};

const render = () => renderHook(() => useInboxConversations({ threadVisible: true }));

describe('useInboxConversations load failures', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clientChats.result = { data: [] };
  });

  it.each([
    ['a rejected request', () => getConversations.mockRejectedValueOnce(new Error('offline'))],
    ['done: false', () => getConversations.mockResolvedValueOnce({ done: false, body: [] })],
  ])('reports the project chats as failed on %s and loads them on retry', async (_name, fail) => {
    fail();
    const { result } = render();

    await waitFor(() => expect(result.current.projectsFailed).toBe(true));
    expect(result.current.clientsFailed).toBe(false);

    getConversations.mockResolvedValue({ done: true, body: [row] });
    act(() => result.current.retryFailed());

    await waitFor(() => expect(result.current.allConversations).toHaveLength(1));
    expect(result.current.projectsFailed).toBe(false);
  });

  it.each([
    ['a query error', { isError: true }],
    ['done: false', { data: { done: false } }],
  ])(
    'reports the client chats as failed on %s and refetches them on retry',
    async (_name, answer) => {
      clientChats.result = answer;
      getConversations.mockResolvedValue({ done: true, body: [] });
      const { result } = render();

      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.clientsFailed).toBe(true);
      expect(result.current.projectsFailed).toBe(false);

      act(() => result.current.retryFailed());

      expect(clientChats.refetch).toHaveBeenCalledTimes(1);
      expect(getConversations).toHaveBeenCalledTimes(1);
    }
  );
});
