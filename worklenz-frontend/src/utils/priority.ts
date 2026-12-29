/**
 * A task whose priority nobody chose has no priority: `priority_id` is null in the API.
 * Priority grouping shows such tasks in a group with the `Unmapped` id (the same key the
 * socket handlers map back to null).
 * Equals UNMAPPED from shared/constants, which is not imported: that module pulls antd icons
 * into every consumer of this helper.
 */
export const NO_PRIORITY_GROUP_ID = 'Unmapped';

/** Priority filter value that selects tasks without a priority. */
export const NO_PRIORITY_FILTER = 'none';

export const NO_PRIORITY_COLOR = '#d9d9d9';
export const NO_PRIORITY_COLOR_DARK = '#8c8c8c';

export type PriorityKey = 'low' | 'medium' | 'high' | 'critical';

const PRIORITY_KEYS_BY_VALUE: PriorityKey[] = ['low', 'medium', 'high', 'critical'];

export const priorityKeyFromValue = (value: unknown): PriorityKey | null => {
  if (value === null || value === undefined || value === '') return null;
  return PRIORITY_KEYS_BY_VALUE[Number(value)] ?? null;
};

export const priorityValueFromKey = (key: string | null | undefined): number | undefined => {
  const value = PRIORITY_KEYS_BY_VALUE.indexOf(key as PriorityKey);
  return value === -1 ? undefined : value;
};

/** Converts a group id or a selected option to the `priority_id` sent to the server. */
export const toPriorityId = (value: string | null | undefined): string | null =>
  value && value !== NO_PRIORITY_GROUP_ID ? value : null;

export const getNoPriorityColor = (isDarkMode: boolean): string =>
  isDarkMode ? NO_PRIORITY_COLOR_DARK : NO_PRIORITY_COLOR;

/** Neutral colour for text and line marks: the light swatch colour is unreadable on white. */
export const getNoPriorityTextColor = (isDarkMode: boolean): string =>
  isDarkMode ? NO_PRIORITY_COLOR_DARK : '#595959';
