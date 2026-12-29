import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EmojiPickerButton from './emoji-picker-button';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? _key),
    i18n: { language: 'en' },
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
  it('finds an emoji by name, sends it and returns the focus', async () => {
    const { button, picker, search, onSelect } = await openPicker();

    await userEvent.type(search, 'rocket');
    await userEvent.click(within(picker).getByRole('button', { name: 'rocket' }));

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('🚀');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('marks the own reaction and is usable from the keyboard', async () => {
    const { picker, search, onSelect } = await openPicker('❤️');

    // Listed both under Common and under its own category.
    for (const heart of within(picker).getAllByRole('button', { name: 'red heart' })) {
      expect(heart).toHaveAttribute('aria-pressed', 'true');
    }
    expect(search).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}{Enter}');

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('❤️');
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
