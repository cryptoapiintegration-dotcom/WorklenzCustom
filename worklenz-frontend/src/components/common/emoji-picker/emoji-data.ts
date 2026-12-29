export type EmojiCategoryId =
  | 'common'
  | 'smileys'
  | 'people'
  | 'nature'
  | 'food'
  | 'travel'
  | 'activities'
  | 'objects'
  | 'symbols'
  | 'flags';

export interface EmojiEntry {
  emoji: string;
  name: string;
  tags: string[];
  group: number;
}

/** Categories in display order; `group` is the Unicode group number used by emojibase. */
export const EMOJI_CATEGORIES: { id: EmojiCategoryId; icon: string; group?: number }[] = [
  { id: 'common', icon: '⭐' },
  { id: 'smileys', icon: '😀', group: 0 },
  { id: 'people', icon: '👋', group: 1 },
  { id: 'nature', icon: '🐻', group: 3 },
  { id: 'food', icon: '🍔', group: 4 },
  { id: 'travel', icon: '🚗', group: 5 },
  { id: 'activities', icon: '⚽', group: 6 },
  { id: 'objects', icon: '💼', group: 7 },
  { id: 'symbols', icon: '🔣', group: 8 },
  { id: 'flags', icon: '🏁', group: 9 },
];

/** Common work reactions; available before the emoji data is loaded. */
export const COMMON_EMOJIS = [
  '👍',
  '❤️',
  '🎉',
  '💪',
  '💡',
  '🤔',
  '👎',
  '😄',
  '👀',
  '✅',
  '🚀',
  '🔥',
  '🙏',
  '👏',
  '💯',
  '😮',
];

export const stripVariation = (emoji: string): string => emoji.replace(/\uFE0F/g, '');

/**
 * emojibase appends a variation selector even to characters shown as emoji by default (👍️), which
 * is not a fully-qualified emoji and would be rejected as a reaction.
 */
export const normalizeEmoji = (emoji: string): string =>
  emoji.replace(/(\p{Emoji_Presentation})\uFE0F/gu, '$1');

interface CompactEmojiData {
  unicode: string;
  label: string;
  tags?: string[];
  group?: number;
  order?: number;
}

/** Skin tone and hair components are not emoji to pick. */
const COMPONENT_GROUP = 2;

export const toEmojiEntries = (data: CompactEmojiData[]): EmojiEntry[] =>
  data
    .filter(item => item.group !== undefined && item.group !== COMPONENT_GROUP)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(item => ({
      emoji: normalizeEmoji(item.unicode),
      name: item.label,
      tags: item.tags ?? [],
      group: item.group as number,
    }));

// Every locale is its own chunk, fetched only when the picker is used.
const DATA_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  de: () => import('emojibase-data/de/compact.json'),
  en: () => import('emojibase-data/en/compact.json'),
  es: () => import('emojibase-data/es/compact.json'),
  fr: () => import('emojibase-data/fr/compact.json'),
  it: () => import('emojibase-data/it/compact.json'),
  pl: () => import('emojibase-data/pl/compact.json'),
  pt: () => import('emojibase-data/pt/compact.json'),
  ru: () => import('emojibase-data/ru/compact.json'),
  zh: () => import('emojibase-data/zh/compact.json'),
};

const cache = new Map<string, Promise<EmojiEntry[]>>();

/** Emoji data named in the UI language; English for a language without data. */
export const loadEmojiData = (language = 'en'): Promise<EmojiEntry[]> => {
  const code = language.split('-')[0];
  const locale = code in DATA_LOADERS ? code : 'en';
  let pending = cache.get(locale);
  if (!pending) {
    pending = DATA_LOADERS[locale]().then(module =>
      toEmojiEntries(module.default as CompactEmojiData[])
    );
    // A failed load can be retried.
    pending.catch(() => cache.delete(locale));
    cache.set(locale, pending);
  }
  return pending;
};

const toWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[\s:,.()'’“”_-]+/)
    .filter(Boolean);

/** Matches the start of words in names and keywords: exact name first, keywords last. */
export const searchEmoji = (entries: EmojiEntry[], query: string): EmojiEntry[] => {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const words = toWords(needle);
  const needles = words.length > 0 ? words : [needle];
  const matches = (haystack: string[]) =>
    needles.every(word => haystack.some(candidate => candidate.startsWith(word)));

  const ranked: EmojiEntry[][] = [[], [], []];
  for (const entry of entries) {
    const name = entry.name.toLowerCase();
    const nameWords = toWords(name);
    if (name === needle) ranked[0].push(entry);
    else if (name.startsWith(needle) || matches(nameWords)) ranked[1].push(entry);
    else if (matches([...nameWords, ...entry.tags.flatMap(toWords)])) ranked[2].push(entry);
  }
  return ranked.flat();
};
