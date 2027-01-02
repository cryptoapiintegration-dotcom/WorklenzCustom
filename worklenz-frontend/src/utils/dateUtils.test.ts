import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import dayjs from 'dayjs';
import {
  compactFromNow,
  fromNow,
  formatDate,
  getLongDateFormat,
  getIntlLocale,
} from './dateUtils';

describe('dateUtils', () => {
  const FIXED_DATE = '2026-09-30T10:00:00.000Z';

  describe('fromNow', () => {
    it('returns empty string for falsy date', () => {
      expect(fromNow('')).toBe('');
      expect(fromNow(null as any)).toBe('');
      expect(fromNow(undefined as any)).toBe('');
    });

    it('formats relative time in English by default', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      const result = fromNow(recent, 'en');
      expect(result).toMatch(/few seconds ago|seconds ago/);
    });

    it('formats relative time in Chinese when language is zh_cn', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      const result = fromNow(recent, 'zh_cn');
      expect(result).toBe('几秒前');
    });

    it('formats relative time in Chinese when language is zh', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      const result = fromNow(recent, 'zh');
      expect(result).toBe('几秒前');
    });

    it('formats relative time in Chinese when language is zh-cn', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      const result = fromNow(recent, 'zh-cn');
      expect(result).toBe('几秒前');
    });

    it('formats relative time in Albanian when language is alb', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      const result = fromNow(recent, 'alb');
      expect(result).toContain('sekonda');
    });

    it('formats relative time in Spanish when language is es', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      const result = fromNow(recent, 'es');
      expect(result).toContain('segundos');
    });

    it('formats relative time in Italian', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      expect(fromNow(recent, 'it')).toBe('qualche secondo fa');
    });

    it('formats relative time in Russian', () => {
      const recent = dayjs().subtract(10, 'second').toISOString();
      expect(fromNow(recent, 'ru')).toBe('несколько секунд назад');
    });
  });

  describe('compactFromNow', () => {
    // Local time on purpose: the calendar days under test are the viewer's.
    const NOW = new Date(2027, 0, 2, 9, 0);
    const at = (...parts: [number, number, number, number?]) =>
      compactFromNow(new Date(...parts), 'en');

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('reads as now under a minute and for the future', () => {
      expect(compactFromNow(NOW, 'en')).toBe('now');
      expect(at(2027, 0, 3, 9)).toBe('now');
      expect(compactFromNow('', 'en')).toBe('');
    });

    it('counts hours under a full day, also across midnight', () => {
      expect(at(2027, 0, 1, 10)).toBe('23h ago');
    });

    it('counts calendar days, not 24 hour periods', () => {
      expect(at(2027, 0, 1, 8)).toBe('yesterday');
      // 47 hours ago, two calendar days back.
      expect(at(2026, 11, 31, 10)).toBe('2d ago');
    });

    it('does not claim a calendar month or year for elapsed ones', () => {
      expect(at(2026, 10, 25, 9)).toBe('1mo ago');
      expect(at(2025, 10, 25, 9)).toBe('1y ago');
    });
  });

  describe('formatDate', () => {
    it('returns empty string for falsy date', () => {
      expect(formatDate('')).toBe('');
      expect(formatDate(null as any)).toBe('');
    });

    it('formats date using custom format and locale', () => {
      const formatted = formatDate(FIXED_DATE, 'YYYY-MM-DD');
      expect(formatted).toBe('2026-09-30');
    });

    it('formats date with LLL in Chinese when language is zh_cn', () => {
      const formatted = formatDate(FIXED_DATE, 'LLL', 'zh_cn');
      expect(formatted).toContain('2026年');
      expect(formatted).toContain('9月');
    });

    it('formats date with LLL in English when language is en', () => {
      const formatted = formatDate(FIXED_DATE, 'LLL', 'en');
      expect(formatted).toContain('September');
      expect(formatted).toContain('2026');
    });

    it('formats dates using Italian month names', () => {
      expect(formatDate(FIXED_DATE, 'LL', 'it')).toContain('settembre');
    });

    it('formats dates using Russian month names', () => {
      expect(formatDate(FIXED_DATE, 'LL', 'ru')).toContain('сентября');
      expect(formatDate(FIXED_DATE, 'LL', 'ru-RU')).toContain('сентября');
    });
  });

  describe('getLongDateFormat', () => {
    const THURSDAY = '2026-12-24T12:00:00';

    it('puts the day before the genitive month for Russian', () => {
      expect(formatDate(THURSDAY, getLongDateFormat('ru'), 'ru')).toBe('четверг, 24 декабря 2026');
    });

    it('keeps the existing English format', () => {
      expect(formatDate(THURSDAY, getLongDateFormat('en'), 'en')).toBe('Thursday, December 24, 2026');
    });

    it('keeps the existing format for other languages', () => {
      expect(getLongDateFormat('de')).toBe('dddd, MMMM D, YYYY');
      expect(getLongDateFormat('fr')).toBe('dddd, MMMM D, YYYY');
    });
  });

  describe('short due date formats', () => {
    it('renders Russian short month names for due dates', () => {
      expect(formatDate('2026-12-21T12:00:00', 'MMM DD, YYYY', 'ru')).toBe('21 дек. 2026');
      expect(formatDate('2026-12-21T12:00:00', 'MMM DD', 'ru')).toBe('21 дек.');
    });

    it('keeps English output unchanged', () => {
      expect(formatDate('2026-12-21T12:00:00', 'MMM DD, YYYY', 'en')).toBe('Dec 21, 2026');
    });

    it('puts the day before the month for Russian without a comma', () => {
      expect(formatDate('2026-12-22T12:00:00', 'MMM D, YYYY', 'ru')).toBe('22 дек. 2026');
      expect(formatDate('2026-12-22T12:00:00', 'MMM DD, YYYY', 'ru-RU')).toBe('22 дек. 2026');
      expect(formatDate('2026-12-22T12:00:00', 'MMM D', 'ru')).toBe('22 дек.');
    });

    it('renders Dec 22, 2026 in English for the same date', () => {
      expect(formatDate('2026-12-22T12:00:00', 'MMM D, YYYY', 'en')).toBe('Dec 22, 2026');
      expect(formatDate('2026-12-22T12:00:00', 'MMM D', 'en')).toBe('Dec 22');
    });

    it('leaves other formats and languages untouched', () => {
      expect(formatDate('2026-12-22T12:00:00', 'YYYY-MM-DD', 'ru')).toBe('2026-12-22');
      expect(formatDate('2026-12-22T12:00:00', 'MMM D, YYYY', 'de')).toMatch(/^Dez\.? 22, 2026$/);
    });
  });

  describe('getIntlLocale', () => {
    it('maps app languages to Intl locales', () => {
      expect(getIntlLocale('en')).toBe('en-US');
      expect(getIntlLocale('ru')).toBe('ru');
      expect(getIntlLocale('ru-RU')).toBe('ru');
    });
  });
});
