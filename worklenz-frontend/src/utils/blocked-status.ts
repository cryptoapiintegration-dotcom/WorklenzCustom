/** Statuses carry no "blocked" flag, so the seeded status is recognised by its name. */
export const isBlockedStatusName = (name?: string): boolean =>
  name?.trim().toLowerCase() === 'blocked';
