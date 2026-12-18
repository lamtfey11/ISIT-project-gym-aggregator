/** Слайс уведомлений и всплывающего push-баннера (mob_push_handler). */

import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { NotificationDto } from "@contracts/api";
import { mobApiClient } from "../infrastructure/apiClient";
import { detectNewPushBanner, fetchUserNotifications } from "../infrastructure/pushHandler";

export interface NotificationsState {
  items: NotificationDto[];
  knownIds: string[];
  activeBanner: NotificationDto | null;
  loading: boolean;
}

const initialState: NotificationsState = {
  items: [],
  knownIds: [],
  activeBanner: null,
  loading: false,
};

export const refreshNotifications = createAsyncThunk(
  "notifications/refresh",
  async (showBannerForNew: boolean = true, { getState }) => {
    const items = await fetchUserNotifications();
    const { notifications } = getState() as { notifications: NotificationsState };
    const known = new Set(notifications.knownIds);
    const banner = showBannerForNew ? detectNewPushBanner(items, known) : null;
    return { items, banner };
  },
);

export const markAllNotificationsRead = createAsyncThunk("notifications/readAll", async () => {
  await mobApiClient.notifications.readAll();
});

const notificationsSlice = createSlice({
  name: "notifications",
  initialState,
  reducers: {
    showPushBanner(state, action: PayloadAction<NotificationDto>) {
      state.activeBanner = action.payload;
    },
    dismissPushBanner(state) {
      state.activeBanner = null;
    },
    clearNotifications(state) {
      state.items = [];
      state.knownIds = [];
      state.activeBanner = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(refreshNotifications.pending, (state) => {
        state.loading = true;
      })
      .addCase(refreshNotifications.fulfilled, (state, action) => {
        state.loading = false;
        state.items = action.payload.items;
        state.knownIds = action.payload.items.map((n) => n.notification_id);
        if (action.payload.banner) {
          state.activeBanner = action.payload.banner;
        }
      })
      .addCase(refreshNotifications.rejected, (state) => {
        state.loading = false;
      })
      .addCase(markAllNotificationsRead.fulfilled, (state) => {
        state.items = state.items.map((item) => ({ ...item, is_read: true }));
      });
  },
});

export const { showPushBanner, dismissPushBanner, clearNotifications } = notificationsSlice.actions;
export default notificationsSlice.reducer;
