import { createApi, fakeBaseQuery } from '@reduxjs/toolkit/query/react';
import type { AxiosRequestConfig } from 'axios';

import apiClient from '@/api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import {
  IWorkdayAttendance,
  IWorkdayEmployeeAttendance,
  IWorkdayState,
} from '@/types/workday/workday.types';

const rootUrl = `${API_BASE_URL}/workday`;

interface IWorkdayApiError {
  status?: number;
  message: string;
}

interface IRangeArgs {
  /** Part of the cache key only: the server takes the workspace from the session. */
  teamId: string;
  from: string;
  to: string;
}

/** Errors are shown by the workday UI itself, so the generic toasts are switched off. */
const request = async <T>(
  config: AxiosRequestConfig
): Promise<{ data: T } | { error: IWorkdayApiError }> => {
  try {
    const response = await apiClient.request<IServerResponse<T>>({
      ...config,
      headers: { 'X-Silent-Request': '1' },
    });
    if (!response.data.done) return { error: { message: response.data.message ?? '' } };
    return { data: response.data.body };
  } catch (error) {
    const { message, response } = error as { message: string; response?: { status: number } };
    return { error: { status: response?.status, message } };
  }
};

const requestState = async (
  config: AxiosRequestConfig
): Promise<{ data: IWorkdayState } | { error: IWorkdayApiError }> => {
  const result = await request<IWorkdayState>(config);
  if ('error' in result) return result;
  return { data: { ...result.data, received_at: performance.now() } };
};

export const workdayApi = createApi({
  reducerPath: 'workdayApi',
  baseQuery: fakeBaseQuery<IWorkdayApiError>(),
  tagTypes: ['Attendance'],
  endpoints: builder => ({
    getCurrentWorkday: builder.query<IWorkdayState, string>({
      queryFn: () => requestState({ method: 'get', url: `${rootUrl}/current` }),
    }),
    startWorkday: builder.mutation<IWorkdayState, string>({
      queryFn: () => requestState({ method: 'post', url: `${rootUrl}/start` }),
      async onQueryStarted(teamId, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(workdayApi.util.upsertQueryData('getCurrentWorkday', teamId, data));
        } catch {
          // The caller reports the failure.
        }
      },
      invalidatesTags: ['Attendance'],
    }),
    stopWorkday: builder.mutation<IWorkdayState, { teamId: string; sessionId: string }>({
      queryFn: ({ sessionId }) =>
        requestState({ method: 'post', url: `${rootUrl}/stop`, data: { session_id: sessionId } }),
      async onQueryStarted({ teamId }, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(workdayApi.util.upsertQueryData('getCurrentWorkday', teamId, data));
        } catch {
          // The caller reports the failure.
        }
      },
      invalidatesTags: ['Attendance'],
    }),
    getAttendance: builder.query<IWorkdayAttendance, IRangeArgs & { weekStartDay: number }>({
      queryFn: ({ from, to, weekStartDay }) =>
        request<IWorkdayAttendance>({
          method: 'get',
          url: `${rootUrl}/attendance`,
          params: { from, to, week_start_day: weekStartDay },
        }),
      providesTags: ['Attendance'],
    }),
    getEmployeeAttendance: builder.query<
      IWorkdayEmployeeAttendance,
      IRangeArgs & { userId: string }
    >({
      queryFn: ({ userId, from, to }) =>
        request<IWorkdayEmployeeAttendance>({
          method: 'get',
          url: `${rootUrl}/attendance/${userId}`,
          params: { from, to },
        }),
      providesTags: ['Attendance'],
    }),
  }),
});

export const {
  useGetCurrentWorkdayQuery,
  useStartWorkdayMutation,
  useStopWorkdayMutation,
  useGetAttendanceQuery,
  useGetEmployeeAttendanceQuery,
} = workdayApi;
