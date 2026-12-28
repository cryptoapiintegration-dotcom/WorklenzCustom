import { IServerResponse } from '@/types/common.types';
import apiClient from '../api-client';
import { API_BASE_URL } from '@/shared/constants';

export interface IPublicConfig {
  disable_public_signup: boolean;
  disable_team_creation: boolean;
  /** Strict boolean: only an explicit `true` enables the OIDC sign-in button. */
  oidc_enabled: boolean;
  /** Display name of the OIDC provider; empty when unset (UI falls back to a default label). */
  oidc_provider_label: string;
  /** Mirrors the instance-level WORKLENZ_SIMPLIFIED_UI flag (strict "true" on the server). */
  simplified_ui: boolean;
}

const rootUrl = `${API_BASE_URL}/public`;

export const publicConfigApiService = {
  // Unauthenticated; silent so a failure never raises a global error alert.
  async getConfig(): Promise<IPublicConfig> {
    const response = await apiClient.get<IServerResponse<IPublicConfig>>(`${rootUrl}/config`, {
      headers: { 'X-Silent-Request': '1' },
    });
    return response.data.body;
  },
};
