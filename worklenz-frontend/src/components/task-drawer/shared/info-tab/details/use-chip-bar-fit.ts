import { RefObject, useLayoutEffect, useState } from 'react';
import { DETAILS_CHIP_ORDER } from './details-summary-state';

/** Highest compaction level that still shows every chip (icon-only for all but nothing hidden). */
export const MAX_COMPACT_LEVEL = 4;

export interface ChipBarFit {
  /** Compaction level, 0 = full chips ... 4 = icon-only chips. */
  level: number;
  /** Chips that did not fit even at the deepest level and are replaced by a `+N` chip. */
  hiddenCount: number;
}

const FIT_TOLERANCE_PX = 1;
const HIDDEN_ATTR = 'data-overflow-hidden';

const fits = (bar: HTMLElement): boolean =>
  bar.scrollWidth <= bar.clientWidth + FIT_TOLERANCE_PX;

const chipOrderIndex = (element: Element): number => {
  const index = DETAILS_CHIP_ORDER.indexOf(
    (element.getAttribute('data-details-field') ?? '') as (typeof DETAILS_CHIP_ORDER)[number]
  );
  return index === -1 ? DETAILS_CHIP_ORDER.length : index;
};

/**
 * Deterministic, measured compaction (TAS-19 §4): step `data-compact` on `root` from 0 upward
 * until the chip bar fits on one line; if it still does not fit at the deepest level, hide the
 * trailing chips and reserve room for a `+N` chip. Works on the DOM directly so that the result is
 * settled before the browser paints.
 */
export const fitChipBar = (root: HTMLElement, bar: HTMLElement): ChipBarFit => {
  const chips = Array.from(
    bar.querySelectorAll<HTMLElement>('.wl-details-field[data-details-set="true"]')
  ).sort((first, second) => chipOrderIndex(first) - chipOrderIndex(second));

  bar.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach(element => element.removeAttribute(HIDDEN_ATTR));
  root.removeAttribute('data-overflow');

  for (let level = 0; level <= MAX_COMPACT_LEVEL; level += 1) {
    root.setAttribute('data-compact', String(level));
    if (fits(bar)) return { level, hiddenCount: 0 };
  }

  // Overflow: reserve room for the `+N` chip, then drop chips from the end until the rest fits.
  root.setAttribute('data-overflow', 'true');
  let hiddenCount = 0;
  for (let index = chips.length - 1; index > 0 && !fits(bar); index -= 1) {
    chips[index].setAttribute(HIDDEN_ATTR, 'true');
    hiddenCount += 1;
  }
  return { level: MAX_COMPACT_LEVEL, hiddenCount };
};

/**
 * What a chip says: its text plus the value of its inputs (a date picker keeps its text in an
 * `<input>`, which `textContent` does not see). Independent of the compaction level, so a fit step
 * never changes it.
 */
const chipText = (chip: HTMLElement): string =>
  [
    chip.textContent ?? '',
    ...Array.from(chip.querySelectorAll('input')).map(input => input.value),
  ].join('\u0001');

/**
 * Everything `fitChipBar` reads, in the settled state: the room (root and bar widths), the width
 * every chip takes at the chosen level and the text of every chip. When it is unchanged, measuring
 * again can only reproduce the same answer, so it is skipped (TAS-34). The text matters because at
 * an icon-only level the chip widths no longer depend on it: a value that gets shorter (priority
 * High -> Low, a renamed label, another locale) would otherwise leave every width unchanged and the
 * bar stuck at a deeper level than needed until the next resize (TAS-37).
 */
export const measureFitInputs = (root: HTMLElement, bar: HTMLElement): string =>
  [
    root.clientWidth,
    bar.clientWidth,
    ...Array.from(bar.querySelectorAll<HTMLElement>('.wl-details-field')).flatMap(chip => [
      chip.getBoundingClientRect().width,
      chipText(chip),
    ]),
  ].join('|');

/**
 * Keeps the collapsed chip bar on one line. `rootRef` is the element that carries `data-compact`;
 * its first `form` descendant is the bar. Re-measures on width changes, content changes and when
 * `signature` (non-default field set / task id) changes.
 */
export const useChipBarFit = (
  rootRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  signature: string
): ChipBarFit => {
  const [fit, setFit] = useState<ChipBarFit>({ level: 0, hiddenCount: 0 });

  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = root?.querySelector<HTMLElement>('.wl-task-details--summary') ?? null;
    if (!enabled || !root || !bar) {
      root?.removeAttribute('data-compact');
      root?.removeAttribute('data-overflow');
      bar?.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach(element => element.removeAttribute(HIDDEN_ATTR));
      setFit(previous => (previous.level === 0 && previous.hiddenCount === 0 ? previous : { level: 0, hiddenCount: 0 }));
      return undefined;
    }

    let resizeObserver: ResizeObserver | null = null;
    // Inputs of the last settled measurement. A fit step edits `data-compact` and `data-overflow-hidden`
    // and so triggers the observers below itself (chip widths change, antd re-renders the selects it
    // resized); without this guard the bar re-measured on its own echo, and near a threshold it
    // flipped between two levels about every 200ms (TAS-34).
    let settledInputs = '';
    const run = () => {
      const next = fitChipBar(root, bar);
      settledInputs = measureFitInputs(root, bar);
      // Chips keep their natural width (they never shrink), so any change of a chip's own width
      // (web font swap, label rename, another locale) has to trigger a re-measure too.
      bar
        .querySelectorAll('.wl-details-field')
        .forEach(chip => resizeObserver?.observe(chip));
      setFit(previous =>
        previous.level === next.level && previous.hiddenCount === next.hiddenCount ? previous : next
      );
    };
    let frame = 0;
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (measureFitInputs(root, bar) === settledInputs) return;
        run();
      });
    };
    resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resizeObserver?.observe(root);
    run();
    // Fonts load after the first measurement and change text widths without a resize.
    let isDisposed = false;
    void document.fonts?.ready.then(() => {
      if (!isDisposed) schedule();
    });
    // Text edits (label rename, assignee name, date format) change widths without a resize, and at an
    // icon-only level they change no width at all, so the text is part of the measured inputs.
    const mutationObserver =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    // A controlled `<input>` mirrors its value into the `value` attribute, so date / time edits show up here.
    mutationObserver?.observe(bar, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['value', 'title'],
    });

    return () => {
      isDisposed = true;
      if (frame) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [rootRef, enabled, signature]);

  return fit;
};
