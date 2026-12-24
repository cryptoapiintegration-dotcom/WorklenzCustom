import { formatDate as formatLocalized } from '@/utils/dateUtils';

/**
 * Formats a task/subtask date on a Kanban card in the active language
 * ("Dec 22, 2026" in English, "22 дек. 2026" in Russian).
 * Parses the date as a local date to avoid timezone issues
 * (e.g. "2024-02-10" should display as Feb 10, not Feb 9).
 */
export const formatTaskCardDate = (dateString: string, language?: string): string => {
  try {
    // Handle both "YYYY-MM-DD" and ISO timestamps ("YYYY-MM-DDTHH:mm:ss.sssZ"):
    // keep just the date part.
    const datePart = dateString.includes('T') ? dateString.split('T')[0] : dateString;
    const [year, month, day] = datePart.split('-').map(Number);
    // Create date in local timezone (month is 0-indexed)
    const date = new Date(year, month - 1, day);
    return formatLocalized(date, 'MMM D, YYYY', language);
  } catch {
    return '';
  }
};
