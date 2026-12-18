/** Компонент mob_api_client: единственная точка сетевого обмена с API-шлюзом / бэкендом. */

import axios, { AxiosError, type AxiosInstance } from "axios";
import Constants from "expo-constants";
import { Platform } from "react-native";
import type {
  AccessPassDto,
  ActivityTypeDto,
  AuthResponse,
  DemoLoginPayload,
  GymDetailDto,
  GymListItemDto,
  NotificationDto,
  OAuthLoginPayload,
  OccupancySnapshotDto,
  OrderCreateRequest,
  OrderDto,
  PaymentConfirmRequest,
  PaymentConfirmResponse,
  PaymentDto,
  QuoteRequest,
  QuoteResponse,
  ReviewCreateRequest,
  ReviewDto,
  SmsRequestPayload,
  SmsRequestResponse,
  SmsVerifyPayload,
  SubscriptionDto,
  SupportTicketCreateRequest,
  SupportTicketDto,
  TariffDto,
  UserProfile,
} from "@contracts/api";

export function isUnifiedWebOrigin(): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined") {
    return false;
  }
  const port = window.location?.port ?? "";
  return Boolean(window.location?.origin) && port !== "8081" && port !== "19006";
}

export function resolveDefaultApiBaseUrl(): string {
  if (isUnifiedWebOrigin()) {
    return window.location.origin.replace(/\/+$/, "");
  }
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl && envUrl.trim() !== "") {
    return envUrl.trim().replace(/\/+$/, "");
  }
  if (Platform.OS === "web") {
    const webHost = typeof window !== "undefined" ? window.location?.hostname : "";
    if (webHost) {
      return `http://${webHost}:8000`;
    }
    return "http://127.0.0.1:8000";
  }
  const rawHostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as unknown as { expoGoConfig?: { debuggerHost?: string } }).expoGoConfig?.debuggerHost;
  if (rawHostUri) {
    const cleaned = rawHostUri.replace(/^[a-z]+:\/\//i, "");
    const host = cleaned.split(":")[0];
    if (host) {
      return `http://${host}:8000`;
    }
  }
  return "http://127.0.0.1:8000";
}

let dynamicBaseUrl = resolveDefaultApiBaseUrl();
let tokenProvider: () => string | null = () => null;
let onUnauthorized: () => void = () => {};

export function configureApiClient(opts: {
  getToken: () => string | null;
  onUnauthorized: () => void;
  baseUrl?: string | null;
}): void {
  tokenProvider = opts.getToken;
  onUnauthorized = opts.onUnauthorized;
  if (opts.baseUrl && opts.baseUrl.trim() !== "") {
    dynamicBaseUrl = opts.baseUrl.trim().replace(/\/+$/, "");
  }
}

export function setApiBaseUrl(url: string | null): string {
  dynamicBaseUrl = url && url.trim() !== "" ? url.trim().replace(/\/+$/, "") : resolveDefaultApiBaseUrl();
  http.defaults.baseURL = dynamicBaseUrl;
  return dynamicBaseUrl;
}

export function getApiBaseUrl(): string {
  return dynamicBaseUrl;
}

export const http: AxiosInstance = axios.create({
  baseURL: dynamicBaseUrl,
  timeout: 15000,
  headers: {
    "ngrok-skip-browser-warning": "1",
  },
});

http.interceptors.request.use((config) => {
  config.baseURL = dynamicBaseUrl;
  const token = tokenProvider();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

http.interceptors.response.use(
  (resp) => resp,
  (err: AxiosError) => {
    const url = err.config?.url ?? "";
    if (err.response?.status === 401 && !url.includes("/auth/")) {
      onUnauthorized();
    }
    return Promise.reject(err);
  },
);

export function extractMobileApiError(err: unknown): string {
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
      return `Нет связи с сервером (${dynamicBaseUrl}). Проверьте запуск FastAPI.`;
    }
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return "Произошла неизвестная ошибка";
}

export const mobApiClient = {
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
    async me(overrideToken?: string): Promise<UserProfile> {
      const resp = await http.get<UserProfile>("/api/v1/auth/me", {
        headers: overrideToken ? { Authorization: `Bearer ${overrideToken}` } : undefined,
      });
      return resp.data;
    },
  },

  gyms: {
    async list(params: {
      lat?: number;
      lon?: number;
      radius?: number;
      price_max?: number | null;
      activity?: string | null;
      rating_min?: number | null;
      search?: string | null;
    }): Promise<GymListItemDto[]> {
      const cleanParams: Record<string, string | number> = {};
      if (params.lat !== undefined) cleanParams.lat = params.lat;
      if (params.lon !== undefined) cleanParams.lon = params.lon;
      if (params.radius !== undefined) cleanParams.radius = params.radius;
      if (params.price_max !== undefined && params.price_max !== null) cleanParams.price_max = params.price_max;
      if (params.activity) cleanParams.activity = params.activity;
      if (params.rating_min !== undefined && params.rating_min !== null) cleanParams.rating_min = params.rating_min;
      if (params.search && params.search.trim()) cleanParams.search = params.search.trim();
      const resp = await http.get<GymListItemDto[]>("/api/v1/gyms", { params: cleanParams });
      return resp.data;
    },
    async getDetail(gymId: string): Promise<GymDetailDto> {
      const resp = await http.get<GymDetailDto>(`/api/v1/gyms/${gymId}`);
      return resp.data;
    },
    async getTariffs(gymId: string): Promise<TariffDto[]> {
      const resp = await http.get<TariffDto[]>(`/api/v1/gyms/${gymId}/tariffs`);
      return resp.data;
    },
    async getOccupancy(gymId: string): Promise<OccupancySnapshotDto> {
      const resp = await http.get<OccupancySnapshotDto>(`/api/v1/gyms/${gymId}/occupancy`);
      return resp.data;
    },
    async createReview(gymId: string, payload: ReviewCreateRequest): Promise<ReviewDto> {
      const resp = await http.post<ReviewDto>(`/api/v1/gyms/${gymId}/reviews`, payload);
      return resp.data;
    },
  },

  orders: {
    async quote(payload: QuoteRequest): Promise<QuoteResponse> {
      const resp = await http.post<QuoteResponse>("/api/v1/orders/quote", payload);
      return resp.data;
    },
    async create(payload: OrderCreateRequest, idempotencyKey: string): Promise<OrderDto> {
      const resp = await http.post<OrderDto>("/api/v1/orders", payload, {
        headers: { "Idempotency-Key": idempotencyKey },
      });
      return resp.data;
    },
    async my(): Promise<OrderDto[]> {
      const resp = await http.get<OrderDto[]>("/api/v1/orders/my");
      return resp.data;
    },
  },

  payments: {
    async create(orderId: string): Promise<PaymentDto> {
      const resp = await http.post<PaymentDto>(`/api/v1/orders/${orderId}/payments`, { method: "card_sdk" });
      return resp.data;
    },
    async confirm(paymentId: string, payload: PaymentConfirmRequest): Promise<PaymentConfirmResponse> {
      const resp = await http.post<PaymentConfirmResponse>(`/api/v1/payments/${paymentId}/confirm`, payload);
      return resp.data;
    },
    async simulateDuplicateWebhook(providerPaymentId: string): Promise<{ status: string; duplicate: boolean; message: string }> {
      const resp = await http.post<{ status: string; duplicate: boolean; message: string }>("/webhooks/payments", {
        event: "payment.succeeded",
        provider_payment_id: providerPaymentId,
      });
      return resp.data;
    },
  },

  subscriptions: {
    async my(): Promise<SubscriptionDto[]> {
      const resp = await http.get<SubscriptionDto[]>("/api/v1/subscriptions/my");
      return resp.data;
    },
  },

  access: {
    async issuePass(subscriptionId: string): Promise<AccessPassDto> {
      const resp = await http.post<AccessPassDto>("/api/v1/access/passes", {
        subscription_id: subscriptionId,
      });
      return resp.data;
    },
  },

  notifications: {
    async my(): Promise<NotificationDto[]> {
      const resp = await http.get<NotificationDto[]>("/api/v1/notifications/my");
      return resp.data;
    },
    async readAll(): Promise<void> {
      await http.post("/api/v1/notifications/read-all");
    },
  },

  support: {
    async list(): Promise<SupportTicketDto[]> {
      const resp = await http.get<SupportTicketDto[]>("/api/v1/support/tickets");
      return resp.data;
    },
    async create(payload: SupportTicketCreateRequest): Promise<SupportTicketDto> {
      const resp = await http.post<SupportTicketDto>("/api/v1/support/tickets", payload);
      return resp.data;
    },
  },
};
