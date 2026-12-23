import { describe, expect, it, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { publicConfigApiService } from './public-config.api.service';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));

const get = vi.mocked(axios.get);

describe('publicConfigApiService', () => {
  beforeEach(() => get.mockReset());

  it('requests the unauthenticated public config endpoint', async () => {
    get.mockResolvedValue({ data: { simplified_ui: true } });

    await expect(publicConfigApiService.getPublicConfig()).resolves.toEqual({ simplified_ui: true });
    expect(get.mock.calls[0][0]).toMatch(/\/api\/v1\/public\/config$/);
  });

  it.each([{}, { simplified_ui: 'true' }, { simplified_ui: 1 }, null])(
    'treats %j as simplified_ui=false',
    async data => {
      get.mockResolvedValue({ data });
      await expect(publicConfigApiService.getPublicConfig()).resolves.toEqual({
        simplified_ui: false,
      });
    }
  );
});
