import { useCallback, useEffect, useRef } from 'react';

/** Comments that become visible within this window go into one request. */
export const READ_DEBOUNCE_MS = 500;

const THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

/** Half of the comment, or for a tall one half of the screen. */
const isSeen = (entry: IntersectionObserverEntry) =>
  entry.isIntersecting &&
  (entry.intersectionRatio >= 0.5 ||
    entry.intersectionRect.height >= (entry.rootBounds?.height ?? window.innerHeight) / 2);

export interface IReadBatch {
  taskId: string;
  /** Null for the root comments of the feed. */
  threadRootId: string | null;
  ids: string[];
  /** `created_at` of the newest comment seen. */
  readUntil: string;
}

interface Options {
  /** Holds the items; unread ones carry `data-unread-id` and `data-created-at`. */
  container: HTMLElement | null;
  taskId?: string;
  threadRootId: string | null;
  /** Changes whenever the set of unread items does, so that new ones get observed. */
  unreadKey: string;
  onSeen: (batch: IReadBatch) => void;
}

/** Reports unread comments once they are actually visible. */
export const useCommentReadMarking = ({
  container,
  taskId,
  threadRootId,
  unreadKey,
  onSeen,
}: Options) => {
  const batchRef = useRef<IReadBatch | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;

  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    const batch = batchRef.current;
    batchRef.current = null;
    if (batch) onSeenRef.current(batch);
  }, []);

  // Leaving the view sends what was already seen.
  useEffect(() => flush, [taskId, threadRootId, flush]);

  useEffect(() => {
    if (!container || !taskId || !unreadKey || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      entries => {
        if (document.visibilityState === 'hidden') return;
        for (const entry of entries) {
          const { unreadId, createdAt } = (entry.target as HTMLElement).dataset;
          if (!unreadId || !createdAt || !isSeen(entry)) continue;
          observer.unobserve(entry.target);
          const batch = (batchRef.current ??= {
            taskId,
            threadRootId,
            ids: [],
            readUntil: createdAt,
          });
          if (!batch.ids.includes(unreadId)) batch.ids.push(unreadId);
          if (Date.parse(createdAt) > Date.parse(batch.readUntil)) batch.readUntil = createdAt;
          clearTimeout(timerRef.current);
          timerRef.current = setTimeout(flush, READ_DEBOUNCE_MS);
        }
      },
      { threshold: THRESHOLDS }
    );
    const observeAll = () => {
      observer.disconnect();
      container.querySelectorAll('[data-unread-id]').forEach(item => observer.observe(item));
    };

    observeAll();
    // A comment that arrived in a background tab is seen when the tab comes back.
    document.addEventListener('visibilitychange', observeAll);
    return () => {
      document.removeEventListener('visibilitychange', observeAll);
      observer.disconnect();
    };
  }, [container, taskId, threadRootId, unreadKey, flush]);
};
