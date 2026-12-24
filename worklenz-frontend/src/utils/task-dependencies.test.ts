import { describe, expect, it } from 'vitest';
import { IDependencyType, ITaskDependencies } from '@/types/tasks/task-dependency.types';
import { findBlockedByDependencyId } from './task-dependencies';

const dependencies: ITaskDependencies = {
  blocked_by: [
    { id: 'dep-b-c', related_task_id: 'task-c', task_name: 'C', task_key: 'P-3', dependency_type: IDependencyType.BLOCKED_BY },
  ],
  blocks: [
    { id: 'dep-a-b', related_task_id: 'task-a', task_name: 'A', task_key: 'P-1', dependency_type: IDependencyType.BLOCKED_BY },
  ],
};

describe('findBlockedByDependencyId', () => {
  it('returns the dependency row id of the blocker in blocked_by', () => {
    expect(findBlockedByDependencyId(dependencies, 'task-c')).toBe('dep-b-c');
  });

  it('does not match a task that only appears in the reverse (blocks) direction', () => {
    expect(findBlockedByDependencyId(dependencies, 'task-a')).toBeNull();
  });

  it('returns null for unknown tasks and missing responses', () => {
    expect(findBlockedByDependencyId(dependencies, 'task-x')).toBeNull();
    expect(findBlockedByDependencyId(undefined, 'task-c')).toBeNull();
    expect(findBlockedByDependencyId(null, 'task-c')).toBeNull();
  });
});
