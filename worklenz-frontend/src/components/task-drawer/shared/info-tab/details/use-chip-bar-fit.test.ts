import { afterEach, describe, expect, it } from 'vitest';
import { fitChipBar } from './use-chip-bar-fit';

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
