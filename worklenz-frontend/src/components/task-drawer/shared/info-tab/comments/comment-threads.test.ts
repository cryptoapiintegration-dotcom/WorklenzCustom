import { describe, expect, it } from 'vitest';
import { buildCommentThreads, countThreadComments } from './comment-threads';
import { ITaskCommentViewModel } from '@/types/tasks/task-comments.types';

const c = (id: string, created_at: string, extra: Partial<ITaskCommentViewModel> = {}) =>
  ({ id, created_at, ...extra }) as ITaskCommentViewModel;

describe('buildCommentThreads', () => {
  it('groups replies under their root and orders by created_at', () => {
    const threads = buildCommentThreads([
      c('r2', '2026-01-02T00:00:00Z', { parent_comment_id: 'a' }),
      c('a', '2026-01-01T00:00:00Z'),
      c('b', '2026-01-03T00:00:00Z'),
      c('r1', '2026-01-01T12:00:00Z', { parent_comment_id: 'a' }),
    ]);
    expect(threads.map(t => t.threadId)).toEqual(['a', 'b']);
    expect(threads[0].replies.map(r => r.id)).toEqual(['r1', 'r2']);
    expect(threads[0].isOrphan).toBe(false);
    expect(countThreadComments(threads[0])).toBe(3);
  });

  it('keeps replies whose root is missing as an orphan thread without crashing', () => {
    const threads = buildCommentThreads([
      c('b', '2026-01-03T00:00:00Z'),
      c('o1', '2026-01-04T00:00:00Z', { parent_comment_id: 'missing' }),
      c('o2', '2026-01-02T00:00:00Z', { parent_comment_id: 'missing' }),
    ]);
    const orphan = threads.find(t => t.isOrphan)!;
    expect(orphan.root).toBeNull();
    expect(orphan.threadId).toBe('missing');
    expect(orphan.replies.map(r => r.id)).toEqual(['o2', 'o1']);
    // Orphan thread sorted by its first reply (before root b)
    expect(threads.map(t => t.threadId)).toEqual(['missing', 'b']);
    expect(countThreadComments(orphan)).toBe(2);
  });

  it('flags resolved roots and handles an empty list', () => {
    expect(buildCommentThreads([])).toEqual([]);
    const [thread] = buildCommentThreads([c('a', '2026-01-01T00:00:00Z', { resolved_at: '2026-01-02T00:00:00Z' })]);
    expect(thread.isResolved).toBe(true);
  });
});
