import { IServerResponse } from '@/types/common.types';
import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { ITaskStatus } from '@/types/status.types';

const rootUrl = `${API_BASE_URL}/team-default-statuses`;

export interface ITeamDefaultStatus extends ITaskStatus {
  id: string;
  name: string;
  category_id: string;
  category_name?: string;
  category_color_code?: string;
  custom_color_code?: string | null;
  sort_order?: number;
  is_default?: boolean;
}

export interface ITeamDefaultStatusCreateRequest {
  name: string;
  category_id: string;
  color_code?: string | null;
  is_closed?: boolean;
}

export const teamDefaultStatusApiService = {
  getDefaultStatuses: async (): Promise<IServerResponse<ITeamDefaultStatus[]>> => {
    const response = await apiClient.get<IServerResponse<ITeamDefaultStatus[]>>(rootUrl);
    return response.data;
  },

  createDefaultStatus: async (
    body: ITeamDefaultStatusCreateRequest
  ): Promise<IServerResponse<ITeamDefaultStatus>> => {
    const response = await apiClient.post<IServerResponse<ITeamDefaultStatus>>(rootUrl, body);
    return response.data;
  },

  updateDefaultStatusName: async (
    id: string,
    name: string
  ): Promise<IServerResponse<ITeamDefaultStatus>> => {
    const response = await apiClient.put<IServerResponse<ITeamDefaultStatus>>(
      `${rootUrl}/name/${id}`,
      { name }
    );
    return response.data;
  },

  updateDefaultStatusColor: async (
    id: string,
    colorCode: string | null
  ): Promise<IServerResponse<ITeamDefaultStatus>> => {
    const response = await apiClient.put<IServerResponse<ITeamDefaultStatus>>(
      `${rootUrl}/color/${id}`,
      { color_code: colorCode }
    );
    return response.data;
  },

  updateDefaultStatusCategory: async (
    id: string,
    categoryId: string,
    isClosed?: boolean
  ): Promise<IServerResponse<ITeamDefaultStatus>> => {
    const response = await apiClient.put<IServerResponse<ITeamDefaultStatus>>(
      `${rootUrl}/category/${id}`,
      {
        category_id: categoryId,
        ...(typeof isClosed === 'boolean' ? { is_closed: isClosed } : {}),
      }
    );
    return response.data;
  },

  updateDefaultStatusOrder: async (
    statusOrder: string[]
  ): Promise<IServerResponse<{ updated_count: number }>> => {
    const response = await apiClient.put<IServerResponse<{ updated_count: number }>>(
      `${rootUrl}/order`,
      { status_order: statusOrder }
    );
    return response.data;
  },

  deleteDefaultStatus: async (id: string): Promise<IServerResponse<{ id: string }>> => {
    const response = await apiClient.delete<IServerResponse<{ id: string }>>(
      `${rootUrl}/${id}`
    );
    return response.data;
  },

  resetDefaultStatuses: async (): Promise<IServerResponse<ITeamDefaultStatus[]>> => {
    const response = await apiClient.post<IServerResponse<ITeamDefaultStatus[]>>(
      `${rootUrl}/reset`
    );
    return response.data;
  },
};
