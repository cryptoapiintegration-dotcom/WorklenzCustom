import { IServerResponse } from '@/types/common.types';
import apiClient from '../api-client';
import { API_BASE_URL } from '@/shared/constants';

export interface IPublicConfig {
  disable_public_signup: boolean;
  disable_team_creation: boolean;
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
