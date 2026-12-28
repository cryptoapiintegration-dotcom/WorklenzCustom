import { IServerResponse } from '@/types/common.types';
import {
  ICreateServiceTokenPayload,
  ICreateWebhookPayload,
  IServiceToken,
  IServiceTokenAccount,
  IServiceTokenCreated,
  IUpdateWebhookPayload,
  IWebhook,
  IWebhookCreated,
  IWebhookDeliveriesResponse,
  IWebhookDelivery,
  IWebhookEventDescriptor,
} from '@/types/webhooks/webhooks.types';
import apiClient from '../api-client';

const API_BASE_URL = '/api/v1/webhooks';
const SILENT_REQUEST_CONFIG = { headers: { 'X-Silent-Request': '1' } };

export const webhooksApiService = {
  async listEvents(): Promise<IServerResponse<IWebhookEventDescriptor[]>> {
    const response = await apiClient.get<IServerResponse<IWebhookEventDescriptor[]>>(
      `${API_BASE_URL}/events`,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async list(projectId?: string | null): Promise<IServerResponse<IWebhook[]>> {
    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
    const response = await apiClient.get<IServerResponse<IWebhook[]>>(
      `${API_BASE_URL}${query}`,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async create(payload: ICreateWebhookPayload): Promise<IServerResponse<IWebhookCreated>> {
    const response = await apiClient.post<IServerResponse<IWebhookCreated>>(
      API_BASE_URL,
      payload,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async update(
    id: string,
    payload: IUpdateWebhookPayload
  ): Promise<IServerResponse<IWebhook>> {
    const response = await apiClient.put<IServerResponse<IWebhook>>(
      `${API_BASE_URL}/${id}`,
      payload,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async remove(id: string): Promise<IServerResponse<{ id: string }>> {
    const response = await apiClient.delete<IServerResponse<{ id: string }>>(
      `${API_BASE_URL}/${id}`,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async rotateSecret(id: string): Promise<IServerResponse<IWebhookCreated>> {
    const response = await apiClient.post<IServerResponse<IWebhookCreated>>(
      `${API_BASE_URL}/${id}/rotate-secret`,
      undefined,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async ping(id: string): Promise<IServerResponse<IWebhookDelivery>> {
    const response = await apiClient.post<IServerResponse<IWebhookDelivery>>(
      `${API_BASE_URL}/${id}/ping`,
      undefined,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async listDeliveries(
    id: string,
    index = 1,
    size = 20
  ): Promise<IServerResponse<IWebhookDeliveriesResponse>> {
    const response = await apiClient.get<IServerResponse<IWebhookDeliveriesResponse>>(
      `${API_BASE_URL}/${id}/deliveries?index=${index}&size=${size}`,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async listTokens(silent = true): Promise<IServerResponse<IServiceToken[]>> {
    const response = await apiClient.get<IServerResponse<IServiceToken[]>>(
      `${API_BASE_URL}/tokens`,
      silent ? SILENT_REQUEST_CONFIG : undefined
    );
    return response.data;
  },

  async listTokenAccounts(): Promise<IServerResponse<IServiceTokenAccount[]>> {
    const response = await apiClient.get<IServerResponse<IServiceTokenAccount[]>>(
      `${API_BASE_URL}/tokens/accounts`,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async createToken(
    payload: ICreateServiceTokenPayload
  ): Promise<IServerResponse<IServiceTokenCreated>> {
    const response = await apiClient.post<IServerResponse<IServiceTokenCreated>>(
      `${API_BASE_URL}/tokens`,
      payload,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async rotateToken(id: string): Promise<IServerResponse<IServiceTokenCreated>> {
    const response = await apiClient.post<IServerResponse<IServiceTokenCreated>>(
      `${API_BASE_URL}/tokens/${id}/rotate`,
      undefined,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },

  async revokeToken(id: string): Promise<IServerResponse<{ id: string }>> {
    const response = await apiClient.delete<IServerResponse<{ id: string }>>(
      `${API_BASE_URL}/${id ? `tokens/${id}` : 'tokens'}`,
      SILENT_REQUEST_CONFIG
    );
    return response.data;
  },
};
