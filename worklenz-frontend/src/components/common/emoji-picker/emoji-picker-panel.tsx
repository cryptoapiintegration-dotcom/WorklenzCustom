import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { CloseCircleFilled, SearchOutlined } from '@ant-design/icons';
import {
  COMMON_EMOJIS,
  EMOJI_CATEGORIES,
  EmojiCategoryId,
  EmojiEntry,
  loadEmojiData,
  searchEmoji,
  stripVariation,
} from './emoji-data';

export interface EmojiPickerPanelProps {
  /** Emoji of the user's own reaction, marked as pressed. */
  selected?: string;
  /** Bottom sheet on small screens: larger cells, no footer. */
  isSheet: boolean;
  onSelect: (emoji: string, byKeyboard: boolean) => void;
  /** Set by the panel: handles Escape itself (clears the search) and returns true if it did. */
  escapeRef: RefObject<(() => boolean) | null>;
}

interface Item {
  emoji: string;
  name: string;
}

interface Section {
  id: EmojiCategoryId | 'search';
  title: string;
  /** null while the emoji data is loading. */
  items: Item[] | null;
}

const SKELETON_DELAY_MS = 150;
const COLUMNS = 8;
const CELL = 36;
const SHEET_CELL = 40;
const TITLE_HEIGHT = 24;
const SIDE_PADDING = 8;
const DEFAULT_VIEW_HEIGHT = 240;
const SKELETON_ROWS = 3;

const EmojiPickerPanel = ({ selected, isSheet, onSelect, escapeRef }: EmojiPickerPanelProps) => {
  const { t, i18n } = useTranslation('common');
  const [entries, setEntries] = useState<EmojiEntry[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [isSlow, setIsSlow] = useState(false);
  const [query, setQuery] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [view, setView] = useState({ width: 0, height: DEFAULT_VIEW_HEIGHT });
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<Item | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const shouldFocusCellRef = useRef(false);

  useEffect(() => {
    let isCurrent = true;
    const timer = setTimeout(() => setIsSlow(true), SKELETON_DELAY_MS);
    loadEmojiData(i18n?.language)
      .then(data => isCurrent && setEntries(data))
      .catch(() => isCurrent && setHasFailed(true))
      .finally(() => clearTimeout(timer));
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [i18n?.language, attempt]);

  // The search field is disabled until the emoji data is there, so it can only be focused then.
  const isReady = entries !== null;
  useEffect(() => {
    // On touch screens a focused search field would open the keyboard over the emoji.
    if (!isReady || window.matchMedia?.('(pointer: coarse)').matches) return;
    // The user may already be moving through the common emoji or the categories.
    const focused = document.activeElement;
    if (gridRef.current?.contains(focused) || tabsRef.current?.contains(focused)) return;
    searchRef.current?.focus({ preventScroll: true });
  }, [isReady]);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() =>
      setView({ width: grid.clientWidth, height: grid.clientHeight || DEFAULT_VIEW_HEIGHT })
    );
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    escapeRef.current = () => {
      if (!query) return false;
      setQuery('');
      searchRef.current?.focus();
      return true;
    };
  });

  const titles: Record<EmojiCategoryId, string> = {
    common: t('emoji.category.common', { defaultValue: 'Common' }),
    smileys: t('emoji.category.smileys', { defaultValue: 'Smileys' }),
    people: t('emoji.category.people', { defaultValue: 'People' }),
    nature: t('emoji.category.nature', { defaultValue: 'Animals & nature' }),
    food: t('emoji.category.food', { defaultValue: 'Food & drink' }),
    travel: t('emoji.category.travel', { defaultValue: 'Travel & places' }),
    activities: t('emoji.category.activities', { defaultValue: 'Activities' }),
    objects: t('emoji.category.objects', { defaultValue: 'Objects' }),
    symbols: t('emoji.category.symbols', { defaultValue: 'Symbols' }),
    flags: t('emoji.category.flags', { defaultValue: 'Flags' }),
  };

  const names = useMemo(
    () => new Map((entries ?? []).map(entry => [stripVariation(entry.emoji), entry.name])),
    [entries]
  );
  const results = useMemo(() => searchEmoji(entries ?? [], query), [entries, query]);
  const isSearching = query.trim() !== '';

  const sections: Section[] = isSearching
    ? [
        {
          id: 'search',
          title: t('emoji.searchResults', { defaultValue: 'Search results' }),
          items: results,
        },
      ]
    : EMOJI_CATEGORIES.filter(category => !hasFailed || category.id === 'common').map(category => ({
        id: category.id,
        title: titles[category.id],
        items:
          category.group === undefined
            ? COMMON_EMOJIS.map(emoji => ({
                emoji,
                name: names.get(stripVariation(emoji)) ?? emoji,
              }))
            : (entries?.filter(entry => entry.group === category.group) ?? null),
      }));

  const cell = isSheet ? SHEET_CELL : CELL;
  const columns =
    isSheet && view.width > 0
      ? Math.max(1, Math.floor((view.width - 2 * SIDE_PADDING) / cell))
      : COLUMNS;

  // Flat numbering and rows of all emoji, for the arrow keys and for rendering on demand.
  const rows: { start: number; end: number }[] = [];
  const layout: (Section & { top: number; height: number; first: number; count: number })[] = [];
  let top = 0;
  let total = 0;
  for (const section of sections) {
    const count = section.items?.length ?? 0;
    const rowCount = section.items ? Math.ceil(count / columns) : SKELETON_ROWS;
    const height = TITLE_HEIGHT + rowCount * cell;
    layout.push({ ...section, top, height, first: total, count });
    for (let row = 0; row < count; row += columns) {
      rows.push({ start: total + row, end: total + Math.min(row + columns, count) });
    }
    top += height;
    total += count;
  }

  const activeTab = [...layout].reverse().find(section => section.top <= scrollTop + 1)?.id;

  useLayoutEffect(() => {
    if (!shouldFocusCellRef.current) return;
    shouldFocusCellRef.current = false;
    const target = gridRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    target?.focus();
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const changeQuery = (value: string) => {
    setQuery(value);
    setActive(0);
    setScrollTop(0);
    if (gridRef.current) gridRef.current.scrollTop = 0;
  };

  const focusCell = (index: number) => {
    if (index === active) {
      gridRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus();
      return;
    }
    shouldFocusCellRef.current = true;
    setActive(index);
  };

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rowIndex = rows.findIndex(row => active >= row.start && active < row.end);
    if (rowIndex < 0 || !(event.target as HTMLElement).dataset.index) return;
    const row = rows[rowIndex];
    const column = active - row.start;
    const inRow = (next: { start: number; end: number }) =>
      Math.min(next.start + column, next.end - 1);
    let next = active;
    if (event.key === 'ArrowRight') next = Math.min(total - 1, active + 1);
    else if (event.key === 'ArrowLeft') next = Math.max(0, active - 1);
    else if (event.key === 'ArrowDown')
      next = rows[rowIndex + 1] ? inRow(rows[rowIndex + 1]) : next;
    else if (event.key === 'ArrowUp') {
      if (!rows[rowIndex - 1]) searchRef.current?.focus();
      else next = inRow(rows[rowIndex - 1]);
    } else if (event.key === 'Home') next = row.start;
    else if (event.key === 'End') next = row.end - 1;
    else return;
    event.preventDefault();
    focusCell(next);
  };

  const scrollToSection = (index: number) => {
    const next = layout[index]?.top ?? 0;
    if (gridRef.current) gridRef.current.scrollTop = next;
    setScrollTop(next);
    setActive(layout[index]?.first ?? 0);
  };

  const handleTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const current = EMOJI_CATEGORIES.findIndex(category => category.id === activeTab);
    const next = (current + step + EMOJI_CATEGORIES.length) % EMOJI_CATEGORIES.length;
    scrollToSection(next);
    tabsRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  const searchLabel = t('emoji.search', { defaultValue: 'Search emoji' });
  const clearLabel = t('emoji.clearSearch', { defaultValue: 'Clear search' });
  const overscan = 4 * cell;

  return (
    <>
      <div className="emoji-picker-search">
        <SearchOutlined aria-hidden />
        <input
          ref={searchRef}
          type="text"
          value={query}
          disabled={!entries}
          aria-label={searchLabel}
          placeholder={searchLabel}
          onChange={event => changeQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'ArrowDown' || total === 0) return;
            event.preventDefault();
            focusCell(Math.min(active, total - 1));
          }}
        />
        {query && (
          <button
            type="button"
            className="emoji-picker-search-clear"
            aria-label={clearLabel}
            onClick={() => {
              changeQuery('');
              searchRef.current?.focus();
            }}
          >
            <CloseCircleFilled />
          </button>
        )}
      </div>

      <div ref={tabsRef} className="emoji-picker-tabs" role="tablist" onKeyDown={handleTabsKeyDown}>
        {EMOJI_CATEGORIES.map((category, index) => (
          <button
            key={category.id}
            type="button"
            role="tab"
            className="emoji-picker-tab"
            aria-label={titles[category.id]}
            title={titles[category.id]}
            aria-selected={activeTab === category.id}
            tabIndex={activeTab === category.id ? 0 : -1}
            disabled={isSearching}
            onClick={() => scrollToSection(index)}
          >
            {category.icon}
          </button>
        ))}
      </div>

      <div
        ref={gridRef}
        className="emoji-picker-grid"
        onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
        onKeyDown={handleGridKeyDown}
      >
        {isSearching && results.length === 0 ? (
          <div className="emoji-picker-message" role="status">
            <strong>{t('emoji.noResults', { defaultValue: 'No emoji found' })}</strong>
            <span>{t('emoji.noResultsHint', { defaultValue: 'Try a different word.' })}</span>
            <button type="button" onClick={() => changeQuery('')}>
              {clearLabel}
            </button>
          </div>
        ) : (
          layout.map(section => {
            const isVisible =
              (section.top + section.height >= scrollTop - overscan &&
                section.top <= scrollTop + view.height + overscan) ||
              (active >= section.first && active < section.first + section.count);
            return (
              <section key={section.id} style={{ height: section.height }}>
                <h4 className="emoji-picker-title">{section.title}</h4>
                {!section.items ? (
                  isSlow && <div className="emoji-picker-skeleton" aria-busy="true" />
                ) : isVisible ? (
                  <div
                    className="emoji-picker-cells"
                    style={{ gridTemplateColumns: `repeat(${columns}, ${cell}px)` }}
                  >
                    {section.items.map((item, position) => {
                      const index = section.first + position;
                      const isOwn =
                        selected !== undefined &&
                        stripVariation(selected) === stripVariation(item.emoji);
                      return (
                        <button
                          key={item.emoji}
                          type="button"
                          className="emoji-picker-cell"
                          style={{ width: cell, height: cell }}
                          data-index={index}
                          tabIndex={index === active ? 0 : -1}
                          aria-label={item.name}
                          aria-pressed={isOwn || undefined}
                          onMouseEnter={() => setPreview(item)}
                          onFocus={() => {
                            setActive(index);
                            setPreview(item);
                          }}
                          // A click made by Enter or Space counts no mouse presses.
                          onClick={event => onSelect(item.emoji, event.detail === 0)}
                        >
                          {item.emoji}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
        {hasFailed && (
          <div className="emoji-picker-message" role="alert">
            <span>{t('emoji.loadFailed', { defaultValue: "Couldn't load emoji." })}</span>
            <button
              type="button"
              onClick={() => {
                setHasFailed(false);
                setAttempt(value => value + 1);
              }}
            >
              {t('error.retry', { defaultValue: 'Try Again' })}
            </button>
          </div>
        )}
      </div>

      {!isSheet && (
        <div className="emoji-picker-footer" aria-hidden="true">
          {preview && (
            <>
              <span className="emoji-picker-footer-emoji">{preview.emoji}</span>
              <span className="emoji-picker-footer-name">{preview.name}</span>
            </>
          )}
        </div>
      )}
    </>
  );
};

export default EmojiPickerPanel;
