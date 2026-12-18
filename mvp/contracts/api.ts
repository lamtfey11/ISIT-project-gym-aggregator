/**
 * Полные TypeScript DTO-контракты REST API системы «Зал рядом» (ИС-агрегатор фитнес-клубов).
 * Имена полей (snake_case) синхронизированы с Pydantic-схемами FastAPI бэкенда.
 */

import type { Direction } from "./contracts.js";

export type UserRole = "client" | "gym_admin" | "platform_operator" | "analyst";
export type GymStatus = "draft" | "moderation" | "published" | "blocked";
export type AccessMode = "scanner" | "turnstile";
export type PlacementModel = "COMMISSION" | "COMMISSION_WITH_MINIMUM" | "SUBSCRIPTION";
export type ReviewStatus = "pending" | "approved" | "rejected";
export type TicketStatus = "open" | "in_progress" | "resolved" | "refunded" | "rejected";
export type OrderStatus = "pending" | "paid" | "failed" | "refunded";
export type SubscriptionStatus = "active" | "expired" | "refunded" | "cancelled";
export type OccupancyStatus = "AVAILABLE" | "INSUFFICIENT_DATA";
export type AccessSource = "TURNSTILE" | "ADMIN_SCANNER" | "MANUAL";

export interface UserProfile {
  readonly user_id: string;
  readonly phone: string;
  readonly full_name: string;
  readonly email: string | null;
  readonly role: UserRole;
  readonly gym_ids: readonly string[];
  readonly avatar_url: string | null;
  readonly created_at: string;
}

export interface SmsRequestPayload {
  readonly phone: string;
}

export interface SmsRequestResponse {
  readonly status: "sent";
  readonly phone: string;
  readonly demo_code: string;
  readonly is_new_user: boolean;
  readonly expires_in_sec: number;
}

export interface SmsVerifyPayload {
  readonly phone: string;
  readonly code: string;
  readonly full_name?: string | null;
}

export interface OAuthLoginPayload {
  readonly code?: string | null;
  readonly role?: UserRole;
}

export interface DemoLoginPayload {
  readonly role: UserRole;
}

export interface AuthResponse {
  readonly access_token: string;
  readonly token_type: "bearer";
  readonly expires_in_sec: number;
  readonly user: UserProfile;
}

export interface ActivityTypeDto {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export interface OccupancySnapshotDto {
  readonly gym_id: string;
  readonly status: OccupancyStatus;
  readonly visitors: number | null;
  readonly capacity: number;
  readonly index: number | null;
  readonly strategy_name: string | null;
  readonly calculated_at: string;
}

export interface TariffDto {
  readonly tariff_id: string;
  readonly gym_id: string;
  readonly title: string;
  readonly description: string | null;
  readonly price_kop: number;
  readonly duration_days: number;
  readonly visits_total: number | null;
  readonly is_active: boolean;
}

export interface ScheduleSlotDto {
  readonly slot_id: string;
  readonly gym_id: string;
  readonly title: string;
  readonly coach_name: string | null;
  readonly day_of_week: number;
  readonly start_time: string;
  readonly end_time: string;
  readonly activity_slug: string;
  readonly capacity: number;
}

export interface ReviewDto {
  readonly review_id: string;
  readonly gym_id: string;
  readonly gym_name?: string;
  readonly user_id: string;
  readonly author_name: string;
  readonly rating: number;
  readonly comment: string;
  readonly status: ReviewStatus;
  readonly moderator_comment: string | null;
  readonly created_at: string;
}

export interface PlacementTermsDto {
  readonly gym_id: string;
  readonly gym_name?: string;
  readonly partner_name?: string;
  readonly model: PlacementModel;
  readonly commission_rate: string;
  readonly minimum_fee_kop: number;
  readonly monthly_fee_kop: number;
  readonly valid_from: string;
  readonly valid_to: string | null;
}

export interface GymListItemDto {
  readonly gym_id: string;
  readonly partner_id: string;
  readonly partner_name: string;
  readonly name: string;
  readonly address: string;
  readonly lat: number;
  readonly lon: number;
  readonly distance_km: number | null;
  readonly capacity: number;
  readonly access_mode: AccessMode;
  readonly occupancy_strategy: string;
  readonly status: GymStatus;
  readonly rating: number;
  readonly reviews_count: number;
  readonly min_price_kop: number | null;
  readonly activities: readonly string[];
  readonly photos: readonly string[];
  readonly occupancy: OccupancySnapshotDto;
  readonly opening_time: string;
  readonly closing_time: string;
}

export interface GymDetailDto extends GymListItemDto {
  readonly description: string;
  readonly phone: string;
  readonly amenities: readonly string[];
  readonly tariffs: readonly TariffDto[];
  readonly schedule: readonly ScheduleSlotDto[];
  readonly reviews: readonly ReviewDto[];
  readonly placement_terms: PlacementTermsDto | null;
  readonly moderation_comment: string | null;
}

export interface ScheduleSlotInput {
  readonly title: string;
  readonly coach_name?: string | null;
  readonly day_of_week: number;
  readonly start_time: string;
  readonly end_time: string;
  readonly activity_slug: string;
  readonly capacity: number;
}

export interface GymCreateRequest {
  readonly name: string;
  readonly description: string;
  readonly address: string;
  readonly lat: number;
  readonly lon: number;
  readonly phone: string;
  readonly capacity: number;
  readonly access_mode: AccessMode;
  readonly occupancy_strategy?: string;
  readonly opening_time: string;
  readonly closing_time: string;
  readonly activities: readonly string[];
  readonly amenities: readonly string[];
  readonly photos: readonly string[];
  readonly schedule?: readonly ScheduleSlotInput[];
}

export interface GymUpdateRequest {
  readonly name?: string;
  readonly description?: string;
  readonly address?: string;
  readonly lat?: number;
  readonly lon?: number;
  readonly phone?: string;
  readonly capacity?: number;
  readonly access_mode?: AccessMode;
  readonly occupancy_strategy?: string;
  readonly opening_time?: string;
  readonly closing_time?: string;
  readonly activities?: readonly string[];
  readonly amenities?: readonly string[];
  readonly photos?: readonly string[];
  readonly schedule?: readonly ScheduleSlotInput[];
}

export interface TariffCreateRequest {
  readonly title: string;
  readonly description?: string | null;
  readonly price_kop: number;
  readonly duration_days: number;
  readonly visits_total?: number | null;
}

export interface TariffUpdateRequest {
  readonly title?: string;
  readonly description?: string | null;
  readonly price_kop?: number;
  readonly duration_days?: number;
  readonly visits_total?: number | null;
  readonly is_active?: boolean;
}

export interface ReviewCreateRequest {
  readonly rating: number;
  readonly comment: string;
}

export interface QuoteRequest {
  readonly tariff_id: string;
  readonly promo_code?: string | null;
}

export interface QuoteResponse {
  readonly tariff_id: string;
  readonly gym_id: string;
  readonly list_price_kop: number;
  readonly discount_kop: number;
  readonly total_kop: number;
  readonly gym_share_kop: number;
  readonly platform_commission_kop: number;
  readonly pricing_strategy: string;
  readonly commission_strategy: string;
  readonly applied_promo_code: string | null;
}

export interface OrderCreateRequest {
  readonly tariff_id: string;
  readonly promo_code?: string | null;
}

export interface OrderDto {
  readonly order_id: string;
  readonly user_id: string;
  readonly gym_id: string;
  readonly gym_name: string;
  readonly tariff_id: string;
  readonly tariff_title: string;
  readonly list_price_kop: number;
  readonly discount_kop: number;
  readonly total_kop: number;
  readonly gym_share_kop: number;
  readonly platform_commission_kop: number;
  readonly pricing_strategy: string;
  readonly commission_strategy: string;
  readonly status: OrderStatus;
  readonly idempotency_key: string;
  readonly provider_payment_id?: string | null;
  readonly created_at: string;
}

export interface PaymentCreateRequest {
  readonly method?: string;
}

export interface PaymentDto {
  readonly payment_id: string;
  readonly order_id: string;
  readonly amount_kop: number;
  readonly gym_share_kop: number;
  readonly platform_commission_kop: number;
  readonly status: "pending" | "succeeded" | "failed" | "refunded";
  readonly confirmation_token: string;
  readonly provider_payment_id: string;
  readonly created_at: string;
}

export interface PaymentConfirmRequest {
  readonly outcome: "succeeded" | "failed";
  readonly reason?: string | null;
}

export interface PaymentConfirmResponse {
  readonly payment: PaymentDto;
  readonly order: OrderDto;
  readonly subscription: SubscriptionDto | null;
}

export interface SubscriptionDto {
  readonly subscription_id: string;
  readonly order_id: string;
  readonly user_id: string;
  readonly gym_id: string;
  readonly gym_name: string;
  readonly gym_address: string;
  readonly tariff_title: string;
  readonly status: SubscriptionStatus;
  readonly valid_from: string;
  readonly valid_to: string;
  readonly visits_total: number | null;
  readonly visits_left: number | null;
  readonly activated_at: string;
}

export interface ManagedSubscriptionDto extends SubscriptionDto {
  readonly full_name: string;
  readonly phone: string;
}

export interface SubscriptionChange {
  action: "extend" | "cancel" | "delete";
  expected_valid_to: string;
  days: number;
  extra_visits: number;
  reason: string;
}

export interface GymVisitorDto {
  readonly user_id: string;
  readonly full_name: string;
  readonly phone: string | null;
  readonly entered_at: string;
  readonly source: string;
  readonly tariff_title: string | null;
}

export interface NotificationDto {
  readonly notification_id: string;
  readonly user_id: string;
  readonly title: string;
  readonly body: string;
  readonly kind: "subscription" | "access" | "payment" | "support";
  readonly is_read: boolean;
  readonly created_at: string;
}

export interface AccessPassRequest {
  readonly subscription_id: string;
}

export interface AccessPassDto {
  readonly pass_token: string;
  readonly subscription_id: string;
  readonly gym_id: string;
  readonly gym_name: string;
  readonly user_id: string;
  readonly ttl_seconds: number;
  readonly expires_at: string;
  readonly issued_at: string;
}

export interface GymClientSearchItemDto {
  readonly user_id: string;
  readonly full_name: string;
  readonly phone: string;
  readonly subscription_id: string | null;
  readonly tariff_title: string | null;
  readonly subscription_status: SubscriptionStatus | null;
  readonly visits_left: number | null;
  readonly valid_to: string | null;
}

export interface AccessEventDto {
  readonly visit_event_id: string;
  readonly gym_id: string;
  readonly user_id: string;
  readonly user_name: string;
  readonly subscription_id: string | null;
  readonly direction: Direction;
  readonly source: AccessSource;
  readonly decision: "ALLOWED" | "DENIED";
  readonly reason: string | null;
  readonly note: string | null;
  readonly occurred_at: string;
}

export interface ModerationVerdictRequest {
  readonly action: "approve" | "reject" | "block";
  readonly comment?: string | null;
}

export interface PlacementTermsUpdateRequest {
  readonly model: PlacementModel;
  readonly commission_rate: string;
  readonly minimum_fee_kop: number;
  readonly monthly_fee_kop: number;
}

export interface SupportTicketCreateRequest {
  readonly gym_id?: string | null;
  readonly order_id?: string | null;
  readonly subject: string;
  readonly message: string;
  readonly request_refund?: boolean;
}

export interface SupportTicketUpdateRequest {
  readonly status: TicketStatus;
  readonly resolution_note?: string | null;
  readonly approve_refund?: boolean;
}

export interface SupportTicketDto {
  readonly ticket_id: string;
  readonly user_id: string;
  readonly user_name: string;
  readonly user_phone: string;
  readonly gym_id: string | null;
  readonly gym_name: string | null;
  readonly order_id: string | null;
  readonly order_total_kop: number | null;
  readonly subject: string;
  readonly message: string;
  readonly status: TicketStatus;
  readonly request_refund: boolean;
  readonly resolution_note: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface AuditLogDto {
  readonly log_id: string;
  readonly gym_id: string;
  readonly actor_user_id: string;
  readonly actor_name: string;
  readonly actor_role: UserRole;
  readonly action: string;
  readonly details: string;
  readonly created_at: string;
}

export interface ReportDailyPointDto {
  readonly date: string;
  readonly revenue_kop: number;
  readonly commission_kop: number;
  readonly orders_count: number;
  readonly visits_count: number;
}

export interface ReportGymBreakdownDto {
  readonly gym_id: string;
  readonly gym_name: string;
  readonly orders_count: number;
  readonly gross_revenue_kop: number;
  readonly gym_share_kop: number;
  readonly platform_commission_kop: number;
  readonly visits_count: number;
  readonly current_occupancy_index: number | null;
}

export interface ReportOverviewDto {
  readonly date_from: string;
  readonly date_to: string;
  readonly total_revenue_kop: number;
  readonly total_gym_share_kop: number;
  readonly total_commission_kop: number;
  readonly total_orders: number;
  readonly total_visits: number;
  readonly average_check_kop: number;
  readonly daily: readonly ReportDailyPointDto[];
  readonly by_gym: readonly ReportGymBreakdownDto[];
}

export interface PayoutRegistryItemDto {
  readonly payout_id: string;
  readonly partner_id: string;
  readonly partner_name: string;
  readonly partner_inn: string;
  readonly period_month: string;
  readonly orders_count: number;
  readonly gross_amount_kop: number;
  readonly commission_kop: number;
  readonly payout_amount_kop: number;
  readonly status: "calculated" | "exported_1c" | "paid";
}

export interface TurnstileSimulateRequest {
  readonly gym_id: string;
  readonly user_id: string;
  readonly direction: Direction;
}

export interface TurnstileSimulateResponse {
  readonly event_id: string;
  readonly topic: string;
  readonly command_topic: string;
  readonly decision: "ALLOWED" | "DENIED";
  readonly direction: Direction;
  readonly reason: string | null;
  readonly occupancy_index: number | null;
}

export interface DqRuleResultDto {
  readonly rule_name: string;
  readonly severity: string;
  readonly passed: boolean;
  readonly failed_rows_count: number;
  readonly details: string;
}

export interface DqDatasetReportDto {
  readonly dataset: string;
  readonly batch_id: string;
  readonly status: string;
  readonly policy_name: string;
  readonly total_rows: number;
  readonly accepted_rows: number;
  readonly quarantined_rows: number;
  readonly reason: string | null;
  readonly results: readonly DqRuleResultDto[];
}

export interface DqValidationResponseDto {
  readonly simulated_anomaly: boolean;
  readonly fact_payments: DqDatasetReportDto;
  readonly fact_visits: DqDatasetReportDto;
}
