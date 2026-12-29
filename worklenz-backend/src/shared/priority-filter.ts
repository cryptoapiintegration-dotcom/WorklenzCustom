/** Filter value that selects tasks without a priority (priority_id IS NULL). */
export const NO_PRIORITY_FILTER = "none";

export function splitPriorityFilter(values: string[]): { ids: string[]; includesNone: boolean } {
  return {
    ids: values.filter(value => value !== NO_PRIORITY_FILTER),
    includesNone: values.includes(NO_PRIORITY_FILTER),
  };
}

/**
 * SQL condition for a priority filter.
 *
 * @param column the priority column, e.g. `t.priority_id`
 * @param idCondition condition matching the selected priority ids, or null when none are selected
 * @param includesNone whether tasks without a priority are selected
 */
export function buildPriorityCondition(column: string, idCondition: string | null, includesNone: boolean): string {
  if (!includesNone) return idCondition ?? "";
  if (!idCondition) return `${column} IS NULL`;
  return `(${column} IS NULL OR ${idCondition})`;
}

/** Label and neutral colours of the group holding tasks without a priority. */
export const NO_PRIORITY_GROUP_NAME = "No priority";
export const NO_PRIORITY_COLOR = "#d9d9d9";
export const NO_PRIORITY_COLOR_DARK = "#8c8c8c";
