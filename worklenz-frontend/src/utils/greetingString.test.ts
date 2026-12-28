import 'dayjs/locale/ru';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { greetingString } from './greetingString';
import { currentDateString } from './current-date-string';

describe('Russian greetings', () => {
  beforeEach(() => {
    localStorage.setItem('i18nextLng', 'ru');
  });

  afterEach(() => {
    localStorage.removeItem('i18nextLng');
    vi.useRealTimers();
  });

  it.each([
    ['2026-09-30T08:00:00', 'Здравствуйте Анна, доброе утро!'],
    ['2026-09-30T13:00:00', 'Здравствуйте Анна, добрый день!'],
    ['2026-09-30T19:00:00', 'Здравствуйте Анна, добрый вечер!'],
  ])('greets at %s', (time, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(time));
    expect(greetingString('Анна')).toBe(expected);
  });

  it('prefixes the current date with a Russian label and Russian month', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-30T08:00:00'));
    const text = currentDateString();
    expect(text.startsWith('Сегодня: ')).toBe(true);
    expect(text).toContain('сентябр');
  });
});
