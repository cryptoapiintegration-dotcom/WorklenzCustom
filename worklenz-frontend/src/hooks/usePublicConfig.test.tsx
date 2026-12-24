import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getConfig = vi.hoisted(() => vi.fn());
vi.mock('@/api/public-config/public-config.api.service', () => ({
  publicConfigApiService: { getConfig },
}));

import { resetPublicConfigForTests, usePublicConfig } from './usePublicConfig';

describe('usePublicConfig', () => {
  beforeEach(() => {
    getConfig.mockReset();
    resetPublicConfigForTests();
  });

  it('defaults both flags to false before the request settles', () => {
    getConfig.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => usePublicConfig());
    expect(result.current.isLoaded).toBe(false);
    expect(result.current.config).toEqual({
      disable_public_signup: false,
      disable_team_creation: false,
    });
  });

  it('exposes the flags returned by the server', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: true, disable_team_creation: true });
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config).toEqual({
      disable_public_signup: true,
      disable_team_creation: true,
    });
  });

  it('falls back to the safe defaults when the request fails', async () => {
    getConfig.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config).toEqual({
      disable_public_signup: false,
      disable_team_creation: false,
    });
  });

  it('fetches only once across hook instances', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: false, disable_team_creation: true });
    const first = renderHook(() => usePublicConfig());
    await waitFor(() => expect(first.result.current.isLoaded).toBe(true));
    const second = renderHook(() => usePublicConfig());
    expect(second.result.current.config.disable_team_creation).toBe(true);
    expect(getConfig).toHaveBeenCalledTimes(1);
  });
});
