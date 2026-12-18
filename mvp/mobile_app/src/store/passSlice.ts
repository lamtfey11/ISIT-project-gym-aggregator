/** Компонент mob_pass_service: абонементы клиента, выпуск и продление 60-секундного QR-пропуска. */

import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AccessPassDto, SubscriptionDto } from "@contracts/api";
import { extractMobileApiError, mobApiClient } from "../infrastructure/apiClient";
import { mobSecureStore } from "../infrastructure/secureStore";

const PASS_CACHE_KEY = "pass_token";

export interface PassState {
  subscriptions: SubscriptionDto[];
  selectedSubscriptionId: string | null;
  activePass: AccessPassDto | null;
  loadingSubscriptions: boolean;
  loadingPass: boolean;
  error: string | null;
}

const initialState: PassState = {
  subscriptions: [],
  selectedSubscriptionId: null,
  activePass: null,
  loadingSubscriptions: false,
  loadingPass: false,
  error: null,
};

export const loadMySubscriptions = createAsyncThunk(
  "pass/loadSubscriptions",
  async (_, { rejectWithValue }) => {
    try {
      return await mobApiClient.subscriptions.my();
    } catch (err) {
      return rejectWithValue(extractMobileApiError(err));
    }
  },
);

export const issueQrPass = createAsyncThunk(
  "pass/issueQrPass",
  async (subscriptionId: string, { rejectWithValue }) => {
    try {
      const pass = await mobApiClient.access.issuePass(subscriptionId);
      await mobSecureStore.setSecure(PASS_CACHE_KEY, JSON.stringify(pass));
      return pass;
    } catch (err) {
      return rejectWithValue(extractMobileApiError(err));
    }
  },
);

const passSlice = createSlice({
  name: "pass",
  initialState,
  reducers: {
    selectSubscription(state, action: PayloadAction<string | null>) {
      state.selectedSubscriptionId = action.payload;
      state.activePass = null;
      state.error = null;
    },
    clearPassState(state) {
      state.subscriptions = [];
      state.selectedSubscriptionId = null;
      state.activePass = null;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadMySubscriptions.pending, (state) => {
        state.loadingSubscriptions = true;
      })
      .addCase(loadMySubscriptions.fulfilled, (state, action) => {
        state.loadingSubscriptions = false;
        state.subscriptions = action.payload;
        const activeSubs = action.payload.filter((s) => s.status === "active");
        const stillValid = activeSubs.some((s) => s.subscription_id === state.selectedSubscriptionId);
        if (!stillValid) {
          state.selectedSubscriptionId = activeSubs[0]?.subscription_id ?? null;
        }
      })
      .addCase(loadMySubscriptions.rejected, (state, action) => {
        state.loadingSubscriptions = false;
        state.error = String(action.payload ?? "Не удалось загрузить абонементы");
      })
      .addCase(issueQrPass.pending, (state) => {
        state.loadingPass = true;
        state.error = null;
      })
      .addCase(issueQrPass.fulfilled, (state, action) => {
        state.loadingPass = false;
        state.activePass = action.payload;
        state.selectedSubscriptionId = action.payload.subscription_id;
      })
      .addCase(issueQrPass.rejected, (state, action) => {
        state.loadingPass = false;
        state.error = String(action.payload ?? "Не удалось выпустить QR-пропуск");
      });
  },
});

export const { selectSubscription, clearPassState } = passSlice.actions;
export default passSlice.reducer;
