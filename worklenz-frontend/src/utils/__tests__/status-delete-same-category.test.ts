import {
  findReplacementStatusesForDelete,
  findSameCategoryReplacementStatus,
  findSameCategoryStatuses,
  isLastStatusInCategory,
} from '../status-delete-same-category';

const statuses = [
  { id: 'a', name: 'To Do', category_id: 'todo' },
  { id: 'b', name: 'Ready', category_id: 'todo' },
  { id: 'c', name: 'Doing', category_id: 'doing' },
  { id: 'd', name: 'Cancelled', category_id: 'cancelled' },
];

describe('status-delete-same-category', () => {
  it('finds same-category replacements excluding the deleted status', () => {
    expect(findSameCategoryStatuses(statuses, 'a', 'todo').map(s => s.id)).toEqual(['b']);
    expect(findSameCategoryReplacementStatus(statuses, 'a', 'todo')?.id).toBe('b');
  });

  it('detects the last status in a non-cancelled category but allows 0+ in cancelled', () => {
    expect(isLastStatusInCategory(statuses, 'c', 'doing')).toBe(true);
    expect(isLastStatusInCategory(statuses, 'a', 'todo')).toBe(false);
    expect(isLastStatusInCategory(statuses, 'd', 'cancelled', true)).toBe(false);
  });

  it('returns no replacement when non-cancelled category would become empty, but allows fallback for cancelled', () => {
    expect(findSameCategoryReplacementStatus(statuses, 'c', 'doing')).toBeUndefined();
    expect(findReplacementStatusesForDelete(statuses, 'c', 'doing', false)).toEqual([]);
    expect(
      findReplacementStatusesForDelete(statuses, 'd', 'cancelled', true).map(s => s.id)
    ).toEqual(['a', 'b', 'c']);
  });
});
