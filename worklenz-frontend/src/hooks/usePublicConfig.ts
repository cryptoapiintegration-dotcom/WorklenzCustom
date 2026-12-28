import { useEffect, useSyncExternalStore } from 'react';
import {
  IPublicConfig,
  publicConfigApiService,
} from '@/api/public-config/public-config.api.service';

export interface IPublicConfigState {
  config: IPublicConfig;
  /** True once the request settled (success or failure). */
  isLoaded: boolean;
}

// Safe default: nothing is locked down, so a failed request never hides legitimate UI.
const DEFAULT_CONFIG: IPublicConfig = {
  disable_public_signup: false,
  disable_team_creation: false,
  oidc_enabled: false,
  oidc_provider_label: '',
  simplified_ui: false,
};

let state: IPublicConfigState = { config: DEFAULT_CONFIG, isLoaded: false };
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const setState = (next: IPublicConfigState) => {
  state = next;
  listeners.forEach(listener => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getSnapshot = () => state;

/** Fetches /api/v1/public/config once per page load; later calls reuse the result. */
export const prefetchPublicConfig = (): Promise<void> => {
  if (state.isLoaded) return Promise.resolve();
  if (!inflight) {
    inflight = publicConfigApiService
      .getConfig()
      .then(body => {
        setState({
          config: {
            disable_public_signup: body?.disable_public_signup === true,
            disable_team_creation: body?.disable_team_creation === true,
            // Anything but an explicit `true` (including a malformed payload) means no OIDC button.
            oidc_enabled: body?.oidc_enabled === true,
            oidc_provider_label:
              body?.oidc_enabled === true && typeof body?.oidc_provider_label === 'string'
                ? body.oidc_provider_label.trim()
                : '',
            simplified_ui: body?.simplified_ui === true,
          },
          isLoaded: true,
        });
      })
      .catch(() => {
        setState({ config: DEFAULT_CONFIG, isLoaded: true });
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
};

/** Current config snapshot (non-reactive); defaults until the request settles. */
export const getPublicConfigSnapshot = (): IPublicConfigState => state;

/** Test helper: forget the cached config. */
export const resetPublicConfigForTests = () => {
  inflight = null;
  setState({ config: DEFAULT_CONFIG, isLoaded: false });
};

export const usePublicConfig = (): IPublicConfigState => {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void prefetchPublicConfig();
  }, []);

  return snapshot;
};

export default usePublicConfig;
