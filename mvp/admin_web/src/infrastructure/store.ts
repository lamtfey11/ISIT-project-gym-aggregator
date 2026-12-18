/** Компонент adm_state_store: Redux Toolkit, sessionStorage для сессии и очереди выходов без связи. */

import { configureStore, createSlice, type PayloadAction, type UnknownAction } from "@reduxjs/toolkit";
import { useDispatch, useSelector, type TypedUseSelectorHook } from "react-redux";
import type { UserProfile } from "@contracts/api";
import type { AdminAccessMarkRequest } from "@contracts/contracts";
import {
  accessReducer,
  initialAccessState,
  type AccessAction,
  type PendingMarksStore,
} from "../modules/adm_access_controller";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function getSafeStorage(kind: "session" | "local"): StorageLike {
  if (typeof window === "undefined") {
    return new MemoryStorage();
  }
  try {
    return kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return new MemoryStorage();
  }
}

const sessionStore = getSafeStorage("session");
const localStore = getSafeStorage("local");

export const PENDING_MARKS_STORAGE_KEY = "fitagg_pending_exit_marks";
const TOKEN_KEY = "fitagg_admin_token";
const USER_KEY = "fitagg_admin_user";
const THEME_KEY = "fitagg_admin_theme";

/** Реализация порта PendingMarksStore поверх sessionStorage (R-08). */
export class SessionPendingMarksStore implements PendingMarksStore {
  constructor(
    private readonly storageKey: string = PENDING_MARKS_STORAGE_KEY,
    private readonly storage: StorageLike = getSafeStorage("session"),
  ) {}

  add(request: AdminAccessMarkRequest): void {
    const items = [...this.list()];
    if (!items.some((item) => item.idempotency_key === request.idempotency_key)) {
      items.push(request);
      this.save(items);
    }
  }

  list(): readonly AdminAccessMarkRequest[] {
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) {
      return [];
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AdminAccessMarkRequest[]) : [];
    } catch {
      return [];
    }
  }

  remove(idempotencyKey: string): void {
    const filtered = this.list().filter((item) => item.idempotency_key !== idempotencyKey);
    this.save(filtered);
  }

  clear(): void {
    this.save([]);
  }

  private save(items: readonly AdminAccessMarkRequest[]): void {
    this.storage.setItem(this.storageKey, JSON.stringify(items));
  }
}

export const sessionPendingStore = new SessionPendingMarksStore();

export interface AuthState {
  token: string | null;
  user: UserProfile | null;
  loading: boolean;
}

function loadInitialUser(): UserProfile | null {
  const raw = sessionStore.getItem(USER_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as UserProfile;
  } catch {
    return null;
  }
}

const initialUser = loadInitialUser();

const initialAuthState: AuthState = {
  token: sessionStore.getItem(TOKEN_KEY),
  user: initialUser,
  loading: false,
};

const authSlice = createSlice({
  name: "auth",
  initialState: initialAuthState,
  reducers: {
    setSession(state, action: PayloadAction<{ token: string; user: UserProfile }>) {
      sessionStore.setItem(TOKEN_KEY, action.payload.token);
      sessionStore.setItem(USER_KEY, JSON.stringify(action.payload.user));
      return {
        ...state,
        token: action.payload.token,
        user: action.payload.user,
        loading: false,
      };
    },
    updateUser(state, action: PayloadAction<UserProfile>) {
      sessionStore.setItem(USER_KEY, JSON.stringify(action.payload));
      return {
        ...state,
        user: action.payload,
      };
    },
    clearSession() {
      sessionStore.removeItem?.(TOKEN_KEY);
      sessionStore.removeItem?.(USER_KEY);
      return {
        token: null,
        user: null,
        loading: false,
      };
    },
    setAuthLoading(state, action: PayloadAction<boolean>) {
      state.loading = action.payload;
    },
  },
});

export interface UiState {
  themeMode: "light" | "dark";
  selectedGymId: string | null;
  simulateOffline: boolean;
  simulateRateLimit: boolean;
}

const savedTheme = localStore.getItem(THEME_KEY);

const initialUiState: UiState = {
  themeMode: savedTheme === "dark" ? "dark" : "light",
  selectedGymId: initialUser?.gym_ids[0] ?? null,
  simulateOffline: false,
  simulateRateLimit: false,
};

const uiSlice = createSlice({
  name: "ui",
  initialState: initialUiState,
  reducers: {
    toggleTheme(state) {
      state.themeMode = state.themeMode === "light" ? "dark" : "light";
      localStore.setItem(THEME_KEY, state.themeMode);
    },
    setTheme(state, action: PayloadAction<"light" | "dark">) {
      state.themeMode = action.payload;
      localStore.setItem(THEME_KEY, action.payload);
    },
    setSelectedGymId(state, action: PayloadAction<string | null>) {
      state.selectedGymId = action.payload;
    },
    setSimulateOffline(state, action: PayloadAction<boolean>) {
      state.simulateOffline = action.payload;
    },
    setSimulateRateLimit(state, action: PayloadAction<boolean>) {
      state.simulateRateLimit = action.payload;
    },
  },
});

export const { setSession, updateUser, clearSession, setAuthLoading } = authSlice.actions;
export const { toggleTheme, setTheme, setSelectedGymId, setSimulateOffline, setSimulateRateLimit } = uiSlice.actions;

function accessRootReducer(state = { ...initialAccessState, pendingCount: sessionPendingStore.list().length }, action: UnknownAction) {
  return accessReducer(state, action as AccessAction) ?? state;
}

export const store = configureStore({
  reducer: {
    auth: authSlice.reducer,
    access: accessRootReducer,
    ui: uiSlice.reducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export const useAppDispatch: () => AppDispatch = useDispatch;
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;
