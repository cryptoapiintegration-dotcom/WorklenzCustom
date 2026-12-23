import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import {
  SAFETY_MARGIN_PX,
  measureTextWidth,
  useMeasuredChipTextWidth,
} from './use-measured-chip-text-width';

const buildPicker = () => {
  const wrapper = document.createElement('span');
  const host = document.createElement('div');
  const input = document.createElement('input');
  host.appendChild(input);
  wrapper.appendChild(host);
  document.body.appendChild(wrapper);
  return { wrapper, host, input };
};

/** jsdom has no layout: give every probe span the width `widthOf(text)`. */
const mockSpanWidth = (widthOf: (text: string) => number) =>
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { width: this.tagName === 'SPAN' ? widthOf(this.textContent ?? '') : 0 } as DOMRect;
  });

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('measureTextWidth', () => {
  it('measures the text in a throwaway span next to the input and leaves no trace', () => {
    const { host, input } = buildPicker();
    mockSpanWidth(text => text.length * 7.25);
    expect(measureTextWidth('Dec 22, 2025', input)).toBe(12 * 7.25);
    expect(host.children).toHaveLength(1);
  });

  it('returns null when there is no layout (empty text, zero width)', () => {
    const { input } = buildPicker();
    expect(measureTextWidth('', input)).toBeNull();
    expect(measureTextWidth('Dec 22, 2025', input)).toBeNull();
  });
});

describe('useMeasuredChipTextWidth', () => {
  it('returns the measured width plus the safety margin, and follows the text', () => {
    const { wrapper } = buildPicker();
    mockSpanWidth(text => text.length * 7.25);
    const { result, rerender } = renderHook(
      ({ text }) => useMeasuredChipTextWidth({ current: wrapper }, text, true),
      { initialProps: { text: 'Sep 30, 2025' } }
    );
    expect(result.current).toBeCloseTo(12 * 7.25 + SAFETY_MARGIN_PX, 2);
    rerender({ text: 'März 29, 2025' });
    expect(result.current).toBeCloseTo(13 * 7.25 + SAFETY_MARGIN_PX, 2);
  });

  it('is null when disabled or when the text is empty', () => {
    const { wrapper } = buildPicker();
    mockSpanWidth(text => text.length * 7);
    expect(renderHook(() => useMeasuredChipTextWidth({ current: wrapper }, 'Dec 22', false)).result.current).toBeNull();
    expect(renderHook(() => useMeasuredChipTextWidth({ current: wrapper }, '', true)).result.current).toBeNull();
  });
});
