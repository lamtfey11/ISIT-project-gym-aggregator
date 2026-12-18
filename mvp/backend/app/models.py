"""Pydantic v2 DTO-схемы REST API, синхронизированные с mvp/contracts/api.ts и fitagg_contracts."""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .l4_bridge import AccessSource, Direction, OccupancyStatus, PlacementModel

UserRole = Literal["client", "gym_admin", "platform_operator", "analyst"]
GymStatus = Literal["draft", "moderation", "published", "blocked"]
AccessMode = Literal["scanner", "turnstile"]
ReviewStatus = Literal["pending", "approved", "rejected"]
TicketStatus = Literal["open", "in_progress", "resolved", "refunded", "rejected"]
OrderStatus = Literal["pending", "paid", "failed", "refunded"]
PaymentStatus = Literal["pending", "succeeded", "failed", "refunded"]
SubscriptionStatus = Literal["active", "expired", "refunded", "cancelled"]


def normalize_ru_phone(raw: str) -> str:
    """Нормализует номер телефона к формату E.164 (+7XXXXXXXXXX)."""
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 11 and digits.startswith("8"):
        digits = "7" + digits[1:]
    elif len(digits) == 10:
        digits = "7" + digits
    if len(digits) != 11 or not digits.startswith("7"):
        raise ValueError("Телефон должен соответствовать формату +7 (XXX) XXX-XX-XX")
    return f"+{digits}"


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class UserProfile(BaseModel):
    user_id: UUID
    phone: str
    full_name: str
    email: str | None = None
    role: UserRole
    gym_ids: list[UUID] = Field(default_factory=list)
    avatar_url: str | None = None
    created_at: datetime


class SmsRequestPayload(_StrictModel):
    phone: str

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, value: str) -> str:
        return normalize_ru_phone(value)


class SmsRequestResponse(BaseModel):
    status: Literal["sent"] = "sent"
    phone: str
    demo_code: str
    is_new_user: bool
    expires_in_sec: int = 300


class SmsVerifyPayload(_StrictModel):
    phone: str
    code: str = Field(min_length=4, max_length=6)
    full_name: str | None = Field(default=None, max_length=120)

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, value: str) -> str:
        return normalize_ru_phone(value)


class OAuthLoginPayload(_StrictModel):
    code: str | None = None
    role: str = "client"


class DemoLoginPayload(_StrictModel):
    role: str


class AuthResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in_sec: int = 86400
    user: UserProfile


class ActivityTypeDto(BaseModel):
    id: str
    slug: str
    name: str


class OccupancySnapshotDto(BaseModel):
    gym_id: UUID
    status: OccupancyStatus
    visitors: int | None
    capacity: int
    index: int | None
    strategy_name: str | None
    calculated_at: datetime


class TariffDto(BaseModel):
    tariff_id: UUID
    gym_id: UUID
    title: str
    description: str | None = None
    price_kop: int = Field(ge=1)
    duration_days: int = Field(ge=1)
    visits_total: int | None = Field(default=None, ge=1)
    is_active: bool = True


class ScheduleSlotDto(BaseModel):
    slot_id: UUID
    gym_id: UUID
    title: str
    coach_name: str | None = None
    day_of_week: int = Field(ge=0, le=6)
    start_time: str
    end_time: str
    activity_slug: str
    capacity: int = Field(ge=1)


class ScheduleSlotInput(_StrictModel):
    title: str = Field(min_length=2, max_length=120)
    coach_name: str | None = Field(default=None, max_length=120)
    day_of_week: int = Field(ge=0, le=6)
    start_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    activity_slug: str
    capacity: int = Field(ge=1, le=500)


class ReviewDto(BaseModel):
    review_id: UUID
    gym_id: UUID
    gym_name: str | None = None
    user_id: UUID
    author_name: str
    rating: int = Field(ge=1, le=5)
    comment: str
    status: ReviewStatus
    moderator_comment: str | None = None
    created_at: datetime


class PlacementTermsDto(BaseModel):
    gym_id: UUID
    gym_name: str | None = None
    partner_name: str | None = None
    model: PlacementModel
    commission_rate: str
    minimum_fee_kop: int = Field(ge=0)
    monthly_fee_kop: int = Field(ge=0)
    valid_from: date
    valid_to: date | None = None


class GymListItemDto(BaseModel):
    gym_id: UUID
    partner_id: UUID
    partner_name: str
    name: str
    address: str
    lat: float
    lon: float
    distance_km: float | None = None
    capacity: int = Field(ge=1)
    access_mode: AccessMode
    occupancy_strategy: str
    status: GymStatus
    rating: float
    reviews_count: int
    min_price_kop: int | None
    activities: list[str]
    photos: list[str]
    occupancy: OccupancySnapshotDto
    opening_time: str
    closing_time: str


class GymDetailDto(GymListItemDto):
    description: str
    phone: str
    amenities: list[str]
    tariffs: list[TariffDto]
    schedule: list[ScheduleSlotDto]
    reviews: list[ReviewDto]
    placement_terms: PlacementTermsDto | None = None
    moderation_comment: str | None = None


class GymCreateRequest(_StrictModel):
    name: str = Field(min_length=2, max_length=140)
    description: str = Field(min_length=5, max_length=2000)
    address: str = Field(min_length=4, max_length=250)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    phone: str
    capacity: int = Field(ge=1, le=1000)
    access_mode: AccessMode = "scanner"
    occupancy_strategy: str = "visit_timeout"
    opening_time: str = Field(default="07:00", pattern=r"^\d{2}:\d{2}$")
    closing_time: str = Field(default="23:00", pattern=r"^\d{2}:\d{2}$")
    activities: list[str] = Field(min_length=1)
    amenities: list[str] = Field(default_factory=list)
    photos: list[str] = Field(default_factory=list)
    schedule: list[ScheduleSlotInput] = Field(default_factory=list)


class GymUpdateRequest(_StrictModel):
    name: str | None = Field(default=None, min_length=2, max_length=140)
    description: str | None = Field(default=None, min_length=5, max_length=2000)
    address: str | None = Field(default=None, min_length=4, max_length=250)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    phone: str | None = None
    capacity: int | None = Field(default=None, ge=1, le=1000)
    access_mode: AccessMode | None = None
    occupancy_strategy: str | None = None
    opening_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    closing_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    activities: list[str] | None = None
    amenities: list[str] | None = None
    photos: list[str] | None = None
    schedule: list[ScheduleSlotInput] | None = None


class TariffCreateRequest(_StrictModel):
    title: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    price_kop: int = Field(ge=100)
    duration_days: int = Field(ge=1, le=3650)
    visits_total: int | None = Field(default=None, ge=1, le=1000)


class TariffUpdateRequest(_StrictModel):
    title: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    price_kop: int | None = Field(default=None, ge=100)
    duration_days: int | None = Field(default=None, ge=1, le=3650)
    visits_total: int | None = Field(default=None, ge=1, le=1000)
    is_active: bool | None = None


class ReviewCreateRequest(_StrictModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=3, max_length=1000)


class QuoteRequest(_StrictModel):
    tariff_id: UUID
    promo_code: str | None = Field(default=None, max_length=40)


class QuoteResponse(BaseModel):
    tariff_id: UUID
    gym_id: UUID
    list_price_kop: int = Field(ge=0)
    discount_kop: int = Field(ge=0)
    total_kop: int = Field(ge=0)
    gym_share_kop: int = Field(ge=0)
    platform_commission_kop: int = Field(ge=0)
    pricing_strategy: str
    commission_strategy: str
    applied_promo_code: str | None = None


class OrderCreateRequest(_StrictModel):
    tariff_id: UUID
    promo_code: str | None = Field(default=None, max_length=40)


class OrderDto(BaseModel):
    order_id: UUID
    user_id: UUID
    gym_id: UUID
    gym_name: str
    tariff_id: UUID
    tariff_title: str
    list_price_kop: int = Field(ge=0)
    discount_kop: int = Field(ge=0)
    total_kop: int = Field(ge=0)
    gym_share_kop: int = Field(ge=0)
    platform_commission_kop: int = Field(ge=0)
    pricing_strategy: str
    commission_strategy: str
    status: OrderStatus
    idempotency_key: str
    provider_payment_id: str | None = None
    created_at: datetime


class PaymentCreateRequest(_StrictModel):
    method: str = "card_sdk"


class PaymentDto(BaseModel):
    payment_id: UUID
    order_id: UUID
    amount_kop: int = Field(ge=0)
    gym_share_kop: int = Field(ge=0)
    platform_commission_kop: int = Field(ge=0)
    status: PaymentStatus
    confirmation_token: str
    provider_payment_id: str
    created_at: datetime


class PaymentConfirmRequest(_StrictModel):
    outcome: Literal["succeeded", "failed"]
    reason: str | None = Field(default=None, max_length=300)


class PaymentWebhookRequest(BaseModel):
    event: Literal["payment.succeeded", "payment.failed"] = "payment.succeeded"
    provider_payment_id: str = Field(min_length=3, max_length=120)
    reason: str | None = Field(default=None, max_length=300)


class PaymentWebhookResponse(BaseModel):
    status: Literal["ok"] = "ok"
    duplicate: bool = False
    outcome: Literal["succeeded", "failed"]
    order_id: UUID
    subscription_id: UUID | None = None
    message: str


class SubscriptionDto(BaseModel):
    subscription_id: UUID
    order_id: UUID
    user_id: UUID
    gym_id: UUID
    gym_name: str
    gym_address: str
    tariff_title: str
    status: SubscriptionStatus
    valid_from: date
    valid_to: date
    visits_total: int | None
    visits_left: int | None
    activated_at: datetime


class ManagedSubscriptionDto(SubscriptionDto):
    full_name: str
    phone: str


class SubscriptionChange(_StrictModel):
    action: Literal["extend", "cancel", "delete"]
    expected_valid_to: date
    days: int = Field(default=0, ge=0, le=365)
    extra_visits: int = Field(default=0, ge=0, le=365)
    reason: str = Field(min_length=3, max_length=300)


class GymVisitorDto(BaseModel):
    user_id: UUID
    full_name: str
    phone: str | None
    entered_at: datetime
    source: str
    tariff_title: str | None


class PaymentConfirmResponse(BaseModel):
    payment: PaymentDto
    order: OrderDto
    subscription: SubscriptionDto | None = None


class NotificationDto(BaseModel):
    notification_id: UUID
    user_id: UUID
    title: str
    body: str
    kind: Literal["subscription", "access", "payment", "support"]
    is_read: bool = False
    created_at: datetime


class AccessPassRequest(_StrictModel):
    subscription_id: UUID


class AccessPassDto(BaseModel):
    pass_token: str
    subscription_id: UUID
    gym_id: UUID
    gym_name: str
    user_id: UUID
    ttl_seconds: int = 60
    expires_at: datetime
    issued_at: datetime


class GymClientSearchItemDto(BaseModel):
    user_id: UUID
    full_name: str
    phone: str
    subscription_id: UUID | None = None
    tariff_title: str | None = None
    subscription_status: SubscriptionStatus | None = None
    visits_left: int | None = None
    valid_to: date | None = None


class AccessEventDto(BaseModel):
    visit_event_id: UUID
    gym_id: UUID
    user_id: UUID
    user_name: str
    subscription_id: UUID | None = None
    direction: Direction
    source: AccessSource
    decision: Literal["ALLOWED", "DENIED"]
    reason: str | None = None
    note: str | None = None
    occurred_at: datetime


class ModerationVerdictRequest(_StrictModel):
    action: Literal["approve", "reject", "block"]
    comment: str | None = Field(default=None, max_length=500)


class PlacementTermsUpdateRequest(_StrictModel):
    model: PlacementModel
    commission_rate: str
    minimum_fee_kop: int = Field(ge=0)
    monthly_fee_kop: int = Field(ge=0)

    @field_validator("commission_rate")
    @classmethod
    def _validate_rate(cls, value: str) -> str:
        rate = Decimal(value)
        if not Decimal("0") <= rate <= Decimal("0.5"):
            raise ValueError("Ставка комиссии должна быть от 0 до 0.5 (50 %)")
        return str(rate)


class SupportTicketCreateRequest(_StrictModel):
    gym_id: UUID | None = None
    order_id: UUID | None = None
    subject: str = Field(min_length=3, max_length=160)
    message: str = Field(min_length=5, max_length=2000)
    request_refund: bool = False


class SupportTicketUpdateRequest(_StrictModel):
    status: TicketStatus
    resolution_note: str | None = Field(default=None, max_length=1000)
    approve_refund: bool = False


class SupportTicketDto(BaseModel):
    ticket_id: UUID
    user_id: UUID
    user_name: str
    user_phone: str
    gym_id: UUID | None = None
    gym_name: str | None = None
    order_id: UUID | None = None
    order_total_kop: int | None = None
    subject: str
    message: str
    status: TicketStatus
    request_refund: bool
    resolution_note: str | None = None
    created_at: datetime
    updated_at: datetime


class AuditLogDto(BaseModel):
    log_id: UUID
    gym_id: UUID
    actor_user_id: UUID
    actor_name: str
    actor_role: UserRole
    action: str
    details: str
    created_at: datetime


class ReportDailyPointDto(BaseModel):
    date: date
    revenue_kop: int
    commission_kop: int
    orders_count: int
    visits_count: int


class ReportGymBreakdownDto(BaseModel):
    gym_id: UUID
    gym_name: str
    orders_count: int
    gross_revenue_kop: int
    gym_share_kop: int
    platform_commission_kop: int
    visits_count: int
    current_occupancy_index: int | None


class ReportOverviewDto(BaseModel):
    date_from: date
    date_to: date
    total_revenue_kop: int
    total_gym_share_kop: int
    total_commission_kop: int
    total_orders: int
    total_visits: int
    average_check_kop: int
    daily: list[ReportDailyPointDto]
    by_gym: list[ReportGymBreakdownDto]


class PayoutRegistryItemDto(BaseModel):
    payout_id: UUID
    partner_id: UUID
    partner_name: str
    partner_inn: str
    period_month: str
    orders_count: int
    gross_amount_kop: int
    commission_kop: int
    payout_amount_kop: int
    status: Literal["calculated", "exported_1c", "paid"]


class TurnstileSimulateRequest(_StrictModel):
    gym_id: UUID
    user_id: UUID
    direction: Direction


class TurnstileSimulateResponse(BaseModel):
    event_id: UUID
    topic: str
    command_topic: str
    decision: Literal["ALLOWED", "DENIED"]
    direction: Direction
    reason: str | None = None
    occupancy_index: int | None = None


class DqValidateRequest(BaseModel):
    simulate_corrupted_batch: bool = False


class DqRuleResultDto(BaseModel):
    rule_name: str
    severity: str
    passed: bool
    failed_rows_count: int
    details: str


class DqDatasetReportDto(BaseModel):
    dataset: str
    batch_id: str
    status: str
    policy_name: str
    total_rows: int
    accepted_rows: int
    quarantined_rows: int
    reason: str | None = None
    results: list[DqRuleResultDto]


class DqValidationResponseDto(BaseModel):
    simulated_anomaly: bool
    fact_payments: DqDatasetReportDto
    fact_visits: DqDatasetReportDto
