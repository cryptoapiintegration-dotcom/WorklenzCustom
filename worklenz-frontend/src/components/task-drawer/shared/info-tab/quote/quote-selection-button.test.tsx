import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import QuoteSelectionButton, { SELECTION_SETTLE_MS } from './quote-selection-button';
import { QUOTE_EVENT } from './quote-utils';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/components/common/rich-comment-editor', () => ({ QuoteGlyph: () => null }));

const selectText = () => {
  const range = document.createRange();
  range.selectNodeContents(screen.getByText('quoted words'));
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  act(() => {
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(SELECTION_SETTLE_MS);
  });
};

const renderPage = () => {
  vi.useFakeTimers();
  render(
    <div className="comment-wrapper">
      <div data-quote-source="comment" data-comment-id="c-1" data-author="Bob">
        <p>quoted words</p>
      </div>
      <QuoteSelectionButton taskId="task-1" />
    </div>
  );
};

// The shared test setup stubs window.getSelection; these tests need the real one.
beforeEach(() => {
  vi.mocked(window.getSelection).mockImplementation(() => document.getSelection());
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
});

describe('QuoteSelectionButton', () => {
  it('sends the selection as a quote for the open task', () => {
    renderPage();
    const listener = vi.fn();
    document.addEventListener(QUOTE_EVENT, listener);
    selectText();

    const button = screen.getByRole('button', { name: 'Quote' });
    expect(button.closest('.comment-quote-host')?.previousElementSibling).toHaveAttribute(
      'data-quote-source'
    );
    fireEvent.click(button);

    expect(listener.mock.calls[0][0].detail).toEqual({
      taskId: 'task-1',
      html: '<blockquote><p><a href="/worklenz/c/c-1">Bob</a></p><p>quoted words</p></blockquote>',
    });
    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
    document.removeEventListener(QUOTE_EVENT, listener);
  });

  it('closes on Escape without letting the key reach the drawer', () => {
    renderPage();
    const drawerKeyDown = vi.fn();
    document.body.addEventListener('keydown', drawerKeyDown);
    selectText();

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
    expect(drawerKeyDown).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', drawerKeyDown);
  });
});
