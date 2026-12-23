import { describe, expect, it, vi, beforeEach } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import publicConfigReducer, {
  fetchPublicConfig,
  initialPublicConfigState,
} from './public-config.slice';
import { publicConfigApiService } from '@/api/public-config/public-config.api.service';

vi.mock('@/api/public-config/public-config.api.service', () => ({
  publicConfigApiService: { getPublicConfig: vi.fn() },
}));

const getPublicConfig = vi.mocked(publicConfigApiService.getPublicConfig);

const createStore = () => configureStore({ reducer: { publicConfigReducer } });

describe('public-config slice', () => {
  beforeEach(() => {
    getPublicConfig.mockReset();
  });

  it('defaults to simplifiedUi=false and loaded=false', () => {
    const state = createStore().getState().publicConfigReducer;
    expect(state).toEqual(initialPublicConfigState);
    expect(state.simplifiedUi).toBe(false);
    expect(state.loaded).toBe(false);
  });

  it('stores simplified_ui=true and marks the config as loaded', async () => {
    getPublicConfig.mockResolvedValue({ simplified_ui: true });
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
    getPublicConfig.mockResolvedValue({ simplified_ui: false });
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

  it('fetches only once', async () => {
    getPublicConfig.mockResolvedValue({ simplified_ui: true });
    const store = createStore();

    await Promise.all([store.dispatch(fetchPublicConfig()), store.dispatch(fetchPublicConfig())]);
    await store.dispatch(fetchPublicConfig());

    expect(getPublicConfig).toHaveBeenCalledTimes(1);
  });
});
