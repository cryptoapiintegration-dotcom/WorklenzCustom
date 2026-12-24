import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitChipBar, measureFitInputs, useChipBarFit } from './use-chip-bar-fit';

const CHIP_FIELDS = [
  'priority',
  'assignees',
  'labels',
  'phase',
  'dueDate',
  'dueTime',
  'estimation',
  'billable',
  'recurring',
];

const buildBar = (fields: string[] = CHIP_FIELDS) => {
  const root = document.createElement('div');
  const bar = document.createElement('form');
  bar.className = 'wl-task-details--summary';
  fields.forEach(field => {
    const chip = document.createElement('div');
    chip.className = 'wl-details-field';
    chip.setAttribute('data-details-field', field);
    chip.setAttribute('data-details-set', 'true');
    bar.appendChild(chip);
  });
  root.appendChild(bar);
  document.body.appendChild(root);
  return { root, bar };
};

/**
 * jsdom has no layout: model the bar width as a function of the compaction level and of the
 * chips hidden by the overflow step.
 */
const mockWidth = (
  bar: HTMLElement,
  root: HTMLElement,
  widthFor: (level: number, hidden: number) => number,
  clientWidth: number
) => {
  Object.defineProperty(bar, 'clientWidth', { configurable: true, value: clientWidth });
  Object.defineProperty(bar, 'scrollWidth', {
    configurable: true,
    get: () =>
      widthFor(
        Number(root.getAttribute('data-compact') ?? 0),
        bar.querySelectorAll('[data-overflow-hidden]').length
      ),
  });
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('fitChipBar', () => {
  it('stays at level 0 when the full chips already fit', () => {
    const { root, bar } = buildBar();
    mockWidth(bar, root, () => 280, 288);
    expect(fitChipBar(root, bar)).toEqual({ level: 0, hiddenCount: 0 });
    expect(root.getAttribute('data-compact')).toBe('0');
    expect(root.hasAttribute('data-overflow')).toBe(false);
  });

  it('steps the compaction level up until the bar fits (360px drawer)', () => {
    const { root, bar } = buildBar();
    mockWidth(bar, root, level => 420 - level * 40, 328);
    expect(fitChipBar(root, bar)).toEqual({ level: 3, hiddenCount: 0 });
    expect(root.getAttribute('data-compact')).toBe('3');
  });

  it('fits all nine chips at the deepest level on a 320px drawer (9x24 + 8x6 = 264px)', () => {
    const { root, bar } = buildBar();
    mockWidth(bar, root, level => (level >= 4 ? 264 : 400), 288);
    expect(fitChipBar(root, bar)).toEqual({ level: 4, hiddenCount: 0 });
  });

  it('hides trailing chips behind a +N chip when even icon-only chips overflow', () => {
    const { root, bar } = buildBar();
    mockWidth(bar, root, (_level, hidden) => 360 - hidden * 30, 288);
    const result = fitChipBar(root, bar);
    expect(result.level).toBe(4);
    expect(result.hiddenCount).toBe(3);
    expect(root.getAttribute('data-overflow')).toBe('true');
    const hidden = Array.from(bar.querySelectorAll('[data-overflow-hidden]')).map(element =>
      element.getAttribute('data-details-field')
    );
    // The lowest-priority chips (the end of the visual order) go first.
    expect(hidden).toEqual(['estimation', 'billable', 'recurring']);
  });

  it('always keeps at least the first chip', () => {
    const { root, bar } = buildBar();
    mockWidth(bar, root, () => 10_000, 100);
    const result = fitChipBar(root, bar);
    expect(result.hiddenCount).toBe(CHIP_FIELDS.length - 1);
    expect(bar.querySelector('[data-details-field="priority"]')?.hasAttribute('data-overflow-hidden')).toBe(false);
  });

  it('resets earlier overflow state before measuring again', () => {
    const { root, bar } = buildBar();
    mockWidth(bar, root, (_level, hidden) => 360 - hidden * 30, 288);
    fitChipBar(root, bar);
    mockWidth(bar, root, () => 200, 288);
    expect(fitChipBar(root, bar)).toEqual({ level: 0, hiddenCount: 0 });
    expect(bar.querySelectorAll('[data-overflow-hidden]')).toHaveLength(0);
    expect(root.hasAttribute('data-overflow')).toBe(false);
  });
});

describe('measureFitInputs', () => {
  it('changes when a chip text changes although no width does (icon-only level)', () => {
    const { root, bar } = buildBar(['priority', 'dueDate']);
    const before = measureFitInputs(root, bar);
    bar.querySelector('[data-details-field="priority"]')!.textContent = 'Low';
    const afterText = measureFitInputs(root, bar);
    expect(afterText).not.toBe(before);
    const input = document.createElement('input');
    input.value = 'Dec 22, 2025';
    bar.querySelector('[data-details-field="dueDate"]')!.appendChild(input);
    const withInput = measureFitInputs(root, bar);
    input.value = 'Dec 2';
    expect(measureFitInputs(root, bar)).not.toBe(withInput);
  });

  it('does not depend on the compaction level', () => {
    const { root, bar } = buildBar(['priority']);
    bar.querySelector('[data-details-field="priority"]')!.textContent = 'High';
    root.setAttribute('data-compact', '0');
    const level0 = measureFitInputs(root, bar);
    root.setAttribute('data-compact', '4');
    expect(measureFitInputs(root, bar)).toBe(level0);
  });
});

describe('useChipBarFit', () => {
  it('re-fits after a text shrink at a deep compaction level (TAS-37)', async () => {
    const { root, bar } = buildBar(['priority', 'dueDate']);
    const priority = bar.querySelector<HTMLElement>('[data-details-field="priority"]')!;
    priority.textContent = 'High';
    // Full chips need 300px with "High" and 260px with "Low"; the room is 288px. Icon-only chips
    // (level 3 and up) are 48px wide whatever the text, so no width changes after the fit.
    mockWidth(
      bar,
      root,
      level => (level >= 3 ? 48 : priority.textContent === 'High' ? 300 : 260) - (level >= 3 ? 0 : level * 2),
      288
    );
    const { result } = renderHook(() => useChipBarFit({ current: root }, true, 'task-1'));
    expect(result.current.level).toBe(3);

    priority.textContent = 'Low';
    await waitFor(() => expect(result.current.level).toBe(0));
    expect(root.getAttribute('data-compact')).toBe('0');
  });

  it('does not re-measure when nothing it reads has changed', async () => {
    const { root, bar } = buildBar(['priority']);
    let reads = 0;
    mockWidth(bar, root, () => {
      reads += 1;
      return 100;
    }, 288);
    renderHook(() => useChipBarFit({ current: root }, true, 'task-1'));
    const settledReads = reads;
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(reads).toBe(settledReads);
  });
  it('re-runs the fit when the drawer is resized (ResizeObserver on the root, TAS-123)', async () => {
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          callbacks.push(callback);
        }
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    try {
      const { root, bar } = buildBar();
      // Nine full chips need 360px (-30px per level down to 4 levels); the room follows the drawer.
      let room = 720;
      const widthFor = (level: number) => 360 - level * 30;
      Object.defineProperty(bar, 'clientWidth', { configurable: true, get: () => room });
      Object.defineProperty(bar, 'scrollWidth', {
        configurable: true,
        get: () => widthFor(Number(root.getAttribute('data-compact') ?? 0)),
      });
      Object.defineProperty(root, 'clientWidth', { configurable: true, get: () => room });

      const { result } = renderHook(() => useChipBarFit({ current: root }, true, 'task-1'));
      expect(result.current.level).toBe(0);

      // Drag the drawer down to 300px: the room is smaller than any level needs a few steps down.
      room = 300;
      callbacks.forEach(callback => callback([], {} as ResizeObserver));
      await waitFor(() => expect(result.current.level).toBe(2));
      expect(root.getAttribute('data-compact')).toBe('2');

      // And back to the wide drawer: the chips expand again.
      room = 720;
      callbacks.forEach(callback => callback([], {} as ResizeObserver));
      await waitFor(() => expect(result.current.level).toBe(0));
      expect(root.getAttribute('data-compact')).toBe('0');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
