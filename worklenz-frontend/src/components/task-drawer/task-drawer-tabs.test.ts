import { describe, expect, it } from 'vitest';
import { isTaskDrawerTabAvailable } from './task-drawer-tabs';

describe('isTaskDrawerTabAvailable', () => {
  it('keeps every tab when the simplified UI is off', () => {
    expect(isTaskDrawerTabAvailable('info', false)).toBe(true);
    expect(isTaskDrawerTabAvailable('timeLog', false)).toBe(true);
    expect(isTaskDrawerTabAvailable('activityLog', false)).toBe(true);
  });

  it('hides only the Time Log tab in the simplified UI', () => {
    expect(isTaskDrawerTabAvailable('info', true)).toBe(true);
    expect(isTaskDrawerTabAvailable('activityLog', true)).toBe(true);
    expect(isTaskDrawerTabAvailable('timeLog', true)).toBe(false);
  });
});
