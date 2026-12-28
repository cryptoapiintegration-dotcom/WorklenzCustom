import { describe, expect, it, vi, beforeEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import publicConfigReducer, {
  fetchPublicConfig,
  initialPublicConfigState,
} from './public-config.slice';
import { resetPublicConfigForTests } from '@/hooks/usePublicConfig';

// The slice reads the merged GET /api/v1/public/config response through the shared loader.
const getPublicConfig = vi.hoisted(() => vi.fn());
vi.mock('@/api/public-config/public-config.api.service', () => ({
  publicConfigApiService: { getConfig: getPublicConfig },
}));

const serverConfig = (simplified_ui: boolean) => ({
  disable_public_signup: false,
  disable_team_creation: false,
  simplified_ui,
});

const createStore = () => configureStore({ reducer: { publicConfigReducer } });

describe('public-config slice', () => {
  beforeEach(() => {
    getPublicConfig.mockReset();
    resetPublicConfigForTests();
  });

  it('defaults to simplifiedUi=false and loaded=false', () => {
    const state = createStore().getState().publicConfigReducer;
    expect(state).toEqual(initialPublicConfigState);
    expect(state.simplifiedUi).toBe(false);
    expect(state.loaded).toBe(false);
  });

  it('stores simplified_ui=true and marks the config as loaded', async () => {
    getPublicConfig.mockResolvedValue(serverConfig(true));
    const store = createStore();

    const promise = store.dispatch(fetchPublicConfig());
    expect(store.getState().publicConfigReducer.loading).toBe(true);
    await promise;

    expect(store.getState().publicConfigReducer).toEqual({
      simplifiedUi: true,
      loaded: true,
      loading: false,
    });
  });

  it('keeps the full UI when the flag is false', async () => {
    getPublicConfig.mockResolvedValue(serverConfig(false));
    const store = createStore();

    await store.dispatch(fetchPublicConfig());

    expect(store.getState().publicConfigReducer.simplifiedUi).toBe(false);
    expect(store.getState().publicConfigReducer.loaded).toBe(true);
  });

  it('falls back to false (and still becomes loaded) when the request fails', async () => {
    getPublicConfig.mockRejectedValue(new Error('Network Error'));
    const store = createStore();

    await store.dispatch(fetchPublicConfig());

    expect(store.getState().publicConfigReducer).toEqual({
      simplifiedUi: false,
      loaded: true,
      loading: false,
    });
  });

  it('treats a response without simplified_ui (older server) as false', async () => {
    getPublicConfig.mockResolvedValue({ disable_public_signup: true, disable_team_creation: false });
    const store = createStore();

    await store.dispatch(fetchPublicConfig());

    expect(store.getState().publicConfigReducer.simplifiedUi).toBe(false);
    expect(store.getState().publicConfigReducer.loaded).toBe(true);
  });

  it('fetches only once', async () => {
    getPublicConfig.mockResolvedValue(serverConfig(true));
    const store = createStore();

    await Promise.all([store.dispatch(fetchPublicConfig()), store.dispatch(fetchPublicConfig())]);
    await store.dispatch(fetchPublicConfig());

    expect(getPublicConfig).toHaveBeenCalledTimes(1);
  });
});
