import { KeyboardEvent, PointerEvent, useCallback, useEffect, useRef, useState } from 'react';

/** One global key for every project type; a number of px written on pointer-up / keyboard resize. */
export const TASK_DRAWER_WIDTH_STORAGE_KEY = 'worklenz.taskDrawer.width';

export const MIN_DRAWER_WIDTH = 420;
export const MAX_DRAWER_WIDTH = 1200;
export const MAX_DRAWER_VIEWPORT_RATIO = 0.85;
/** Below this viewport width the drawer is full width and cannot be resized. */
export const FULL_WIDTH_VIEWPORT = 480;
export const KEYBOARD_STEP = 16;
export const KEYBOARD_STEP_LARGE = 64;

export interface DrawerWidthBounds {
  min: number;
  max: number;
}

export const getDrawerWidthBounds = (viewportWidth: number): DrawerWidthBounds => ({
  min: MIN_DRAWER_WIDTH,
  max: Math.max(
    MIN_DRAWER_WIDTH,
    Math.floor(Math.min(viewportWidth * MAX_DRAWER_VIEWPORT_RATIO, MAX_DRAWER_WIDTH))
  ),
});

export const isNarrowViewport = (viewportWidth: number): boolean =>
  viewportWidth < FULL_WIDTH_VIEWPORT;

/** Clamps `width` to [420px, min(85vw, 1200px)] for the given viewport. */
export const clampDrawerWidth = (width: number, viewportWidth: number): number => {
  const { min, max } = getDrawerWidthBounds(viewportWidth);
  return Math.round(Math.min(Math.max(width, min), max));
};

const getStorage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Reads the stored width. Anything that is not a finite number inside the absolute range that the
 * drawer can ever have (a width is never legitimately stored outside it) is ignored, so a corrupt
 * value falls back to the default. A valid value is still clamped against the current viewport.
 */
export const readStoredDrawerWidth = (): number | null => {
  try {
    const raw = getStorage()?.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY);
    if (raw === null || raw === undefined || raw.trim() === '') return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < MIN_DRAWER_WIDTH || value > MAX_DRAWER_WIDTH) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
};

export const writeStoredDrawerWidth = (width: number): void => {
  try {
    getStorage()?.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Storage unavailable (private mode, quota): the width simply is not persisted.
  }
};

export const clearStoredDrawerWidth = (): void => {
  try {
    getStorage()?.removeItem(TASK_DRAWER_WIDTH_STORAGE_KEY);
  } catch {
    // Storage unavailable: nothing to clear.
  }
};

const readViewportWidth = (): number => (typeof window === 'undefined' ? 1280 : window.innerWidth);

export interface ResizeHandleProps {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  onDoubleClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

export interface ResizableDrawerWidth {
  /** Width in px to render, or `null` when the drawer is full width (narrow viewport). */
  width: number | null;
  min: number;
  max: number;
  isResizable: boolean;
  isDragging: boolean;
  handleProps: ResizeHandleProps;
}

const releaseCapture = (event: PointerEvent<HTMLElement>): void => {
  try {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  } catch {
    // Already released.
  }
};

interface DragSession {
  pointerId: number;
  /** Width when the drag started: a drag that ends at it is a plain click and stores nothing. */
  startWidth: number;
  /** Last clamped width of this drag, committed on pointer-up. */
  width: number;
}

/**
 * Width of the right-hand drawer that the user can change by dragging its left edge. The stored
 * width overrides `defaultWidth`, is clamped at render time against the current viewport (storage
 * is not rewritten when only the viewport shrinks) and is written on pointer-up / keyboard only.
 */
export const useResizableDrawerWidth = (defaultWidth: number): ResizableDrawerWidth => {
  const [viewportWidth, setViewportWidth] = useState(readViewportWidth);
  const [storedWidth, setStoredWidth] = useState<number | null>(readStoredDrawerWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const frameRef = useRef(0);
  const bodyStyleRef = useRef<{ userSelect: string; cursor: string } | null>(null);

  const isResizable = !isNarrowViewport(viewportWidth);
  const { min, max } = getDrawerWidthBounds(viewportWidth);

  const restoreBodyStyle = useCallback(() => {
    const previous = bodyStyleRef.current;
    if (!previous) return;
    document.body.style.userSelect = previous.userSelect;
    document.body.style.cursor = previous.cursor;
    bodyStyleRef.current = null;
  }, []);

  const endSession = useCallback(() => {
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    sessionRef.current = null;
    restoreBodyStyle();
    setDragWidth(null);
  }, [restoreBodyStyle]);

  useEffect(() => {
    const handleWindowResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  // Never leave the page unselectable / with a resize cursor if the drawer unmounts mid-drag.
  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      restoreBodyStyle();
    },
    [restoreBodyStyle]
  );

  // A drag cannot continue once the viewport becomes narrow (handle is hidden).
  useEffect(() => {
    if (!isResizable && sessionRef.current) endSession();
  }, [isResizable, endSession]);

  const fallbackWidth = Math.min(defaultWidth, viewportWidth);
  const width = !isResizable
    ? null
    : dragWidth !== null
      ? clampDrawerWidth(dragWidth, viewportWidth)
      : storedWidth !== null
        ? clampDrawerWidth(storedWidth, viewportWidth)
        : fallbackWidth;

  const commitWidth = useCallback((next: number) => {
    const clamped = clampDrawerWidth(next, window.innerWidth);
    writeStoredDrawerWidth(clamped);
    setStoredWidth(clamped);
  }, []);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!isResizable || sessionRef.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Capture is best effort: the pointer may already be gone.
      }
      sessionRef.current = {
        pointerId: event.pointerId,
        startWidth: width ?? fallbackWidth,
        width: width ?? fallbackWidth,
      };
      bodyStyleRef.current = {
        userSelect: document.body.style.userSelect,
        cursor: document.body.style.cursor,
      };
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      setDragWidth(sessionRef.current.width);
    },
    [fallbackWidth, isResizable, width]
  );

  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    session.width = clampDrawerWidth(window.innerWidth - event.clientX, window.innerWidth);
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      if (sessionRef.current) setDragWidth(sessionRef.current.width);
    });
  }, []);

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      releaseCapture(event);
      const finalWidth = session.width;
      const hasChanged = finalWidth !== session.startWidth;
      endSession();
      // A click without a width change must not write: it would turn the project-type default
      // (or a larger stored value that is only clamped by a small viewport) into a stored width.
      if (hasChanged) commitWidth(finalWidth);
    },
    [commitWidth, endSession]
  );

  const onPointerCancel = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      releaseCapture(event);
      // A cancelled gesture is not a user decision: go back to the width before the drag.
      endSession();
    },
    [endSession]
  );

  const onDoubleClick = useCallback(() => {
    clearStoredDrawerWidth();
    setStoredWidth(null);
  }, []);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!isResizable) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? KEYBOARD_STEP_LARGE : KEYBOARD_STEP;
      // The handle is on the left edge of a right-hand drawer: moving it left widens the drawer.
      const delta = event.key === 'ArrowLeft' ? step : -step;
      commitWidth((width ?? fallbackWidth) + delta);
    },
    [commitWidth, fallbackWidth, isResizable, width]
  );

  return {
    width,
    min,
    max,
    isResizable,
    isDragging: dragWidth !== null,
    handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDoubleClick, onKeyDown },
  };
};
