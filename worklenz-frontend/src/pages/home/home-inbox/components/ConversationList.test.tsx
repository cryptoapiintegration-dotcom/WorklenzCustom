import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InboxConversation } from '../hooks/useInboxConversations';
import ConversationList from './ConversationList';

// No i18n instance in tests: resolve each key to its `defaultValue`.
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options: { defaultValue?: string } = {}) => options.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}));

vi.mock('@/hooks/useAppSelector', () => ({ useAppSelector: () => 'light' }));
vi.mock('./ConversationListItem', () => ({
  default: ({ conversation }: { conversation: InboxConversation }) => (
    <div>{conversation.name}</div>
  ),
}));

const renderList = (props: Partial<ComponentProps<typeof ConversationList>>) =>
  render(
    <ConversationList
      conversations={[]}
      selectedId={null}
      pinnedIds={[]}
      loading={false}
      failed
      onRetry={vi.fn()}
      search=""
      onSearchChange={vi.fn()}
      onSelect={vi.fn()}
      onTogglePin={vi.fn()}
      onNewChat={vi.fn()}
      emptyTitle="No conversations yet"
      emptyDescription="Start one"
      {...props}
    />
  );

describe('ConversationList after a failed load', () => {
  it('shows an error with retry instead of the empty state', async () => {
    const onRetry = vi.fn();
    renderList({ onRetry });

    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load your chats.");
    expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps the chats that did load next to the error', () => {
    renderList({ conversations: [{ id: 'p1', name: 'Web app' } as InboxConversation] });

    expect(screen.getByText('Web app')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load your chats.");
  });
});
