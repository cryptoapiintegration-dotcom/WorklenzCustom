import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import publicConfigReducer, {
  PublicConfigState,
} from '@/features/public-config/public-config.slice';
import { useIsSimplifiedUi, useSimplifiedUi } from './useSimplifiedUi';

const renderWithState = <T,>(hook: () => T, preloaded?: PublicConfigState) => {
  const store = configureStore({
    reducer: { publicConfigReducer },
    preloadedState: preloaded ? { publicConfigReducer: preloaded } : undefined,
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(hook, { wrapper });
};

describe('useSimplifiedUi', () => {
  it('is disabled and not loaded by default', () => {
    const { result } = renderWithState(() => useSimplifiedUi());
    expect(result.current).toEqual({ simplifiedUi: false, loaded: false });
  });

  it('reflects a loaded, enabled flag', () => {
    const { result } = renderWithState(() => useSimplifiedUi(), {
      simplifiedUi: true,
      loaded: true,
      loading: false,
    });
    expect(result.current).toEqual({ simplifiedUi: true, loaded: true });
  });

  it('useIsSimplifiedUi returns only the flag', () => {
    const { result } = renderWithState(() => useIsSimplifiedUi(), {
      simplifiedUi: true,
      loaded: true,
      loading: false,
    });
    expect(result.current).toBe(true);
  });

  it('treats a store without the slice as settled with the full UI', () => {
    const store = configureStore({ reducer: { other: (s: object = {}) => s } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const { result } = renderHook(() => useSimplifiedUi(), { wrapper });
    expect(result.current).toEqual({ simplifiedUi: false, loaded: true });
  });
});
