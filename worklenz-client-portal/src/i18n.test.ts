import { describe, expect, it } from 'vitest';
import i18n from './i18n';

describe('Italian translations', () => {
  it('loads Italian client portal resources', async () => {
    await i18n.changeLanguage('it');
    try {
      expect(i18n.t('signIn.title', { fallbackLng: false })).toBe('Accedi');
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});

describe('Task status translations across all 9 locales', () => {
  const locales = ['al', 'de', 'en', 'es', 'fr', 'it', 'pl', 'pt', 'zh'] as const;

  it.each(locales)('provides cancelled status and filter labels for %s', async locale => {
    await i18n.changeLanguage(locale);
    try {
      expect(i18n.t('status.task.cancelled', { fallbackLng: false })).not.toBe('status.task.cancelled');
      expect(i18n.t('tasks.showCancelled', { fallbackLng: false })).not.toBe('tasks.showCancelled');
      expect(i18n.t('tasks.noneMatching', { fallbackLng: false })).not.toBe('tasks.noneMatching');
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});
