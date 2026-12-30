import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { getIntlLocale } from '@/utils/dateUtils';

/**
 * Formats server timestamps in the viewer's profile time zone, which is the zone the daily totals
 * are computed in and may differ from the device's.
 */
export const useWorkdayDateTime = (timeZone?: string) => {
  const { i18n } = useTranslation();

  return useMemo(() => {
    const formatter = new Intl.DateTimeFormat(getIntlLocale(i18n.language), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    });
    return (value: string | null) => (value ? formatter.format(new Date(value)) : '—');
  }, [i18n.language, timeZone]);
};
