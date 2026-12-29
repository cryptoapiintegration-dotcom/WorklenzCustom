import { describe, expect, it } from 'vitest';
import { placeQuoteButton } from './quote-position';

const bounds = { top: 100, bottom: 800, left: 500, right: 900 };
const size = { width: 80, height: 28 };
const line = (top: number, left: number, right: number) => ({ top, bottom: top + 20, left, right });

describe('placeQuoteButton', () => {
  it.each([
    ['above the first line', [line(300, 600, 700), line(320, 500, 900)], false, 264, 610],
    [
      'below the last line without room above',
      [line(110, 600, 700), line(130, 520, 620)],
      false,
      158,
      530,
    ],
    ['below on touch screens', [line(300, 600, 700)], true, 328, 610],
    ['inside the left edge', [line(300, 500, 520)], false, 264, 508],
    ['inside the right edge', [line(300, 880, 900)], false, 264, 812],
  ])('places the button %s', (_case, rects, isTouch, top, left) => {
    expect(placeQuoteButton({ rects, bounds, size, isTouch })).toEqual({ top, left });
  });
});
