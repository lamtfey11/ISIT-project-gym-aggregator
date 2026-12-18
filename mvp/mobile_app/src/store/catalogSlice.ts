/** Компонент mob_catalog_controller: геопоиск залов, фильтры и локальное кэширование выдачи. */

import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { ActivityTypeDto, GymListItemDto } from "@contracts/api";
import { extractMobileApiError, mobApiClient } from "../infrastructure/apiClient";
import { mobSecureStore } from "../infrastructure/secureStore";
import { LOCATION_PRESETS } from "../utils/format";

const CACHE_GYMS_KEY = "catalog_gyms_v2";

export interface CatalogState {
  requestId?: string;
  lat: number;
  lon: number;
  locationLabel: string;
  radiusKm: number;
  priceMaxKop: number | null;
  activity: string | null;
  ratingMin: number | null;
  search: string;
  gyms: GymListItemDto[];
  activityTypes: ActivityTypeDto[];
  loading: boolean;
  fromCache: boolean;
  error: string | null;
}

const initialState: CatalogState = {
  lat: LOCATION_PRESETS[0]!.lat,
  lon: LOCATION_PRESETS[0]!.lon,
  locationLabel: LOCATION_PRESETS[0]!.label,
  radiusKm: 3,
  priceMaxKop: null,
  activity: null,
  ratingMin: null,
  search: "",
  gyms: [],
  activityTypes: [],
  loading: false,
  fromCache: false,
  error: null,
};

export const loadActivityTypes = createAsyncThunk("catalog/activityTypes", async () => {
  return mobApiClient.listActivityTypes();
});

export const loadGyms = createAsyncThunk("catalog/loadGyms", async (_, { getState, requestId, rejectWithValue }) => {
  const { catalog } = getState() as { catalog: CatalogState };
  const query = [catalog.lat, catalog.lon, catalog.radiusKm, catalog.priceMaxKop, catalog.activity, catalog.ratingMin, catalog.search].join("|");
  try {
    const items = await mobApiClient.gyms.list({
      lat: catalog.lat,
      lon: catalog.lon,
      radius: catalog.radiusKm,
      price_max: catalog.priceMaxKop,
      activity: catalog.activity,
      rating_min: catalog.ratingMin,
      search: catalog.search,
    });
    if ((getState() as { catalog: CatalogState }).catalog.requestId !== requestId) return { items, fromCache: false };
    await mobSecureStore.cacheSet(CACHE_GYMS_KEY, { query, items }).catch(() => undefined);
    await mobSecureStore.cacheSet("last_coords_v2", {
      lat: catalog.lat,
      lon: catalog.lon,
      label: catalog.locationLabel,
    }).catch(() => undefined);
    return { items, fromCache: false };
  } catch (err) {
    const cached = await mobSecureStore.cacheGet<{ query: string; items: GymListItemDto[] }>(CACHE_GYMS_KEY);
    if (cached?.query === query) {
      return { items: cached.items, fromCache: true };
    }
    return rejectWithValue(extractMobileApiError(err));
  }
});

const catalogSlice = createSlice({
  name: "catalog",
  initialState,
  reducers: {
    setLocationPreset(state, action: PayloadAction<{ lat: number; lon: number; label: string }>) {
      state.lat = action.payload.lat;
      state.lon = action.payload.lon;
      state.locationLabel = action.payload.label;
    },
    setRadiusKm(state, action: PayloadAction<number>) {
      state.radiusKm = action.payload;
    },
    setPriceMaxKop(state, action: PayloadAction<number | null>) {
      state.priceMaxKop = action.payload;
    },
    setActivityFilter(state, action: PayloadAction<string | null>) {
      state.activity = action.payload;
    },
    setRatingMin(state, action: PayloadAction<number | null>) {
      state.ratingMin = action.payload;
    },
    setSearchText(state, action: PayloadAction<string>) {
      state.search = action.payload;
    },
    resetFilters(state) {
      state.radiusKm = 3;
      state.priceMaxKop = null;
      state.activity = null;
      state.ratingMin = null;
      state.search = "";
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadActivityTypes.fulfilled, (state, action) => {
        state.activityTypes = action.payload;
      })
      .addCase(loadGyms.pending, (state, action) => {
        state.requestId = action.meta.requestId;
        state.loading = true;
        state.error = null;
      })
      .addCase(loadGyms.fulfilled, (state, action) => state.requestId !== action.meta.requestId ? state : ({
        ...state,
        loading: false,
        gyms: action.payload.items,
        fromCache: action.payload.fromCache,
      }))
      .addCase(loadGyms.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.gyms = [];
        state.loading = false;
        state.error = String(action.payload ?? "Не удалось загрузить каталог залов");
      });
  },
});

export const {
  setLocationPreset,
  setRadiusKm,
  setPriceMaxKop,
  setActivityFilter,
  setRatingMin,
  setSearchText,
  resetFilters,
} = catalogSlice.actions;

export default catalogSlice.reducer;
