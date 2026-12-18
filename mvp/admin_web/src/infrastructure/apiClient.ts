/** Компонент adm_api_client: единственный клиент Axios для обмена с API-шлюзом / бэкендом. */

import axios, { AxiosError, type AxiosInstance } from "axios";
import type {
  AccessEventDto,
  ActivityTypeDto,
  AuditLogDto,
  AuthResponse,
  DemoLoginPayload,
  DqValidationResponseDto,
  GymClientSearchItemDto,
  GymCreateRequest,
  GymDetailDto,
  GymListItemDto,
  GymUpdateRequest,
  ModerationVerdictRequest,
  OAuthLoginPayload,
  OccupancySnapshotDto,
  PayoutRegistryItemDto,
  PlacementTermsDto,
  PlacementTermsUpdateRequest,
  ReportOverviewDto,
  ReviewDto,
  SmsRequestPayload,
  SmsRequestResponse,
  SmsVerifyPayload,
  GymVisitorDto,
  ManagedSubscriptionDto,
  SubscriptionChange,
  SupportTicketDto,
  SupportTicketUpdateRequest,
  TariffCreateRequest,
  TariffDto,
  TariffUpdateRequest,
  TurnstileSimulateRequest,
  TurnstileSimulateResponse,
  UserProfile,
} from "@contracts/api";
import type { AccessMarkResult, AdminAccessMarkRequest, RateLimitedError } from "@contracts/contracts";
import { NetworkError, RateLimitedApiError, type AccessApi } from "../modules/adm_access_controller";
import { clearSession, store } from "./store";

const envApiUrl = import.meta.env.VITE_API_URL?.trim();
export const API_BASE_URL =
  envApiUrl && envApiUrl !== ""
    ? envApiUrl
    : typeof window !== "undefined" && window.location.port !== "5173"
      ? ""
      : "http://127.0.0.1:8000";

export const http: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    "ngrok-skip-browser-warning": "1",
  },
});

http.interceptors.request.use((config) => {
  const token = store.getState().auth.token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const reqUrl = error.config?.url ?? "";
    if (error.response?.status === 401 && !reqUrl.includes("/auth/")) {
      store.dispatch(clearSession());
    }
    return Promise.reject(error);
  },
);

export function extractApiErrorMessage(err: unknown): string {
  if (err instanceof AxiosError) {
    const data = err.response?.data as { detail?: unknown; message?: string } | undefined;
    if (typeof data?.detail === "string") {
      return data.detail;
    }
    if (Array.isArray(data?.detail)) {
      const msgs = data.detail
        .map((item) => (typeof item === "object" && item !== null && "msg" in item ? String(item.msg) : ""))
        .filter(Boolean);
      if (msgs.length > 0) {
        return msgs.join("; ");
      }
    }
    if (!err.response) {
      return "Нет связи с сервером API. Проверьте, запущен ли FastAPI на порту 8000.";
    }
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return "Неизвестная ошибка";
}

/** Адаптер порта AccessApi для L4-компонента AccessController. */
export class HttpAccessApi implements AccessApi {
  async mark(request: AdminAccessMarkRequest): Promise<AccessMarkResult> {
    const ui = store.getState().ui;
    if (ui.simulateOffline) {
      throw new NetworkError("Симуляция обрыва связи в зале");
    }

    const headers: Record<string, string> = {};
    if (ui.simulateRateLimit) {
      headers["X-Simulate-Rate-Limit"] = "1";
    }

    try {
      const resp = await http.post<AccessMarkResult>("/api/v1/access/marks", request, { headers });
      return resp.data;
    } catch (error) {
      if (error instanceof AxiosError) {
        if (!error.response) {
          throw new NetworkError("Сервер недоступен");
        }
        if (error.response.status === 429) {
          const body = error.response.data as Partial<RateLimitedError> | undefined;
          const headerVal = Number(error.response.headers["retry-after"] ?? 5);
          const retryAfter = typeof body?.retry_after === "number" && body.retry_after > 0 ? body.retry_after : headerVal || 5;
          throw new RateLimitedApiError(retryAfter);
        }
      }
      throw error;
    }
  }
}

export const httpAccessApi = new HttpAccessApi();

export const apiClient = {
  async listActivityTypes(): Promise<ActivityTypeDto[]> {
    const resp = await http.get<ActivityTypeDto[]>("/api/v1/activity-types");
    return resp.data;
  },

  auth: {
    async requestSms(payload: SmsRequestPayload): Promise<SmsRequestResponse> {
      const resp = await http.post<SmsRequestResponse>("/api/v1/auth/sms/request", payload);
      return resp.data;
    },
    async verifySms(payload: SmsVerifyPayload): Promise<AuthResponse> {
      const resp = await http.post<AuthResponse>("/api/v1/auth/sms/verify", payload);
      return resp.data;
    },
    async oauthLogin(provider: "vk" | "sber", payload: OAuthLoginPayload): Promise<AuthResponse> {
      const resp = await http.post<AuthResponse>(`/api/v1/auth/oauth/${provider}`, payload);
      return resp.data;
    },
    async demoLogin(payload: DemoLoginPayload): Promise<AuthResponse> {
      const resp = await http.post<AuthResponse>("/api/v1/auth/demo-login", payload);
      return resp.data;
    },
    async me(): Promise<UserProfile> {
      const resp = await http.get<UserProfile>("/api/v1/auth/me");
      return resp.data;
    },
  },

  gyms: {
    async list(params?: { include_all?: boolean; mine?: boolean; search?: string }): Promise<GymListItemDto[]> {
      const resp = await http.get<GymListItemDto[]>("/api/v1/gyms", { params });
      return resp.data;
    },
    async getDetail(gymId: string): Promise<GymDetailDto> {
      const resp = await http.get<GymDetailDto>(`/api/v1/gyms/${gymId}`);
      return resp.data;
    },
    async getOccupancy(gymId: string): Promise<OccupancySnapshotDto> {
      const resp = await http.get<OccupancySnapshotDto>(`/api/v1/gyms/${gymId}/occupancy`);
      return resp.data;
    },
    async create(payload: GymCreateRequest): Promise<GymDetailDto> {
      const resp = await http.post<GymDetailDto>("/api/v1/gyms", payload);
      return resp.data;
    },
    async update(gymId: string, payload: GymUpdateRequest): Promise<GymDetailDto> {
      const resp = await http.put<GymDetailDto>(`/api/v1/gyms/${gymId}`, payload);
      return resp.data;
    },
    async submitModeration(gymId: string): Promise<GymDetailDto> {
      const resp = await http.post<GymDetailDto>(`/api/v1/gyms/${gymId}/submit`);
      return resp.data;
    },
    async getAuditLog(gymId: string): Promise<AuditLogDto[]> {
      const resp = await http.get<AuditLogDto[]>(`/api/v1/gyms/${gymId}/audit-log`);
      return resp.data;
    },
    async searchClients(gymId: string, phoneOrQuery?: string): Promise<GymClientSearchItemDto[]> {
      const resp = await http.get<GymClientSearchItemDto[]>(`/api/v1/gyms/${gymId}/clients`, {
        params: phoneOrQuery ? { query: phoneOrQuery } : undefined,
      });
      return resp.data;
    },
    async listAccessEvents(gymId: string, limit = 30): Promise<AccessEventDto[]> {
      const resp = await http.get<AccessEventDto[]>(`/api/v1/gyms/${gymId}/access-events`, {
        params: { limit },
      });
      return resp.data;
    },
  },

  tariffs: {
    async create(gymId: string, payload: TariffCreateRequest): Promise<TariffDto> {
      const resp = await http.post<TariffDto>(`/api/v1/gyms/${gymId}/tariffs`, payload);
      return resp.data;
    },
    async update(tariffId: string, payload: TariffUpdateRequest): Promise<TariffDto> {
      const resp = await http.patch<TariffDto>(`/api/v1/tariffs/${tariffId}`, payload);
      return resp.data;
    },
  },

  moderation: {
    async listGyms(status = "all"): Promise<GymDetailDto[]> {
      const resp = await http.get<GymDetailDto[]>("/api/v1/moderation/gyms", { params: { status } });
      return resp.data;
    },
    async verdictGym(gymId: string, payload: ModerationVerdictRequest): Promise<GymDetailDto> {
      const resp = await http.post<GymDetailDto>(`/api/v1/moderation/gyms/${gymId}/verdict`, payload);
      return resp.data;
    },
    async listReviews(status = "all"): Promise<ReviewDto[]> {
      const resp = await http.get<ReviewDto[]>("/api/v1/moderation/reviews", { params: { status } });
      return resp.data;
    },
    async verdictReview(reviewId: string, payload: ModerationVerdictRequest): Promise<ReviewDto> {
      const resp = await http.post<ReviewDto>(`/api/v1/moderation/reviews/${reviewId}/verdict`, payload);
      return resp.data;
    },
  },

  placementTerms: {
    async list(): Promise<PlacementTermsDto[]> {
      const resp = await http.get<PlacementTermsDto[]>("/api/v1/placement-terms");
      return resp.data;
    },
    async update(gymId: string, payload: PlacementTermsUpdateRequest): Promise<PlacementTermsDto> {
      const resp = await http.put<PlacementTermsDto>(`/api/v1/gyms/${gymId}/placement-terms`, payload);
      return resp.data;
    },
  },

  members: {
    async subscriptions(gymId: string) {
      return (await http.get<ManagedSubscriptionDto[]>(`/api/v1/gyms/${gymId}/subscriptions`)).data;
    },
    async change(gymId: string, subscriptionId: string, payload: SubscriptionChange) {
      return (await http.patch<{message: string}>(`/api/v1/gyms/${gymId}/subscriptions/${subscriptionId}`, payload)).data;
    },
    async visitors(gymId: string) {
      return (await http.get<GymVisitorDto[]>(`/api/v1/gyms/${gymId}/visitors`)).data;
    },
  },

  support: {
    async list(): Promise<SupportTicketDto[]> {
      const resp = await http.get<SupportTicketDto[]>("/api/v1/support/tickets");
      return resp.data;
    },
    async update(ticketId: string, payload: SupportTicketUpdateRequest): Promise<SupportTicketDto> {
      const resp = await http.patch<SupportTicketDto>(`/api/v1/support/tickets/${ticketId}`, payload);
      return resp.data;
    },
  },

  reports: {
    async overview(params?: { gym_id?: string; date_from?: string; date_to?: string }): Promise<ReportOverviewDto> {
      const resp = await http.get<ReportOverviewDto>("/api/v1/reports/overview", { params });
      return resp.data;
    },
    async payoutRegistry(month?: string): Promise<PayoutRegistryItemDto[]> {
      const resp = await http.get<PayoutRegistryItemDto[]>("/api/v1/reports/payout-registry", {
        params: month ? { month } : undefined,
      });
      return resp.data;
    },
    async exportSales(format: "csv" | "xlsx", gymId?: string): Promise<Blob> {
      const resp = await http.get<Blob>("/api/v1/reports/sales/export", {
        params: { format, ...(gymId ? { gym_id: gymId } : {}) },
        responseType: "blob",
      });
      return resp.data;
    },
    async exportPayoutXml(month?: string): Promise<Blob> {
      const resp = await http.get<Blob>("/api/v1/reports/payout-registry/xml", {
        params: month ? { month } : undefined,
        responseType: "blob",
      });
      return resp.data;
    },
  },

  iot: {
    async simulateTurnstile(payload: TurnstileSimulateRequest): Promise<TurnstileSimulateResponse> {
      const resp = await http.post<TurnstileSimulateResponse>("/api/v1/iot/turnstile/simulate", payload);
      return resp.data;
    },
  },

  operator: {
    async validateDq(simulateAnomaly = false): Promise<DqValidationResponseDto> {
      const resp = await http.post<DqValidationResponseDto>("/api/v1/operator/dq/validate", {
        simulate_corrupted_batch: simulateAnomaly,
      });
      return resp.data;
    },
  },
};
