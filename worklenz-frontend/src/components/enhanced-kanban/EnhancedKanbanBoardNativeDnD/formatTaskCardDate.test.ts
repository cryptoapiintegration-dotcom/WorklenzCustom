import { describe, expect, it } from 'vitest';
import { formatTaskCardDate } from './formatTaskCardDate';

describe('formatTaskCardDate', () => {
  it('renders Russian dates day-first with a short month', () => {
    expect(formatTaskCardDate('2026-12-22', 'ru')).toBe('22 дек. 2026');
  });

  it('keeps English output unchanged', () => {
    expect(formatTaskCardDate('2026-12-22', 'en')).toBe('Dec 22, 2026');
  });

  it('uses the date part of ISO timestamps without shifting the day', () => {
    expect(formatTaskCardDate('2026-12-22T23:30:00.000Z', 'ru')).toBe('22 дек. 2026');
    expect(formatTaskCardDate('2026-12-22T23:30:00.000Z', 'en')).toBe('Dec 22, 2026');
  });
});
