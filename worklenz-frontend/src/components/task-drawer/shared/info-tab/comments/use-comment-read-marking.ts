import { useCallback, useEffect, useRef } from 'react';

/** Comments that become visible within this window go into one request. */
export const READ_DEBOUNCE_MS = 500;

const THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

/** The boxes that scroll comments: the replies, the pinned root and the drawer body under the feed. */
const SCROLLER_SELECTOR = '[data-comment-scroller], .wl-thread-root, .ant-drawer-body';

/** The height of the list a comment scrolls in, as far as the screen shows it. */
const listHeight = (entry: IntersectionObserverEntry) => {
  const screen = entry.rootBounds?.height ?? window.innerHeight;
  return Math.min(screen, entry.target.closest(SCROLLER_SELECTOR)?.clientHeight || screen);
};

/** Half of the comment, or for a tall one half of the list. */
const isSeen = (entry: IntersectionObserverEntry) =>
  entry.isIntersecting &&
  (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= listHeight(entry) / 2);

export interface IReadBatch {
  taskId: string;
  /** Null for the root comments of the feed. */
  threadRootId: string | null;
  ids: string[];
  /** `created_at` of the newest comment with no unseen one before it. */
  readUntil: string;
}

export interface IPendingComment {
  id: string;
  createdAt: string;
}

interface Options {
  /** Holds the items; unread ones carry `data-unread-id`. */
  container: HTMLElement | null;
  /** A second place of the same scope: the root pinned above an open thread. */
  pinnedContainer?: HTMLElement | null;
  taskId?: string;
  threadRootId: string | null;
  /** The unread comments of the scope, oldest first. */
  pending: IPendingComment[];
  onSeen: (batch: IReadBatch) => void;
}

/**
 * Reports unread comments once they are actually visible. The server keeps one watermark per scope,
 * which reads everything before it: it never passes a comment that has not been seen yet.
 */
export const useCommentReadMarking = ({
  container,
  pinnedContainer = null,
  taskId,
  threadRootId,
  pending,
  onSeen,
}: Options) => {
  const batchRef = useRef<IReadBatch | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Also holds the comments that wait behind an unseen older one. */
  const seenRef = useRef(new Set<string>());
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  // Changes whenever the set of unread items does, so that new ones get observed.
  const pendingKey = pending.map(item => item.id).join();

  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    const batch = batchRef.current;
    batchRef.current = null;
    if (batch) onSeenRef.current(batch);
  }, []);

  // Leaving the view sends what was already seen.
  useEffect(() => flush, [taskId, threadRootId, flush]);

  useEffect(() => {
    const containers = [container, pinnedContainer].filter(
      (element): element is HTMLElement => element !== null
    );
    if (!containers.length || !taskId || !pendingKey) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const scope = pendingRef.current;
    const seen = seenRef.current;

    /** Queues the oldest comments of the scope that have all been seen. */
    const queueSeen = () => {
      const unseen = scope.find(item => !seen.has(item.id));
      const limit = unseen ? Date.parse(unseen.createdAt) : Infinity;
      const covered = scope.filter(item => Date.parse(item.createdAt) < limit);
      if (!covered.length) return;
      const readUntil = covered[covered.length - 1].createdAt;
      const batch = (batchRef.current ??= { taskId, threadRootId, ids: [], readUntil });
      batch.ids = [...new Set([...batch.ids, ...covered.map(item => item.id)])];
      if (Date.parse(readUntil) > Date.parse(batch.readUntil)) batch.readUntil = readUntil;
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, READ_DEBOUNCE_MS);
    };

    // The observer reports only when the visible share of a comment crosses a threshold, which one
    // many times taller than its list may never do: those are measured again as the list scrolls.
    const tall = new Set<Element>();
    const observer = new IntersectionObserver(
      entries => {
        if (document.visibilityState === 'hidden') return;
        let hasSeen = false;
        for (const entry of entries) {
          const { unreadId } = (entry.target as HTMLElement).dataset;
          if (!unreadId) continue;
          if (!isSeen(entry)) {
            if (entry.boundingClientRect.height > listHeight(entry)) tall.add(entry.target);
            continue;
          }
          observer.unobserve(entry.target);
          tall.delete(entry.target);
          seen.add(unreadId);
          hasSeen = true;
        }
        if (hasSeen) queueSeen();
      },
      { threshold: THRESHOLDS }
    );
    const measureTall = () =>
      tall.forEach(item => {
        observer.unobserve(item);
        observer.observe(item);
      });
    const observeAll = () => {
      observer.disconnect();
      tall.clear();
      containers.forEach(element =>
        element.querySelectorAll('[data-unread-id]').forEach(item => observer.observe(item))
      );
    };

    // A comment that left the list (deleted) may have been the only one holding the others back.
    queueSeen();
    observeAll();
    // A comment that arrived in a background tab is seen when the tab comes back.
    document.addEventListener('visibilitychange', observeAll);
    // Scroll events do not bubble: the capture phase hears every list.
    document.addEventListener('scroll', measureTall, { capture: true, passive: true });
    return () => {
      document.removeEventListener('visibilitychange', observeAll);
      document.removeEventListener('scroll', measureTall, { capture: true });
      observer.disconnect();
    };
  }, [container, pinnedContainer, taskId, threadRootId, pendingKey, flush]);
};
