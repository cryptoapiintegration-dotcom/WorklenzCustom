import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { publicConfigApiService } from '@/api/public-config/public-config.api.service';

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
 * Fetches the public instance config once. A failed request is not an error for the app:
 * the flag stays `false` and `loaded` becomes `true`, so the full UI is shown.
 */
export const fetchPublicConfig = createAsyncThunk(
  'publicConfig/fetch',
  async () => publicConfigApiService.getPublicConfig(),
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
