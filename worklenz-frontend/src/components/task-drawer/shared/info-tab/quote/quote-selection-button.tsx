import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { theme } from '@/shared/antd-imports';
import { QuoteGlyph } from '@/components/common/rich-comment-editor';
import { getTextRects, placeQuoteButton } from './quote-position';
import {
  QUOTE_EVENT,
  QuoteEventDetail,
  buildQuoteHtml,
  getExcerpt,
  readQuoteSelection,
} from './quote-utils';
import './quote-selection-button.css';

/** Keyboard and touch selections are still changing: wait until they settle. */
export const SELECTION_SETTLE_MS = 250;

/**
 * The boxes of the thread view that scroll on their own and would clip the button: it is mounted
 * beside them.
 */
const SCROLL_BOX_SELECTOR = '.wl-thread-root, .wl-thread-replies';

interface QuoteTarget {
  source: HTMLElement;
  range: Range;
  host: HTMLDivElement;
}

/**
 * Floating "Quote" button for text selected in a comment or in the task description. It hands the
 * quote to the comment composer through a document event.
 */
const QuoteSelectionButton = ({ taskId }: { taskId: string | null }) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const { token } = theme.useToken();
  const [target, setTarget] = useState<QuoteTarget | null>(null);
  const targetRef = useRef<QuoteTarget | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // A tap on the button may collapse the selection before the click arrives.
  const isPressedRef = useRef(false);

  const update = useCallback((next: QuoteTarget | null) => {
    const previous = targetRef.current;
    if (previous && previous.host !== next?.host) {
      previous.host.remove();
      previous.source.closest('.comment-wrapper')?.classList.remove('has-quote-button');
    }
    next?.source.closest('.comment-wrapper')?.classList.add('has-quote-button');
    targetRef.current = next;
    setTarget(next);
  }, []);

  const showForSelection = useCallback(() => {
    const found = readQuoteSelection(window.getSelection());
    // A resolved or read-only thread has no composer to quote into.
    if (!found || !getExcerpt(found.range) || found.source.closest('[data-quote-disabled]')) {
      update(null);
      return;
    }
    let host = targetRef.current?.source === found.source ? targetRef.current.host : undefined;
    if (!host) {
      host = document.createElement('div');
      host.className = 'comment-quote-host';
      // Right after the quoted text, so that Tab reaches the button.
      const box = found.source.closest(SCROLL_BOX_SELECTOR);
      if (box) box.before(host);
      else found.source.after(host);
    }
    update({ ...found, host });
  }, [update]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isPointerDown = false;
    const isOwnEvent = (event: Event) => Boolean(buttonRef.current?.contains(event.target as Node));
    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(showForSelection, delay);
    };
    const handleSelectionChange = () => {
      if (window.getSelection()?.isCollapsed !== false) {
        clearTimeout(timer);
        if (!isPressedRef.current) update(null);
        return;
      }
      if (!isPointerDown) schedule(SELECTION_SETTLE_MS);
    };
    const handlePointerDown = (event: Event) => {
      isPressedRef.current = isOwnEvent(event);
      if (isPressedRef.current) return;
      isPointerDown = true;
      clearTimeout(timer);
      update(null);
    };
    const handlePointerUp = () => {
      if (!isPointerDown) return;
      isPointerDown = false;
      schedule(0);
    };
    // A touch long press hands the pointer over to the browser's selection handles.
    const handlePointerCancel = () => {
      isPointerDown = false;
      isPressedRef.current = false;
      schedule(SELECTION_SETTLE_MS);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      const button = buttonRef.current;
      // Hidden with its scrolled-away line, the button takes no keys.
      if (!targetRef.current || !button || button.style.visibility === 'hidden') return;
      if (event.key === 'Escape') {
        // Only the button closes; the task drawer stays open.
        clearTimeout(timer);
        update(null);
      } else if (event.key === 'Tab' && !event.shiftKey) {
        // A mouse selection leaves the focus on a container around the text, from where Tab would
        // start at its first control.
        const focused = document.activeElement;
        if (focused === button || !focused?.contains(button)) return;
        button.focus();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointerup', handlePointerUp, true);
    document.addEventListener('pointercancel', handlePointerCancel, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('pointerup', handlePointerUp, true);
      document.removeEventListener('pointercancel', handlePointerCancel, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      update(null);
    };
  }, [taskId, showForSelection, update]);

  useLayoutEffect(() => {
    const button = buttonRef.current;
    if (!target || !button) return;
    const box = target.source.closest<HTMLElement>(SCROLL_BOX_SELECTOR);

    const place = () => {
      let rects = getTextRects(target.range);
      if (rects.length === 0) return;
      const bounds =
        target.source.closest('.ant-drawer-body')?.getBoundingClientRect() ??
        new DOMRect(0, 0, window.innerWidth, window.innerHeight);
      let { top: upperBound } = bounds;
      if (box) {
        // Only the lines that the boxes around the text show: the button leaves with the rest.
        const clips = [box, target.source.closest('.wl-comment-body') ?? box].map(element =>
          element.getBoundingClientRect()
        );
        rects = rects.filter(rect =>
          clips.every(clip => rect.bottom > clip.top && rect.top < clip.bottom)
        );
        button.style.visibility = rects.length === 0 ? 'hidden' : '';
        if (rects.length === 0) return;
        // Above the replies is the pinned comment: the button goes under the line instead.
        if (box.matches('.wl-thread-replies')) upperBound = clips[0].top;
      }
      const host = target.host.getBoundingClientRect();
      const { top, left } = placeQuoteButton({
        rects,
        bounds: { top: upperBound, bottom: bounds.bottom, left: bounds.left, right: bounds.right },
        size: { width: button.offsetWidth, height: button.offsetHeight },
        isTouch: window.matchMedia?.('(pointer: coarse)').matches ?? false,
      });
      button.style.top = `${top - host.top}px`;
      button.style.left = `${left - host.left}px`;
    };

    place();
    if (!box) return;
    // The button does not scroll with a box it is not in.
    document.addEventListener('scroll', place, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', place, { capture: true });
  }, [target]);

  const quoteSelection = () => {
    const current = targetRef.current;
    isPressedRef.current = false;
    if (!current || !taskId) return;
    const { source, range } = current;
    const html = buildQuoteHtml(
      source.dataset.quoteSource === 'comment'
        ? { commentId: source.dataset.commentId ?? '', author: source.dataset.author ?? '' }
        : {
            descriptionLabel: t('taskInfoTab.comments.quoteDescription', {
              defaultValue: 'Task description',
            }),
          },
      getExcerpt(range)
    );
    update(null);
    window.getSelection()?.removeAllRanges();
    document.dispatchEvent(
      new CustomEvent<QuoteEventDetail>(QUOTE_EVENT, { detail: { taskId, html } })
    );
  };

  if (!target) return null;

  return createPortal(
    <button
      ref={buttonRef}
      type="button"
      className="comment-quote-button"
      style={{
        backgroundColor: token.colorBgContainer,
        borderColor: token.colorBorderSecondary,
      }}
      onMouseDown={event => event.preventDefault()}
      onClick={quoteSelection}
    >
      <QuoteGlyph />
      {t('taskInfoTab.comments.quote', { defaultValue: 'Quote' })}
    </button>,
    target.host
  );
};

export default QuoteSelectionButton;
