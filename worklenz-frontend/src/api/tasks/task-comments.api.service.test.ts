import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('@api/api-client', () => ({ default: { post } }));

import taskCommentsApiService from './task-comments.api.service';

const body = { task_id: 'task-1', content: 'hi', attachments: [] };

describe('taskCommentsApiService.create', () => {
  beforeEach(() => {
    post.mockReset().mockResolvedValue({ data: { done: true } });
  });

  it('keeps the global toast by default', async () => {
    await taskCommentsApiService.create(body);

    expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/task-comments$/), body, undefined);
  });

  it('marks the request silent when the caller reports errors itself', async () => {
    await taskCommentsApiService.create(body, { silent: true });

    expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/task-comments$/), body, {
      headers: { 'X-Silent-Request': '1' },
    });
  });
});
