import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import 'dayjs/locale/de';
import 'dayjs/locale/es';
import 'dayjs/locale/pt';
import 'dayjs/locale/sq';
import 'dayjs/locale/zh-cn';
import 'dayjs/locale/pl';
import 'dayjs/locale/fr';
import 'dayjs/locale/it';
import 'dayjs/locale/ru';
import i18n from '@/i18n';
import { getLanguageFromLocalStorage } from './language-utils';

// Initialize plugins
dayjs.extend(relativeTime);
dayjs.extend(localizedFormat);

// Map application languages to dayjs locales
const getLocaleFromLanguage = (language?: string): string => {
  if (!language) return 'en';
  const normalized = language.toLowerCase().trim();
  const localeMap: Record<string, string> = {
    en: 'en',
    de: 'de',
    es: 'es',
    pt: 'pt',
    alb: 'sq',
    sq: 'sq',
    zh: 'zh-cn',
    zh_cn: 'zh-cn',
    'zh-cn': 'zh-cn',
    pl: 'pl',
    fr: 'fr',
    it: 'it',
    ru: 'ru',
  };
  return (
    localeMap[normalized] ||
    localeMap[normalized.replace('-', '_')] ||
    localeMap[normalized.split(/[-_]/)[0]] ||
    'en'
  );
};

// Resolves the dayjs locale from an explicit language, the active i18n language or local storage.
const resolveDayjsLocale = (language?: string): string => {
  const currentLanguage =
    language || (typeof i18n !== 'undefined' && i18n?.language) || getLanguageFromLocalStorage();
  return getLocaleFromLanguage(currentLanguage);
};

/**
 * Returns the English weekday name (e.g. "Monday") for a date, independent of the
 * app's currently active dayjs GLOBAL locale (see ThemeWrapper.tsx, which calls
 * dayjs.locale(lng) app-wide on every language change). Use this whenever a
 * formatted weekday string is compared against English day-name data (e.g. org
 * "working days" settings) — never use bare date.format('dddd') for that comparison,
 * since it silently breaks under any non-English locale. See issue #1994.
 */
export const getEnglishWeekdayName = (date: dayjs.Dayjs): string =>
  date.locale('en').format('dddd');

/**
 * Formats a date to a relative time string (e.g., "2 hours ago", "a day ago")
 * This mimics the Angular fromNow pipe functionality with locale support
 *
 * @param date - The date to format (string, Date, or dayjs object)
 * @param language - Optional language override (defaults to active or stored language)
 * @returns A string representing the relative time
 */
export const fromNow = (date: string | Date | dayjs.Dayjs, language?: string): string => {
  if (!date) return '';
  const locale = resolveDayjsLocale(language);
  return dayjs(date).locale(locale).fromNow();
};

// Short month-first formats ("MMM D", "MMM DD", "MMM D, YYYY") used across the app.
const SHORT_MONTH_FIRST_FORMAT = /^MMM (D{1,2})(?:, (YYYY|yyyy))?$/;

/**
 * Russian puts the day before the month and has no comma ("22 дек. 2026"). Rewrites the
 * month-first short formats for `ru`; every other locale and every other format is unchanged.
 */
const localizeShortDateFormat = (format: string, locale: string): string => {
  if (locale !== 'ru') return format;
  const match = SHORT_MONTH_FIRST_FORMAT.exec(format);
  if (!match) return format;
  return match[2] ? `${match[1]} MMM ${match[2]}` : `${match[1]} MMM`;
};

/**
 * Formats a date to a specific format with locale support
 *
 * @param date - The date to format (string, Date, or dayjs object)
 * @param format - The format string (default: 'YYYY-MM-DD')
 * @param language - Optional language override (defaults to active or stored language)
 * @returns A formatted date string
 */
export const formatDate = (
  date: string | Date | dayjs.Dayjs,
  format: string = 'YYYY-MM-DD',
  language?: string
): string => {
  if (!date) return '';
  const locale = resolveDayjsLocale(language);
  return dayjs(date).locale(locale).format(localizeShortDateFormat(format, locale));
};

/**
 * Returns the dayjs format for a long date with weekday (e.g. the home greeting).
 * Russian puts the day before the month and uses the genitive month name
 * ("четверг, 24 декабря 2026"); all other languages keep "dddd, MMMM D, YYYY".
 */
export const getLongDateFormat = (language?: string): string =>
  resolveDayjsLocale(language) === 'ru' ? 'dddd, D MMMM YYYY' : 'dddd, MMMM D, YYYY';

/**
 * Returns the BCP 47 tag used by Intl.DateTimeFormat for the active (or given) language.
 */
export const getIntlLocale = (language?: string): string => {
  const locale = resolveDayjsLocale(language);
  return locale === 'en' ? 'en-US' : locale;
};

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

/**
 * Short relative time for tight rows ("40m ago", "40 мин назад"). Dates in the future and anything
 * under a minute read as "now". Days are calendar days, so "yesterday" agrees with the date
 * separators.
 *
 * @param date - The date to format (string, Date, or dayjs object)
 * @param language - Optional language override (defaults to active or stored language)
 * @returns The compact relative time, or an empty string without a date
 */
export const compactFromNow = (date: string | Date | dayjs.Dayjs, language?: string): string => {
  if (!date) return '';
  const locale = getIntlLocale(language);
  const seconds = Math.max(0, dayjs().diff(date, 'second'));
  const [unit, size] = RELATIVE_UNITS.find(([, length]) => seconds >= length) ?? ['second', 0];
  let value = size ? -Math.floor(seconds / size) : 0;
  if (unit === 'day') value = dayjs(date).startOf('day').diff(dayjs().startOf('day'), 'day');
  // The narrow style reads well in English only; elsewhere it drops the words that carry the meaning.
  const style = locale.startsWith('en') ? 'narrow' : 'short';
  // Months and years are counted as elapsed time, which "last month" and "last year" would misstate.
  const numeric = unit === 'month' || unit === 'year' ? 'always' : 'auto';
  return new Intl.RelativeTimeFormat(locale, { numeric, style }).format(value, unit);
};
