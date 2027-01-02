import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowLeftOutlined, LockOutlined, CheckCircleFilled } from '@ant-design/icons';
import { TFunction } from 'i18next';

/** Open dropdowns of the drawer header close themselves on Escape and let the event through. */
const OPEN_DROPDOWN_SELECTOR = [
  '.ant-dropdown:not(.ant-dropdown-hidden)',
  '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
  '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
].join(',');

/** How close to the end still counts as reading the newest reply. */
const END_SLACK_PX = 24;

interface TaskCommentThreadViewProps {
  t: TFunction;
  themeMode: string;
  rootId: string;
  viewRef: React.RefObject<HTMLDivElement | null>;
  /** The scrolling list of replies. */
  repliesRef: (element: HTMLDivElement | null) => void;
  /** The pinned root comment, or the placeholder of a hidden one. */
  root: React.ReactNode;
  rootRef: (element: HTMLDivElement | null) => void;
  replyCountLabel: string;
  replyCount: number;
  /** List items, oldest first. */
  replies: React.ReactNode;
  /** Takes the place of the composer in a resolved or read-only thread. */
  notice?: { kind: 'resolved' | 'locked'; text: string; action?: React.ReactNode };
  /** No composer to quote into. */
  isQuoteDisabled: boolean;
  /** Set when "Reply" opened the view: the composer takes the focus instead of Back. */
  focusComposer: boolean;
  /** Escape that no popover, suggestion list or editor claimed. */
  onEscape: () => void;
  onBack: () => void;
}

/** One thread in place of the drawer body: back bar, pinned root and the replies. */
const TaskCommentThreadView = ({
  t,
  themeMode,
  rootId,
  viewRef,
  repliesRef,
  root,
  rootRef,
  replyCountLabel,
  replyCount,
  replies,
  notice,
  isQuoteDisabled,
  focusComposer,
  onEscape,
  onBack,
}: TaskCommentThreadViewProps) => {
  const backRef = useRef<HTMLButtonElement>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const isAtEndRef = useRef(false);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  // Stable, so that React does not detach and attach it on every render.
  const setScroller = useCallback(
    (element: HTMLDivElement | null) => {
      scrollerRef.current = element;
      repliesRef(element);
    },
    [repliesRef]
  );

  const scrollToEnd = () => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  };

  // Opens at the first unread reply, else at the end.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const divider = focusComposer ? null : scroller.querySelector('.wl-new-divider');
    if (divider) {
      scroller.scrollTop +=
        divider.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    } else {
      scrollToEnd();
      isAtEndRef.current = true;
    }
    if (!focusComposer) backRef.current?.focus({ preventScroll: true });
    // Only the state on opening matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stays at the end when the composer grows or a reply arrives.
  useLayoutEffect(() => {
    if (isAtEndRef.current) scrollToEnd();
  }, [replyCount]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (isAtEndRef.current) scrollToEnd();
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // The reply just sent is shown, wherever the list was scrolled to.
    const followOwnReply = () => {
      isAtEndRef.current = true;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (document.querySelector(OPEN_DROPDOWN_SELECTOR)) return;
      event.preventDefault();
      onEscapeRef.current();
    };
    document.addEventListener('task-comment-create', followOwnReply);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('task-comment-create', followOwnReply);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <div
      ref={viewRef}
      className={`task-view-comments wl-thread-view theme-${themeMode}`}
      data-testid="comment-thread-view"
      data-thread-id={rootId}
      data-quote-disabled={isQuoteDisabled || undefined}
    >
      <div className="wl-thread-bar">
        <button ref={backRef} type="button" className="wl-thread-back" onClick={onBack}>
          <ArrowLeftOutlined aria-hidden />
          {t('taskInfoTab.comments.backToComments', { defaultValue: 'Back to comments' })}
        </button>
        {replyCount > 0 && <span className="wl-thread-bar-count">{replyCountLabel}</span>}
      </div>

      <div ref={rootRef} className="wl-thread-root">
        {root}
      </div>

      <div
        ref={setScroller}
        className="wl-thread-replies"
        data-comment-scroller
        onScroll={event => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          isAtEndRef.current = scrollHeight - scrollTop - clientHeight <= END_SLACK_PX;
        }}
      >
        {replyCount > 0 ? (
          <ul className="wl-thread-replies-list" aria-label={replyCountLabel}>
            {replies}
          </ul>
        ) : (
          <p className="wl-thread-empty">
            {t('taskInfoTab.comments.noRepliesYet', { defaultValue: 'No replies yet' })}
          </p>
        )}
      </div>

      {notice && (
        <div className="wl-thread-notice" role="note" data-testid="thread-notice">
          {notice.kind === 'resolved' ? (
            <CheckCircleFilled className="wl-thread-notice-resolved" aria-hidden />
          ) : (
            <LockOutlined aria-hidden />
          )}
          <span className="wl-thread-notice-text">{notice.text}</span>
          {notice.action}
        </div>
      )}
    </div>
  );
};

export default TaskCommentThreadView;
