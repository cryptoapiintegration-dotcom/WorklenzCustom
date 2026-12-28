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
      oidc_enabled: false,
      oidc_provider_label: '',
      simplified_ui: false,
    });
  });

  it('exposes the flags returned by the server', async () => {
    getConfig.mockResolvedValue({
      disable_public_signup: true,
      disable_team_creation: true,
      simplified_ui: true,
    });
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config).toEqual({
      disable_public_signup: true,
      disable_team_creation: true,
      oidc_enabled: false,
      oidc_provider_label: '',
      simplified_ui: true,
    });
  });

  it('falls back to the safe defaults when the request fails', async () => {
    getConfig.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config).toEqual({
      disable_public_signup: false,
      disable_team_creation: false,
      oidc_enabled: false,
      oidc_provider_label: '',
      simplified_ui: false,
    });
  });

  it('fetches only once across hook instances', async () => {
    getConfig.mockResolvedValue({
      disable_public_signup: false,
      disable_team_creation: true,
      simplified_ui: false,
    });
    const first = renderHook(() => usePublicConfig());
    await waitFor(() => expect(first.result.current.isLoaded).toBe(true));
    const second = renderHook(() => usePublicConfig());
    expect(second.result.current.config.disable_team_creation).toBe(true);
    expect(getConfig).toHaveBeenCalledTimes(1);
  });

  it('exposes the OIDC flags and trims the provider label', async () => {
    getConfig.mockResolvedValue({
      disable_public_signup: false,
      disable_team_creation: false,
      oidc_enabled: true,
      oidc_provider_label: '  Zitadel ',
    });
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config.oidc_enabled).toBe(true);
    expect(result.current.config.oidc_provider_label).toBe('Zitadel');
  });

  it.each([
    ['a string', 'true'],
    ['a number', 1],
    ['missing', undefined],
    ['null', null],
  ])('treats oidc_enabled as disabled when it is %s', async (_name, value) => {
    getConfig.mockResolvedValue({
      disable_public_signup: false,
      disable_team_creation: false,
      oidc_enabled: value,
      oidc_provider_label: 'Zitadel',
    });
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config.oidc_enabled).toBe(false);
    expect(result.current.config.oidc_provider_label).toBe('');
  });

  it('ignores a non-string provider label', async () => {
    getConfig.mockResolvedValue({ oidc_enabled: true, oidc_provider_label: 42 });
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config.oidc_enabled).toBe(true);
    expect(result.current.config.oidc_provider_label).toBe('');
  });

  it('treats a malformed payload as everything disabled', async () => {
    getConfig.mockResolvedValue('oops');
    const { result } = renderHook(() => usePublicConfig());
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.config.oidc_enabled).toBe(false);
    expect(result.current.config.disable_public_signup).toBe(false);
  });
});
