import { describe, it, expect, afterEach, vi } from 'vitest';
import { simpleDateFormat } from './simpleDateFormat';

describe('simpleDateFormat', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats an other-year date in English', () => {
    expect(simpleDateFormat('2025-12-21', 'en')).toBe('Dec 21, 2025');
  });

  it('follows the requested language for Russian', () => {
    expect(simpleDateFormat('2025-12-21', 'ru')).toBe('21 дек. 2025 г.');
  });

  it('omits the year for the current year', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 1));
    expect(simpleDateFormat('2026-12-21', 'ru')).toBe('21 дек.');
    expect(simpleDateFormat('2026-12-21', 'en')).toBe('Dec 21');
  });

  it('returns an empty string for empty or invalid input', () => {
    expect(simpleDateFormat(null, 'ru')).toBe('');
    expect(simpleDateFormat('not a date', 'ru')).toBe('');
  });
});
