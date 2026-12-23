import { useContext, useSyncExternalStore } from 'react';
import { ReactReduxContext } from 'react-redux';

type ThemeMode = 'light' | 'dark';

const noopSubscribe = () => () => {};

/**
 * Current app theme mode. Unlike `useAppSelector` it does not throw when no Redux
 * `<Provider>` is mounted (isolated renders fall back to light).
 */
export const useThemeMode = (): ThemeMode => {
  const context = useContext(ReactReduxContext);
  const store = context?.store;
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    () => (store?.getState()?.themeReducer?.mode as ThemeMode | undefined) ?? 'light',
    () => 'light'
  );
};

export default useThemeMode;
