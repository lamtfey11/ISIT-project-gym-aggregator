/** Компонент adm_auth_service: вход, разграничение прав по ролям, управление сессией. */

import type { AuthResponse, UserRole } from "@contracts/api";
import { apiClient } from "../infrastructure/apiClient";
import { clearSession, setAuthLoading, setSelectedGymId, setSession, store, updateUser } from "../infrastructure/store";

export type Permission =
  | "memberships"
  | "visitors"
  | "desk"
  | "gym_profile"
  | "gyms_map"
  | "moderation"
  | "placement_terms"
  | "support"
  | "reports"
  | "payout_1c"
  | "help";

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  gym_admin: ["desk", "visitors", "memberships", "support", "gym_profile", "gyms_map", "reports", "help"],
  platform_operator: ["gyms_map", "moderation", "placement_terms", "support", "reports", "payout_1c", "help"],
  analyst: ["gyms_map", "reports", "payout_1c", "help"],
  client: ["help"],
};

export function can(role: UserRole | undefined, permission: Permission): boolean {
  if (!role) {
    return false;
  }
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function defaultRouteForRole(role: UserRole): string {
  switch (role) {
    case "gym_admin":
      return "/desk";
    case "platform_operator":
      return "/moderation";
    case "analyst":
      return "/reports";
    default:
      return "/help";
  }
}

function applyAuthResponse(auth: AuthResponse): AuthResponse {
  store.dispatch(setSession({ token: auth.access_token, user: auth.user }));
  const currentSelected = store.getState().ui.selectedGymId;
  if (auth.user.gym_ids.length > 0 && (!currentSelected || !auth.user.gym_ids.includes(currentSelected))) {
    store.dispatch(setSelectedGymId(auth.user.gym_ids[0] ?? null));
  }
  return auth;
}

export const authService = {
  async requestSms(phone: string) {
    return apiClient.auth.requestSms({ phone });
  },

  async verifySms(phone: string, code: string, fullName?: string): Promise<AuthResponse> {
    const auth = await apiClient.auth.verifySms({ phone, code, full_name: fullName ?? null });
    return applyAuthResponse(auth);
  },

  async loginWithOAuth(provider: "vk" | "sber", role: UserRole = "gym_admin"): Promise<AuthResponse> {
    const auth = await apiClient.auth.oauthLogin(provider, { role });
    return applyAuthResponse(auth);
  },

  async loginDemo(role: UserRole): Promise<AuthResponse> {
    const auth = await apiClient.auth.demoLogin({ role });
    return applyAuthResponse(auth);
  },

  async refreshProfile(): Promise<void> {
    const token = store.getState().auth.token;
    if (!token) {
      return;
    }
    store.dispatch(setAuthLoading(true));
    try {
      const user = await apiClient.auth.me();
      store.dispatch(updateUser(user));
      const selected = store.getState().ui.selectedGymId;
      if (user.gym_ids.length > 0 && (!selected || !user.gym_ids.includes(selected))) {
        store.dispatch(setSelectedGymId(user.gym_ids[0] ?? null));
      }
    } catch {
      store.dispatch(clearSession());
    } finally {
      store.dispatch(setAuthLoading(false));
    }
  },

  signOut(): void {
    store.dispatch(clearSession());
  },
};
