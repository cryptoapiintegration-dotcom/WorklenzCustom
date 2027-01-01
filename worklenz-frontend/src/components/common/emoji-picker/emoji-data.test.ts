import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getReactionEmoji, toReactionType } from '@/shared/reaction-config';
import { serveEmojiData } from '@/test/serve-emoji-data';
import { COMMON_EMOJIS, loadEmojiData, searchEmoji, type EmojiEntry } from './emoji-data';

// The same rule the backend applies to a reaction.
const RGI_EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');

describe('emoji data', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', serveEmojiData);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it.each(['de', 'en', 'es', 'fr', 'it', 'pl', 'pt', 'ru', 'zh'])(
    'offers only fully-qualified emoji for %s',
    async locale => {
      const emojis = [...(await loadEmojiData(locale)).map(entry => entry.emoji), ...COMMON_EMOJIS];

      expect(emojis.length).toBeGreaterThan(1800);
      expect(emojis.filter(emoji => !RGI_EMOJI.test(emoji))).toEqual([]);
    }
  );

  it('falls back to English for a language without emoji data', async () => {
    expect(await loadEmojiData('alb')).toBe(await loadEmojiData('en-US'));
  });

  it('ranks the exact name first, then names and keywords', () => {
    const entry = (name: string, tags: string[] = []): EmojiEntry => ({
      emoji: name,
      name,
      tags,
      group: 0,
    });
    const entries = [
      entry('tada', ['fire']),
      entry('fire engine'),
      entry('campfire'),
      entry('fire'),
    ];

    expect(searchEmoji(entries, ' Fire ').map(found => found.name)).toEqual([
      'fire',
      'fire engine',
      'tada',
    ]);
    expect(searchEmoji(entries, '  ')).toEqual([]);
  });

  it.each([
    ['❤️', 'love'],
    ['❤', 'love'],
    ['🚀', '🚀'],
  ])('sends the reaction %s as %s and shows it again', (emoji, type) => {
    expect(toReactionType(emoji)).toBe(type);
    expect(getReactionEmoji(type)).toBe(type === 'love' ? '❤️' : emoji);
  });
});
