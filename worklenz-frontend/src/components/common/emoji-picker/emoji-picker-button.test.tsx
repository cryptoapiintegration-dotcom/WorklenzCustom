import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { serveEmojiData } from '@/test/serve-emoji-data';
import EmojiPickerButton from './emoji-picker-button';

const ui = vi.hoisted(() => ({ language: 'en' }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? _key),
    i18n: { language: ui.language },
  }),
}));

const openPicker = async (selected?: string) => {
  const onSelect = vi.fn();
  const onOuterKeyDown = vi.fn();
  document.addEventListener('keydown', onOuterKeyDown);
  render(<EmojiPickerButton label="Add reaction" selected={selected} onSelect={onSelect} />);
  const button = screen.getByRole('button', { name: 'Add reaction' });
  await userEvent.click(button);
  const picker = await screen.findByRole('dialog', { name: 'Emoji picker' });
  const search = await within(picker).findByRole('textbox', { name: 'Search emoji' });
  await vi.waitFor(() => expect(search).toBeEnabled());
  return { button, picker, search, onSelect, onOuterKeyDown };
};

describe('EmojiPickerButton', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', serveEmojiData);
  });
  afterEach(() => {
    ui.language = 'en';
    vi.unstubAllGlobals();
  });

  it('downloads the emoji data again on Retry after a failure', async () => {
    // A locale the other tests have not cached.
    ui.language = 'pl';
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', request);
    render(<EmojiPickerButton label="Add reaction" onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add reaction' }));
    const retry = await screen.findByRole('button', { name: 'Try Again' });

    request.mockImplementation(async (...args: unknown[]) => serveEmojiData(args[0] as string));
    await userEvent.click(retry);

    const search = screen.getByRole('textbox', { name: 'Search emoji' });
    await vi.waitFor(() => expect(search).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('finds an emoji by name and sends it, leaving no focus on the button after a mouse choice', async () => {
    const { button, picker, search, onSelect } = await openPicker();

    await userEvent.type(search, 'rocket');
    await userEvent.click(within(picker).getByRole('button', { name: 'rocket' }));

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('🚀');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveFocus();
  });

  it.each([
    ['a mouse choice', 'rocket'],
    ['a click on its button', 'Add reaction'],
  ])('returns the focus to where it was after %s', async (_case, target) => {
    render(
      <>
        <input aria-label="before" />
        <EmojiPickerButton label="Add reaction" onSelect={vi.fn()} />
      </>
    );
    const before = screen.getByRole('textbox', { name: 'before' });
    before.focus();
    const button = screen.getByRole('button', { name: 'Add reaction' });
    await userEvent.click(button);
    const picker = await screen.findByRole('dialog', { name: 'Emoji picker' });
    const search = await within(picker).findByRole('textbox', { name: 'Search emoji' });
    await vi.waitFor(() => expect(search).toHaveFocus());

    await userEvent.type(search, 'rocket');
    await userEvent.click(screen.getByRole('button', { name: target }));

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(before).toHaveFocus();
  });

  it('marks the own reaction and is usable from the keyboard', async () => {
    const { button, picker, search, onSelect } = await openPicker('❤️');

    // Listed both under Common and under its own category.
    for (const heart of within(picker).getAllByRole('button', { name: 'red heart' })) {
      expect(heart).toHaveAttribute('aria-pressed', 'true');
    }
    expect(search).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}{Enter}');

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('❤️');
    expect(button).toHaveFocus();
  });

  it('clears the search on Escape, then closes, keeping the key from the drawer', async () => {
    const { button, picker, search, onOuterKeyDown } = await openPicker();

    await userEvent.type(search, 'zzzz');
    expect(within(picker).getByRole('status')).toHaveTextContent('No emoji found');
    onOuterKeyDown.mockClear();

    await userEvent.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(button).toHaveAttribute('aria-expanded', 'true');

    await userEvent.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
    expect(onOuterKeyDown).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onOuterKeyDown);
  });
});
