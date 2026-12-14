import { describe, expect, it } from 'vitest';
import i18n from './i18n';

describe('Italian translations', () => {
  it('loads Italian client portal resources', async () => {
    await i18n.changeLanguage('it');
    expect(i18n.t('signIn.title')).toBe('Accedi');
    await i18n.changeLanguage('en');
  });
});

describe('Task status translations across all 9 locales', () => {
  const locales = ['al', 'de', 'en', 'es', 'fr', 'it', 'pl', 'pt', 'zh'] as const;

  it.each(locales)('provides cancelled status and filter labels for %s', async locale => {
    await i18n.changeLanguage(locale);
    expect(i18n.t('status.task.cancelled')).not.toBe('status.task.cancelled');
    expect(i18n.t('tasks.showCancelled')).not.toBe('tasks.showCancelled');
    expect(i18n.t('tasks.noneMatching')).not.toBe('tasks.noneMatching');
    await i18n.changeLanguage('en');
  });
});
