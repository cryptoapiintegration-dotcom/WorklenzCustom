import { shallowEqual } from 'react-redux';
import { useAppSelector } from '@/hooks/useAppSelector';

export interface SimplifiedUiState {
  /** True when the instance runs with WORKLENZ_SIMPLIFIED_UI=true. */
  simplifiedUi: boolean;
  /** True once the public config request has settled. `simplifiedUi` is `false` until then. */
  loaded: boolean;
}

/**
 * Single shared entry point for the WORKLENZ_SIMPLIFIED_UI flag. Components that must
 * hide a control in the simplified UI (timers, Billable / Recurring / Estimation, the Time Log
 * tab, hidden project tabs, ...) should use this hook instead of reading the store directly.
 */
export const useSimplifiedUi = (): SimplifiedUiState =>
  useAppSelector(
    state => ({
      simplifiedUi: state.publicConfigReducer?.simplifiedUi ?? false,
      // A store without the slice has no config to wait for: treat it as already settled.
      loaded: state.publicConfigReducer?.loaded ?? true,
    }),
    shallowEqual
  );

/** Convenience wrapper for components that only need the flag. */
export const useIsSimplifiedUi = (): boolean => useSimplifiedUi().simplifiedUi;
