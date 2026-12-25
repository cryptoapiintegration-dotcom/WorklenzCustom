import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { getPublicConfigSnapshot, prefetchPublicConfig } from '@/hooks/usePublicConfig';

export interface PublicConfigState {
  /** Mirrors the instance-level WORKLENZ_SIMPLIFIED_UI flag. Defaults to `false`. */
  simplifiedUi: boolean;
  /** True once the bootstrap request has settled (success or failure). */
  loaded: boolean;
  loading: boolean;
}

export const initialPublicConfigState: PublicConfigState = {
  simplifiedUi: false,
  loaded: false,
  loading: false,
};

/**
 * Reads the public instance config through the shared single-flight loader in `usePublicConfig`
 * (one `GET /api/v1/public/config` per page load, shared with the signup/team-creation flags).
 * A failed request is not an error for the app: the loader falls back to defaults, so the flag
 * stays `false` and `loaded` becomes `true`, and the full UI is shown.
 */
export const fetchPublicConfig = createAsyncThunk(
  'publicConfig/fetch',
  async () => {
    await prefetchPublicConfig();
    return getPublicConfigSnapshot().config;
  },
  {
    condition: (_, { getState }) => {
      const state = (getState() as { publicConfigReducer?: PublicConfigState }).publicConfigReducer;
      return !state?.loaded && !state?.loading;
    },
  }
);

const publicConfigSlice = createSlice({
  name: 'publicConfig',
  initialState: initialPublicConfigState,
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(fetchPublicConfig.pending, state => {
        state.loading = true;
      })
      .addCase(fetchPublicConfig.fulfilled, (state, action) => {
        state.simplifiedUi = action.payload.simplified_ui === true;
        state.loaded = true;
        state.loading = false;
      })
      .addCase(fetchPublicConfig.rejected, state => {
        state.simplifiedUi = false;
        state.loaded = true;
        state.loading = false;
      });
  },
});

export default publicConfigSlice.reducer;
