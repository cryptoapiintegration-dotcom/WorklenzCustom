import { RefObject, useLayoutEffect, useState } from 'react';

let measuringContext: CanvasRenderingContext2D | null | undefined;

const getMeasuringContext = (): CanvasRenderingContext2D | null => {
  if (measuringContext === undefined) {
    try {
      measuringContext =
        typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      // jsdom: canvas is not implemented.
      measuringContext = null;
    }
  }
  return measuringContext;
};

/**
 * Width in px of `text` as `element` would paint it: canvas `measureText` with the element's own
 * computed font (family, size, weight, style, stretch), letter spacing and kerning, so a fallback
 * font (web font not loaded yet) is measured as what is really on screen. `null` when the browser
 * cannot measure (no canvas).
 */
export const measureTextWidth = (text: string, element: HTMLElement): number | null => {
  const context = getMeasuringContext();
  if (!context || !text) return null;
  const style = getComputedStyle(element);
  if (!style.fontFamily) return null;
  context.font = [
    style.fontStyle,
    style.fontWeight,
    style.fontStretch.endsWith('%') ? '' : style.fontStretch,
    style.fontSize,
    style.fontFamily,
  ]
    .filter(part => part && part !== 'normal')
    .join(' ');
  const canvas = context as CanvasRenderingContext2D & { letterSpacing?: string; fontKerning?: string };
  if ('letterSpacing' in canvas) {
    canvas.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
  }
  if ('fontKerning' in canvas && style.fontKerning) canvas.fontKerning = style.fontKerning;
  return context.measureText(text).width;
};

/**
 * Natural text width of a chip picker's input, measured from the real font rather than guessed from
 * glyph classes (TAS-37). `rootRef` is any ancestor of the picker's `<input>`. Re-measures when the
 * text changes and when a web font finishes loading. `null` until measured / when it cannot be.
 * The value is rounded up to a whole pixel (the chip is then never narrower than its text).
 */
export const useMeasuredChipTextWidth = (
  rootRef: RefObject<HTMLElement | null>,
  text: string,
  enabled: boolean
): number | null => {
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const input = rootRef.current?.querySelector<HTMLElement>('input') ?? null;
    if (!enabled || !input || !text) {
      setWidth(null);
      return undefined;
    }
    const measure = () => {
      const measured = measureTextWidth(text, input);
      const next = measured === null ? null : Math.ceil(measured);
      setWidth(previous => (previous === next ? previous : next));
    };
    measure();
    let isDisposed = false;
    const onFontsChange = () => {
      if (!isDisposed) measure();
    };
    void document.fonts?.ready.then(onFontsChange);
    document.fonts?.addEventListener?.('loadingdone', onFontsChange);
    return () => {
      isDisposed = true;
      document.fonts?.removeEventListener?.('loadingdone', onFontsChange);
    };
  }, [rootRef, text, enabled]);

  return width;
};
