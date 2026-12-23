import { RefObject, useLayoutEffect, useState } from 'react';

/** Room added after the measured text so the input never scrolls (and the trailing inset stays ~9.5px). */
export const SAFETY_MARGIN_PX = 0.5;

/** CSS names of the properties that decide how wide a run of text is. */
const FONT_PROPERTIES = [
  'font',
  'letter-spacing',
  'word-spacing',
  'font-kerning',
  'font-feature-settings',
  'font-variant-numeric',
  'font-variant-ligatures',
  'text-transform',
  'text-rendering',
] as const;

/**
 * Width in px of `text` as `input` paints it: a hidden span inside the input's own parent (so it
 * inherits `lang`, which picks the CJK font) with the input's computed font, letter spacing and
 * kerning is laid out by the same engine, with the same fallback fonts, as the input text. A web
 * font that has not loaded yet is measured as the fallback that is really on screen. Returns `null`
 * when nothing can be measured (no layout, e.g. jsdom, or a detached input).
 */
export const measureTextWidth = (text: string, input: HTMLElement): number | null => {
  const host = input.parentElement;
  if (!host || !text) return null;
  const style = getComputedStyle(input);
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.textContent = text;
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;white-space:pre;left:0;top:0;';
  // `!important`: a global `font-family: ... !important` rule would otherwise win on the span only.
  FONT_PROPERTIES.forEach(property => {
    probe.style.setProperty(property, style.getPropertyValue(property), 'important');
  });
  host.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width > 0 ? width : null;
};

/**
 * Natural text width of a chip picker's input, measured from the real font rather than guessed from
 * glyph classes (TAS-37). `rootRef` is any ancestor of the picker's `<input>`. Re-measures when the
 * text changes and when a web font finishes loading. `null` until measured / when it cannot be.
 * The probe span is appended to and removed from the picker synchronously, so it never paints and
 * the chip bar's mutation observer sees no net change.
 * The value carries a safety margin of `SAFETY_MARGIN_PX` (rounding of the layout), which also keeps
 * the trailing inset constant.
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
      const next = measured === null ? null : Math.ceil((measured + SAFETY_MARGIN_PX) * 100) / 100;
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
