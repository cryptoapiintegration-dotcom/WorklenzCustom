import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { API_BASE_URL } from '@/shared/constants';
import { ensureCsrfToken, getCsrfToken } from '@/api/api-client';
import config from '@/config/env';
import { IServerResponse } from '@/types/common.types';
import {
  IChecklistItem,
  ICreateChecklistItemRequest,
  ICreateChecklistRequest,
  IDeleteChecklistItemRequest,
  IDeleteChecklistRequest,
  IReorderChecklistItemsRequest,
  IReorderChecklistsRequest,
  ITaskChecklist,
  IUpdateChecklistItemRequest,
  IUpdateChecklistRequest,
} from '@/types/tasks/task-checklist.types';

const rootUrl = '/task-checklists';

export const taskChecklistsApi = createApi({
  reducerPath: 'taskChecklistsApi',
  baseQuery: fetchBaseQuery({
    baseUrl: `${config.apiUrl}${API_BASE_URL}`,
    prepareHeaders: async headers => {
      const token = getCsrfToken() || (await ensureCsrfToken());
      if (token) headers.set('X-CSRF-Token', token);
      headers.set('Content-Type', 'application/json');
      return headers;
    },
    credentials: 'include',
  }),
  tagTypes: ['TaskChecklists'],
  endpoints: builder => ({
    getTaskChecklists: builder.query<ITaskChecklist[], string>({
      query: taskId => `${rootUrl}/${taskId}`,
      transformResponse: (response: IServerResponse<ITaskChecklist[]>) =>
        Array.isArray(response?.body) ? response.body : [],
      providesTags: (_result, _error, taskId) => [{ type: 'TaskChecklists', id: taskId }],
    }),

    createChecklist: builder.mutation<ITaskChecklist, ICreateChecklistRequest>({
      query: body => ({
        url: rootUrl,
        method: 'POST',
        body,
      }),
      transformResponse: (response: IServerResponse<ITaskChecklist>) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    updateChecklist: builder.mutation<ITaskChecklist, IUpdateChecklistRequest>({
      query: ({ id, name, sort_order }) => ({
        url: `${rootUrl}/${id}`,
        method: 'PATCH',
        body: {
          ...(name !== undefined ? { name } : {}),
          ...(sort_order !== undefined ? { sort_order } : {}),
        },
      }),
      transformResponse: (response: IServerResponse<ITaskChecklist>) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    deleteChecklist: builder.mutation<{ id: string; task_id: string }, IDeleteChecklistRequest>({
      query: ({ id }) => ({
        url: `${rootUrl}/${id}`,
        method: 'DELETE',
      }),
      transformResponse: (response: IServerResponse<{ id: string; task_id: string }>) =>
        response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    reorderChecklists: builder.mutation<
      { task_id: string; checklist_ids: string[] },
      IReorderChecklistsRequest
    >({
      query: body => ({
        url: `${rootUrl}/reorder`,
        method: 'PUT',
        body,
      }),
      transformResponse: (
        response: IServerResponse<{ task_id: string; checklist_ids: string[] }>
      ) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    createChecklistItem: builder.mutation<IChecklistItem, ICreateChecklistItemRequest>({
      query: ({ checklist_id, task_id: _taskId, ...body }) => ({
        url: `${rootUrl}/${checklist_id}/items`,
        method: 'POST',
        body,
      }),
      transformResponse: (response: IServerResponse<IChecklistItem>) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    updateChecklistItem: builder.mutation<IChecklistItem, IUpdateChecklistItemRequest>({
      query: ({ item_id, task_id: _taskId, ...body }) => ({
        url: `${rootUrl}/items/${item_id}`,
        method: 'PATCH',
        body,
      }),
      transformResponse: (response: IServerResponse<IChecklistItem>) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    deleteChecklistItem: builder.mutation<
      { id: string; checklist_id: string; task_id: string },
      IDeleteChecklistItemRequest
    >({
      query: ({ item_id }) => ({
        url: `${rootUrl}/items/${item_id}`,
        method: 'DELETE',
      }),
      transformResponse: (
        response: IServerResponse<{ id: string; checklist_id: string; task_id: string }>
      ) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),

    reorderChecklistItems: builder.mutation<
      { checklist_id: string; parent_item_id: string | null; item_ids: string[] },
      IReorderChecklistItemsRequest
    >({
      query: ({ checklist_id, task_id: _taskId, ...body }) => ({
        url: `${rootUrl}/${checklist_id}/items/reorder`,
        method: 'PUT',
        body,
      }),
      transformResponse: (
        response: IServerResponse<{
          checklist_id: string;
          parent_item_id: string | null;
          item_ids: string[];
        }>
      ) => response.body,
      invalidatesTags: (_result, _error, arg) => [{ type: 'TaskChecklists', id: arg.task_id }],
    }),
  }),
});

export const {
  useGetTaskChecklistsQuery,
  useCreateChecklistMutation,
  useUpdateChecklistMutation,
  useDeleteChecklistMutation,
  useReorderChecklistsMutation,
  useCreateChecklistItemMutation,
  useUpdateChecklistItemMutation,
  useDeleteChecklistItemMutation,
  useReorderChecklistItemsMutation,
} = taskChecklistsApi;
