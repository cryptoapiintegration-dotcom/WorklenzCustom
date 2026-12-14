/**
 * Helpers for deleting a project status while keeping at least one status
 * under each category and moving tasks only within the same category.
 */

export interface StatusWithCategory {
  id?: string | null;
  name?: string | null;
  category_id?: string | null;
}

export const EXISTING_STATUS_PER_CATEGORY_ERROR =
  'At least one status should exists under each category.';

/** Other statuses that share the same category as the status being deleted. */
export const findSameCategoryStatuses = <T extends StatusWithCategory>(
  statuses: T[],
  statusId: string,
  categoryId?: string | null
): T[] => {
  if (!categoryId) return [];
  return statuses.filter(
    status =>
      !!status.id &&
      status.id !== statusId &&
      status.category_id === categoryId
  );
};

/** Prefer first same-category replacement; undefined when none exist. */
export const findSameCategoryReplacementStatus = <T extends StatusWithCategory>(
  statuses: T[],
  statusId: string,
  categoryId?: string | null
): T | undefined => findSameCategoryStatuses(statuses, statusId, categoryId)[0];

/**
 * Available replacement statuses when deleting a status.
 * Non-Cancelled categories require a same-category replacement; Cancelled allows
 * 0+ statuses so any other project status can be used when deleting the last one.
 */
export const findReplacementStatusesForDelete = <T extends StatusWithCategory>(
  statuses: T[],
  statusId: string,
  categoryId?: string | null,
  isCancelledCategory = false
): T[] => {
  const sameCategory = findSameCategoryStatuses(statuses, statusId, categoryId);
  if (sameCategory.length > 0 || !isCancelledCategory) {
    return sameCategory;
  }
  return statuses.filter(status => !!status.id && status.id !== statusId);
};

export const isLastStatusInCategory = <T extends StatusWithCategory>(
  statuses: T[],
  statusId: string,
  categoryId?: string | null,
  isCancelledCategory = false
): boolean => {
  if (!categoryId || isCancelledCategory) return false;
  const inCategory = statuses.filter(status => status.category_id === categoryId);
  return inCategory.length <= 1 && inCategory.some(status => status.id === statusId);
};
