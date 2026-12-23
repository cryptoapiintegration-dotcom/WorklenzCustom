import axios from 'axios';
import config from '@/config/env';
import { API_BASE_URL } from '@/shared/constants';

/** Instance-level configuration served by `GET /api/v1/public/config` (no authentication). */
export interface IPublicConfig {
  simplified_ui: boolean;
}

const PUBLIC_CONFIG_TIMEOUT_MS = 8000;

export const publicConfigApiService = {
  /**
   * Uses a bare axios call on purpose: the endpoint is public, so the shared client's
   * auth/CSRF interceptors (which may redirect on 401) must not be involved.
   */
  getPublicConfig: async (): Promise<IPublicConfig> => {
    const response = await axios.get<Partial<IPublicConfig>>(
      `${config.apiUrl}${API_BASE_URL}/public/config`,
      {
        withCredentials: true,
        timeout: PUBLIC_CONFIG_TIMEOUT_MS,
        headers: { Accept: 'application/json' },
      }
    );
    return { simplified_ui: response.data?.simplified_ui === true };
  },
};
