import { describe, it, expect, beforeAll } from 'vitest';
import i18next from 'i18next';
import ruAllProjectList from '../../../public/locales/ru/all-project-list.json';
import enAllProjectList from '../../../public/locales/en/all-project-list.json';

// The project list header renders t('projectCount', { count }) from the all-project-list namespace.
describe('projectCount plural forms', () => {
  beforeAll(async () => {
    await i18next.init({
      lng: 'ru',
      fallbackLng: false,
      ns: ['all-project-list'],
      defaultNS: 'all-project-list',
      resources: {
        ru: { 'all-project-list': ruAllProjectList },
        en: { 'all-project-list': enAllProjectList },
      },
      interpolation: { escapeValue: false },
    });
  });

  it.each([
    [1, '1 проект'],
    [2, '2 проекта'],
    [5, '5 проектов'],
    [21, '21 проект'],
    [25, '25 проектов'],
  ])('renders %i in Russian as "%s"', (count, expected) => {
    expect(i18next.t('projectCount', { count, lng: 'ru' })).toBe(expected);
  });

  it.each([
    [1, '1 project'],
    [25, '25 projects'],
  ])('renders %i in English as "%s"', (count, expected) => {
    expect(i18next.t('projectCount', { count, lng: 'en' })).toBe(expected);
  });
});
