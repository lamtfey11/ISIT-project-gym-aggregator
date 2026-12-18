/** Компонент mob_session_service: сессия пользователя, вход по SMS / OAuth / демо, тема. */

import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AuthResponse, UserProfile } from "@contracts/api";
import {
  extractMobileApiError,
  getApiBaseUrl,
  isUnifiedWebOrigin,
  mobApiClient,
  resolveDefaultApiBaseUrl,
  setApiBaseUrl,
} from "../infrastructure/apiClient";
import { mobSecureStore } from "../infrastructure/secureStore";

const TOKEN_KEY = "session_access_token";
const USER_KEY = "session_user_profile";
const THEME_KEY = "ui_theme_mode";
const API_URL_KEY = "api_base_url";

export interface SessionState {
  token: string | null;
  user: UserProfile | null;
  themeMode: "light" | "dark";
  apiBaseUrl: string;
  initialized: boolean;
  loading: boolean;
  error: string | null;
}

const initialState: SessionState = {
  token: null,
  user: null,
  themeMode: "light",
  apiBaseUrl: getApiBaseUrl(),
  initialized: false,
  loading: false,
  error: null,
};

async function persistAuth(auth: AuthResponse): Promise<AuthResponse> {
  await mobSecureStore.setSecure(TOKEN_KEY, auth.access_token);
  await mobSecureStore.cacheSet(USER_KEY, auth.user);
  return auth;
}

export const bootstrapSession = createAsyncThunk("session/bootstrap", async () => {
  const [savedUrl, savedTheme, savedToken, savedUser] = await Promise.all([
    mobSecureStore.cacheGet<string>(API_URL_KEY),
    mobSecureStore.cacheGet<"light" | "dark">(THEME_KEY),
    mobSecureStore.getSecure(TOKEN_KEY),
    mobSecureStore.cacheGet<UserProfile>(USER_KEY),
  ]);

  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  const forcedUrl = isUnifiedWebOrigin() ? resolveDefaultApiBaseUrl() : envUrl;
  const effectiveUrl = setApiBaseUrl(forcedUrl || savedUrl);
  let validToken = savedToken;
  let validUser = savedUser;

  if (savedToken) {
    try {
      const resp = await mobApiClient.auth.me(savedToken);
      validUser = resp;
      await mobSecureStore.cacheSet(USER_KEY, resp);
    } catch {
      validToken = null;
      validUser = null;
    }
  }

  return {
    apiBaseUrl: effectiveUrl,
    themeMode: savedTheme === "dark" ? ("dark" as const) : ("light" as const),
    token: validToken,
    user: validUser,
  };
});

export const verifySmsLogin = createAsyncThunk(
  "session/verifySms",
  async (payload: { phone: string; code: string; fullName?: string }, { rejectWithValue }) => {
    try {
      const auth = await mobApiClient.auth.verifySms({
        phone: payload.phone,
        code: payload.code,
        full_name: payload.fullName ?? null,
      });
      return await persistAuth(auth);
    } catch (err) {
      return rejectWithValue(extractMobileApiError(err));
    }
  },
);

export const loginOAuth = createAsyncThunk(
  "session/oauth",
  async (provider: "vk" | "sber", { rejectWithValue }) => {
    try {
      const auth = await mobApiClient.auth.oauthLogin(provider, { role: "client" });
      return await persistAuth(auth);
    } catch (err) {
      return rejectWithValue(extractMobileApiError(err));
    }
  },
);

export const loginDemoClient = createAsyncThunk(
  "session/demoClient",
  async (_, { rejectWithValue }) => {
    try {
      const auth = await mobApiClient.auth.demoLogin({ role: "client" });
      return await persistAuth(auth);
    } catch (err) {
      return rejectWithValue(extractMobileApiError(err));
    }
  },
);

export const signOutSession = createAsyncThunk("session/signOut", async () => {
  await mobSecureStore.removeSecure(TOKEN_KEY);
  await mobSecureStore.removeSecure("pass_token");
  await mobSecureStore.cacheSet(USER_KEY, null);
});

export const toggleThemeMode = createAsyncThunk(
  "session/toggleTheme",
  async (_, { getState }) => {
    const state = getState() as { session: SessionState };
    const next: "light" | "dark" = state.session.themeMode === "light" ? "dark" : "light";
    await mobSecureStore.cacheSet(THEME_KEY, next);
    return next;
  },
);

export const updateApiUrl = createAsyncThunk("session/updateApiUrl", async (url: string) => {
  const clean = url.trim();
  await mobSecureStore.cacheSet(API_URL_KEY, clean || null);
  return setApiBaseUrl(clean || null);
});

const sessionSlice = createSlice({
  name: "session",
  initialState,
  reducers: {
    clearSessionState(state) {
      state.token = null;
      state.user = null;
    },
    clearSessionError(state) {
      state.error = null;
    },
    setHydratedUser(state, action: PayloadAction<UserProfile>) {
      return {
        ...state,
        user: action.payload,
      };
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(bootstrapSession.fulfilled, (state, action) => ({
        ...state,
        apiBaseUrl: action.payload.apiBaseUrl,
        themeMode: action.payload.themeMode,
        token: action.payload.token,
        user: action.payload.user,
        initialized: true,
      }))
      .addCase(verifySmsLogin.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(verifySmsLogin.fulfilled, (state, action) => ({
        ...state,
        loading: false,
        token: action.payload.access_token,
        user: action.payload.user,
      }))
      .addCase(verifySmsLogin.rejected, (state, action) => {
        state.loading = false;
        state.error = String(action.payload ?? "Ошибка входа");
      })
      .addCase(loginOAuth.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginOAuth.fulfilled, (state, action) => ({
        ...state,
        loading: false,
        token: action.payload.access_token,
        user: action.payload.user,
      }))
      .addCase(loginOAuth.rejected, (state, action) => {
        state.loading = false;
        state.error = String(action.payload ?? "Ошибка входа OAuth");
      })
      .addCase(loginDemoClient.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginDemoClient.fulfilled, (state, action) => ({
        ...state,
        loading: false,
        token: action.payload.access_token,
        user: action.payload.user,
      }))
      .addCase(loginDemoClient.rejected, (state, action) => {
        state.loading = false;
        state.error = String(action.payload ?? "Ошибка демо-входа");
      })
      .addCase(signOutSession.fulfilled, (state) => {
        state.token = null;
        state.user = null;
      })
      .addCase(toggleThemeMode.fulfilled, (state, action) => {
        state.themeMode = action.payload;
      })
      .addCase(updateApiUrl.fulfilled, (state, action) => {
        state.apiBaseUrl = action.payload;
      });
  },
});

export const { clearSessionState, clearSessionError, setHydratedUser } = sessionSlice.actions;
export default sessionSlice.reducer;
