import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskDrawerResizeHandle } from './task-drawer-resize-handle';
import {
  TASK_DRAWER_WIDTH_STORAGE_KEY,
  clampDrawerWidth,
  getDrawerWidthBounds,
  isNarrowViewport,
  readStoredDrawerWidth,
  useResizableDrawerWidth,
} from './use-resizable-drawer-width';

// jsdom has no PointerEvent: a MouseEvent that also carries the pointer fields the hook reads.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

beforeAll(() => {
  vi.stubGlobal('PointerEvent', TestPointerEvent);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

const setViewport = (width: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
};

const flushFrame = () => act(() => void vi.advanceTimersToNextFrame());

type ResizeState = ReturnType<typeof useResizableDrawerWidth>;

const Host = ({ defaultWidth, latest }: { defaultWidth: number; latest: { current: ResizeState } }) => {
  const resize = useResizableDrawerWidth(defaultWidth);
  useEffect(() => {
    latest.current = resize;
  });
  return <TaskDrawerResizeHandle resize={resize} />;
};

/** Renders the hook together with the real handle so that pointer events go through React. */
const renderResizable = (defaultWidth = 720) => {
  const latest = { current: undefined as unknown as ResizeState };
  const view = render(<Host defaultWidth={defaultWidth} latest={latest} />);
  return {
    hook: { result: latest, unmount: view.unmount },
    view,
    handle: () => screen.getByRole('separator'),
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  window.localStorage.clear();
  setViewport(1600);
  document.body.removeAttribute('style');
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('clampDrawerWidth', () => {
  it('clamps to the minimum of 420px', () => {
    expect(clampDrawerWidth(100, 1600)).toBe(420);
  });

  it('clamps to min(85vw, 1200px)', () => {
    expect(clampDrawerWidth(5000, 1600)).toBe(1200);
    expect(clampDrawerWidth(5000, 1000)).toBe(850);
    expect(getDrawerWidthBounds(1000)).toEqual({ min: 420, max: 850 });
  });

  it('never returns less than the minimum on a narrow viewport', () => {
    expect(clampDrawerWidth(800, 500)).toBe(425);
    expect(clampDrawerWidth(800, 480)).toBe(420);
  });

  it('treats viewports below 480px as narrow', () => {
    expect(isNarrowViewport(479)).toBe(true);
    expect(isNarrowViewport(480)).toBe(false);
  });
});

describe('stored width', () => {
  it('reads a valid stored width', () => {
    window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, '640');
    expect(readStoredDrawerWidth()).toBe(640);
  });

  it.each(['abc', 'NaN', '', '   ', '10', '5000', '-700', '720px', 'Infinity'])(
    'ignores the corrupt or out-of-range value %j',
    raw => {
      window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, raw);
      expect(readStoredDrawerWidth()).toBeNull();
    }
  );

  it('ignores unavailable storage', () => {
    const original = window.localStorage.getItem;
    const getItem = vi.fn(() => {
      throw new Error('denied');
    });
    window.localStorage.getItem = getItem;
    try {
      expect(readStoredDrawerWidth()).toBeNull();
      const { result } = renderHook(() => useResizableDrawerWidth(720));
      expect(result.current.width).toBe(720);
      expect(getItem).toHaveBeenCalled();
    } finally {
      window.localStorage.getItem = original;
    }
  });

  it('still resizes when storage cannot be written', () => {
    const original = window.localStorage.setItem;
    const setItem = vi.fn(() => {
      throw new Error('quota');
    });
    window.localStorage.setItem = setItem;
    try {
      const { hook, handle } = renderResizable();
      fireEvent.keyDown(handle(), { key: 'ArrowLeft' });
      expect(setItem).toHaveBeenCalled();
      expect(hook.result.current.width).toBe(736);
    } finally {
      window.localStorage.setItem = original;
    }
  });
});

describe('useResizableDrawerWidth', () => {
  it('uses the default width without a stored value', () => {
    expect(renderHook(() => useResizableDrawerWidth(720)).result.current.width).toBe(720);
    expect(renderHook(() => useResizableDrawerWidth(520)).result.current.width).toBe(520);
  });

  it('caps the default width to the viewport', () => {
    setViewport(500);
    expect(renderHook(() => useResizableDrawerWidth(720)).result.current.width).toBe(500);
  });

  it('lets the stored width override the default and clamps it at render time', () => {
    window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, '900');
    expect(renderHook(() => useResizableDrawerWidth(520)).result.current.width).toBe(900);
    setViewport(1000);
    expect(renderHook(() => useResizableDrawerWidth(520)).result.current.width).toBe(850);
  });

  it('is full width, not resizable and has no handle on a viewport below 480px', () => {
    setViewport(479);
    const { hook, view } = renderResizable();
    expect(hook.result.current.width).toBeNull();
    expect(hook.result.current.isResizable).toBe(false);
    expect(view.container.querySelector('[role="separator"]')).toBeNull();
  });

  describe('dragging', () => {
    it('resizes from the pointer position, persists on pointer-up only and restores the body', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      expect(document.body.style.userSelect).toBe('none');
      expect(document.body.style.cursor).toBe('col-resize');
      expect(hook.result.current.isDragging).toBe(true);

      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1000 });
      flushFrame();
      expect(hook.result.current.width).toBe(600);
      expect(handle()).toHaveAttribute('aria-valuenow', '600');
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBeNull();

      fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 1000 });
      expect(hook.result.current.width).toBe(600);
      expect(hook.result.current.isDragging).toBe(false);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBe('600');
      expect(document.body.style.userSelect).toBe('');
      expect(document.body.style.cursor).toBe('');
    });

    it('clamps at both ends while dragging', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 10 });
      flushFrame();
      expect(hook.result.current.width).toBe(1200);
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1590 });
      flushFrame();
      expect(hook.result.current.width).toBe(420);
    });

    it('applies only the last move of a frame', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 900 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 800 });
      flushFrame();
      expect(hook.result.current.width).toBe(800);
    });

    it('commits the last move even when pointer-up comes before the frame', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 700 });
      fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 700 });
      expect(hook.result.current.width).toBe(900);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBe('900');
    });

    it('stores nothing when the handle is only clicked (pointer-down + pointer-up without a move)', () => {
      const { hook, handle } = renderResizable(520);
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 760 });
      fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 760 });
      expect(hook.result.current.width).toBe(520);
      expect(hook.result.current.isDragging).toBe(false);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBeNull();
      expect(document.body.style.userSelect).toBe('');
    });

    it('does not overwrite a larger stored width when it is only clamped by a small viewport', () => {
      window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, '1100');
      setViewport(1000);
      const { hook, handle } = renderResizable();
      expect(hook.result.current.width).toBe(850);
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 150 });
      fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 150 });
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBe('1100');
    });

    it('stores nothing when the pointer returns to the starting width', () => {
      const { handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 700 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 880 });
      fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 880 });
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBeNull();
    });

    it('goes back to the previous width and stores nothing on pointer-cancel', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 500 });
      flushFrame();
      expect(hook.result.current.width).toBe(1100);
      fireEvent.pointerCancel(handle(), { pointerId: 1 });
      expect(hook.result.current.width).toBe(720);
      expect(hook.result.current.isDragging).toBe(false);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBeNull();
      expect(document.body.style.userSelect).toBe('');
      expect(document.body.style.cursor).toBe('');
    });

    it('ignores secondary mouse buttons and other pointers', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, pointerType: 'mouse', button: 2, clientX: 880 });
      expect(hook.result.current.isDragging).toBe(false);
      fireEvent.pointerDown(handle(), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 880 });
      fireEvent.pointerMove(handle(), { pointerId: 2, clientX: 700 });
      flushFrame();
      expect(hook.result.current.width).toBe(720);
    });

    it('restores the previous body styles on unmount in the middle of a drag', () => {
      document.body.style.cursor = 'wait';
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      expect(document.body.style.cursor).toBe('col-resize');
      hook.unmount();
      expect(document.body.style.cursor).toBe('wait');
      expect(document.body.style.userSelect).toBe('');
    });

    it('does not let pointer-down reach ancestors (the handle never closes the drawer)', () => {
      const onClick = vi.fn();
      const onPointerDown = vi.fn();
      const latest = { current: undefined as unknown as ResizeState };
      render(
        <div onClick={onClick} onPointerDown={onPointerDown}>
          <Host defaultWidth={720} latest={latest} />
        </div>
      );
      fireEvent.pointerDown(screen.getByRole('separator'), { pointerId: 1, button: 0, clientX: 880 });
      expect(onPointerDown).not.toHaveBeenCalled();
    });
  });

  it('resets to the default and clears the stored value on double-click', () => {
    window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, '900');
    const { hook, handle } = renderResizable(520);
    expect(hook.result.current.width).toBe(900);
    fireEvent.doubleClick(handle());
    expect(hook.result.current.width).toBe(520);
    expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBeNull();
  });

  describe('keyboard', () => {
    it('ArrowLeft widens and ArrowRight narrows by 16px and persists', () => {
      const { hook, handle } = renderResizable();
      fireEvent.keyDown(handle(), { key: 'ArrowLeft' });
      expect(hook.result.current.width).toBe(736);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBe('736');
      fireEvent.keyDown(handle(), { key: 'ArrowRight' });
      fireEvent.keyDown(handle(), { key: 'ArrowRight' });
      expect(hook.result.current.width).toBe(704);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBe('704');
    });

    it('Shift changes the width by 64px', () => {
      const { hook, handle } = renderResizable();
      fireEvent.keyDown(handle(), { key: 'ArrowLeft', shiftKey: true });
      expect(hook.result.current.width).toBe(784);
      fireEvent.keyDown(handle(), { key: 'ArrowRight', shiftKey: true });
      fireEvent.keyDown(handle(), { key: 'ArrowRight', shiftKey: true });
      expect(hook.result.current.width).toBe(656);
    });

    it('stops at the bounds and ignores other keys', () => {
      window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, '430');
      const { hook, handle } = renderResizable();
      fireEvent.keyDown(handle(), { key: 'ArrowRight', shiftKey: true });
      expect(hook.result.current.width).toBe(420);
      fireEvent.keyDown(handle(), { key: 'Enter' });
      expect(hook.result.current.width).toBe(420);
    });
  });

  describe('window resize', () => {
    it('re-clamps the width without rewriting the stored value', () => {
      window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, '1100');
      const { hook } = renderResizable();
      expect(hook.result.current.width).toBe(1100);

      act(() => {
        setViewport(1000);
        window.dispatchEvent(new Event('resize'));
      });
      expect(hook.result.current.width).toBe(850);
      expect(hook.result.current.max).toBe(850);
      expect(window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)).toBe('1100');

      act(() => {
        setViewport(1600);
        window.dispatchEvent(new Event('resize'));
      });
      expect(hook.result.current.width).toBe(1100);
    });

    it('switches to full width on a narrow viewport and back', () => {
      const { hook } = renderResizable();
      act(() => {
        setViewport(400);
        window.dispatchEvent(new Event('resize'));
      });
      expect(hook.result.current.width).toBeNull();
      act(() => {
        setViewport(1600);
        window.dispatchEvent(new Event('resize'));
      });
      expect(hook.result.current.width).toBe(720);
    });

    it('ends a drag when the viewport becomes narrow', () => {
      const { hook, handle } = renderResizable();
      fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 880 });
      act(() => {
        setViewport(400);
        window.dispatchEvent(new Event('resize'));
      });
      expect(hook.result.current.isDragging).toBe(false);
      expect(document.body.style.userSelect).toBe('');
    });
  });
});

describe('TaskDrawerResizeHandle', () => {
  it('exposes separator semantics', () => {
    const { handle } = renderResizable();
    expect(handle()).toHaveAttribute('aria-orientation', 'vertical');
    expect(handle()).toHaveAttribute('aria-valuemin', '420');
    expect(handle()).toHaveAttribute('aria-valuemax', '1200');
    expect(handle()).toHaveAttribute('aria-valuenow', '720');
    expect(handle()).toHaveAttribute('tabindex', '0');
    expect(handle()).toHaveAttribute('aria-label', 'Resize task drawer');
  });
});
