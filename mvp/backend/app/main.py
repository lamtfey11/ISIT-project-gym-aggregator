"""FastAPI-приложение сквозного стенда ИС-агрегатора фитнес-клубов «Зал рядом»."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import secrets
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID, uuid4
from xml.etree.ElementTree import Element, SubElement, tostring

import jwt
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from openpyxl import Workbook
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .db import SessionLocal, close_connections, ensure_schema, get_redis, get_session
from .l4_adapters import (
    occupancy_cache_key,
    quote_with_l4,
    recalculate_occupancy_with_l4,
    record_domain_event,
    run_dq_validation_with_l4,
    validate_tariff_via_l4,
    validate_terms_via_l4,
)
from .l4_bridge import (
    AccessMarkResult,
    AccessPassed,
    AccessSource,
    AdminAccessMarkRequest,
    Direction,
    InvalidPromoCodeError,
    MarkMethod,
    Money,
    OccupancyStatus,
    OrderCreated,
    PaymentFailed,
    PaymentRefunded,
    PaymentSplit,
    PaymentSucceeded,
    PlacementModel,
    PlacementTerms,
    PlacementTermsMissingError,
    RateLimitedError,
    SubscriptionActivated,
    SubscriptionTariff,
    TariffNotFoundError,
    ValidationReport,
    utcnow,
)
from .models import (
    AccessEventDto,
    AccessPassDto,
    AccessPassRequest,
    ActivityTypeDto,
    AuditLogDto,
    AuthResponse,
    DemoLoginPayload,
    DqDatasetReportDto,
    DqRuleResultDto,
    DqValidateRequest,
    DqValidationResponseDto,
    GymClientSearchItemDto,
    GymCreateRequest,
    GymDetailDto,
    GymListItemDto,
    GymUpdateRequest,
    ModerationVerdictRequest,
    NotificationDto,
    OAuthLoginPayload,
    OccupancySnapshotDto,
    OrderCreateRequest,
    OrderDto,
    PaymentConfirmRequest,
    PaymentConfirmResponse,
    PaymentCreateRequest,
    PaymentDto,
    PaymentWebhookRequest,
    PaymentWebhookResponse,
    PayoutRegistryItemDto,
    PlacementTermsDto,
    PlacementTermsUpdateRequest,
    QuoteRequest,
    QuoteResponse,
    ReportDailyPointDto,
    ReportGymBreakdownDto,
    ReportOverviewDto,
    ReviewCreateRequest,
    ReviewDto,
    ScheduleSlotDto,
    SmsRequestPayload,
    SmsRequestResponse,
    SmsVerifyPayload,
    SubscriptionDto,
    SubscriptionChange,
    ManagedSubscriptionDto,
    GymVisitorDto,
    SupportTicketCreateRequest,
    SupportTicketDto,
    SupportTicketUpdateRequest,
    TariffCreateRequest,
    TariffDto,
    TariffUpdateRequest,
    TurnstileSimulateRequest,
    TurnstileSimulateResponse,
    UserProfile,
    UserRole,
)
from .mqtt_worker import mqtt_bridge
from .security import create_access_token, decode_access_token, normalize_role_alias
from .seed import PHOTO_DIR, PHOTO_FILES, ensure_seeded

# ---------------------------------------------------------------------------
# Метрики Prometheus (S-04)
# ---------------------------------------------------------------------------

HTTP_REQUESTS = Counter("fitagg_http_requests_total", "Total HTTP requests", ["method", "path", "status"])
HTTP_DURATION = Histogram("fitagg_http_request_duration_seconds", "HTTP request latency", ["method", "path"])
GEOSEARCH_DURATION = Histogram("fitagg_geosearch_duration_seconds", "PostGIS geosearch latency")
QR_ISSUE_DURATION = Histogram("fitagg_qr_issue_duration_seconds", "Redis QR issue latency")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    await ensure_schema()
    redis = get_redis()
    async with SessionLocal() as session:
        await ensure_seeded(session, redis)
    mqtt_bridge.start(asyncio.get_running_loop())
    try:
        yield
    finally:
        mqtt_bridge.stop()
        await close_connections()


app = FastAPI(
    title="ИС-агрегатор фитнес-клубов «Зал рядом» (MVP)",
    version="1.0.0",
    description="Промышленный стенд: FastAPI + PostGIS (GiST) + Redis (60s QR) + Mosquitto MQTT + L4-модули бригады № 8.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def metrics_middleware(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    started = time.perf_counter()
    response = await call_next(request)
    elapsed = time.perf_counter() - started
    path = request.url.path
    if not path.startswith("/metrics"):
        HTTP_REQUESTS.labels(request.method, path, str(response.status_code)).inc()
        HTTP_DURATION.labels(request.method, path).observe(elapsed)
    return response


# ---------------------------------------------------------------------------
# Зависимости авторизации (JWT Bearer)
# ---------------------------------------------------------------------------


async def _fetch_user_profile(session: AsyncSession, user_id: UUID) -> UserProfile | None:
    urow = (
        await session.execute(
            text("SELECT user_id, phone, full_name, email, role, avatar_url, created_at FROM users WHERE user_id = :uid"),
            {"uid": user_id},
        )
    ).mappings().first()
    if urow is None:
        return None
    gym_rows = (
        await session.execute(text("SELECT gym_id FROM user_gyms JOIN gyms USING (gym_id) WHERE user_id = :uid AND NOT retired ORDER BY gym_id"), {"uid": user_id})
    ).all()
    return UserProfile(
        user_id=urow["user_id"],
        phone=urow["phone"],
        full_name=urow["full_name"],
        email=urow["email"],
        role=urow["role"],
        gym_ids=[r[0] for r in gym_rows],
        avatar_url=urow["avatar_url"],
        created_at=urow["created_at"],
    )


async def get_optional_user(
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> UserProfile | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Неверный заголовок Authorization")
    token = parts[1].strip()
    try:
        claims = decode_access_token(token)
        uid = UUID(str(claims["sub"]))
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Токен недействителен или истёк") from exc
    user = await _fetch_user_profile(session, uid)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Пользователь не найден")
    return user


async def get_current_user(user: UserProfile | None = Depends(get_optional_user)) -> UserProfile:
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Требуется авторизация")
    return user


def require_roles(*roles: UserRole) -> Callable[..., Awaitable[UserProfile]]:
    async def _dep(user: UserProfile = Depends(get_current_user)) -> UserProfile:
        if user.role not in roles:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"Доступ запрещён для роли «{user.role}»")
        return user

    return _dep


def _ensure_gym_staff_or_operator(user: UserProfile, gym_id: UUID) -> None:
    if user.role == "platform_operator":
        return
    if user.role == "gym_admin" and gym_id in user.gym_ids:
        return
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Нет прав на управление этим залом")


def _issue_auth_response(user: UserProfile) -> AuthResponse:
    token = create_access_token(user.user_id, user.role, user.phone)
    return AuthResponse(
        access_token=token,
        token_type="bearer",
        expires_in_sec=settings.jwt_ttl_seconds,
        user=user,
    )


# ---------------------------------------------------------------------------
# Служебные эндпоинты, метрики, медиа
# ---------------------------------------------------------------------------


@app.get("/api/v1/health", tags=["Служебные"])
async def health(session: AsyncSession = Depends(get_session)) -> dict[str, object]:
    gyms_count = (await session.execute(text("SELECT COUNT(*) FROM gyms WHERE NOT retired"))).scalar_one()
    redis_ok = True
    try:
        await get_redis().ping()
    except Exception:
        redis_ok = False
    return {
        "status": "ok",
        "service": "fitagg-mvp-api",
        "gyms_count": int(gyms_count),
        "redis": "ok" if redis_ok else "error",
        "mqtt_received": mqtt_bridge.received_count,
        "timestamp": utcnow().isoformat(),
    }


@app.get("/metrics", include_in_schema=False)
async def prometheus_metrics() -> Response:
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.get("/api/v1/activity-types", response_model=list[ActivityTypeDto], tags=["Справочники"])
async def list_activity_types(session: AsyncSession = Depends(get_session)) -> list[ActivityTypeDto]:
    rows = (await session.execute(text("SELECT id, slug, name FROM activity_types ORDER BY id"))).mappings().all()
    return [ActivityTypeDto(id=r["id"], slug=r["slug"], name=r["name"]) for r in rows]


@app.post("/api/v1/dev/reset", tags=["Служебные"])
async def dev_reset(session: AsyncSession = Depends(get_session)) -> dict[str, str]:
    if not settings.verification_mode:
        raise HTTPException(status_code=403, detail="Сброс разрешён только на тестовом стенде")
    await ensure_seeded(session, get_redis(), force_reset=True)
    return {"status": "reset"}


@app.get("/api/v1/media/clubs/{filename}", response_class=FileResponse, tags=["Каталог залов"])
async def get_club_photo(filename: str) -> FileResponse:
    if filename not in PHOTO_FILES or not (PHOTO_DIR / filename).is_file():
        raise HTTPException(status_code=404, detail="Фотография не найдена")
    photo = PHOTO_DIR / filename
    media_type = {".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg"}[photo.suffix]
    return FileResponse(photo, media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/v1/media/{filename}", tags=["Служебные"])
async def get_gym_svg(filename: str) -> Response:
    palette = {
        "gym-1.svg": ("#0F766E", "#134E4A", "АТЛЕТ"),
        "gym-2.svg": ("#7C3AED", "#4C1D95", "ПРАНА"),
        "gym-3.svg": ("#0284C7", "#0C4A6E", "ИМПУЛЬС"),
        "gym-4.svg": ("#DC2626", "#7F1D1D", "УДАР"),
        "gym-5.svg": ("#0891B2", "#164E63", "ВОЛНА"),
        "gym-6.svg": ("#EA580C", "#7C2D12", "СТАЛЬ"),
        "gym-7.svg": ("#DB2777", "#831843", "ГРАЦИЯ"),
        "gym-8.svg": ("#334155", "#0F172A", "ЖЕЛЕЗО"),
        "gym-9.svg": ("#B91C1C", "#450A0A", "БЕРСЕРК"),
        "gym-10.svg": ("#0D9488", "#115E59", "ГИБКОСТЬ"),
        "gym-11.svg": ("#0369A1", "#082F49", "ГЛУБИНА"),
        "gym-12.svg": ("#CA8A04", "#713F12", "ВЕКТОР"),
        "gym-13.svg": ("#4F46E5", "#312E81", "ТОЧКА СИЛЫ"),
        "gym-14.svg": ("#9333EA", "#581C87", "ПУЛЬС"),
    }
    c1, c2, label = palette.get(filename, ("#2563EB", "#1E3A8A", "ЗАЛ РЯДОМ"))
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420" viewBox="0 0 800 420">
  <defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
    <stop offset="0%" stop-color="{c1}"/><stop offset="100%" stop-color="{c2}"/>
  </linearGradient></defs>
  <rect width="800" height="420" fill="url(#g)" rx="24"/>
  <circle cx="670" cy="95" r="110" fill="#ffffff" fill-opacity="0.08"/>
  <circle cx="140" cy="340" r="140" fill="#ffffff" fill-opacity="0.06"/>
  <text x="56" y="210" font-family="Arial, sans-serif" font-size="54" font-weight="700" fill="#ffffff">{label}</text>
  <text x="56" y="255" font-family="Arial, sans-serif" font-size="22" fill="#E2E8F0">Фитнес-агрегатор «Зал рядом»</text>
</svg>"""
    return Response(content=svg, media_type="image/svg+xml")


# ---------------------------------------------------------------------------
# Авторизация (auth_service + JWT)
# ---------------------------------------------------------------------------


@app.post("/api/v1/auth/sms/request", response_model=SmsRequestResponse, tags=["Авторизация"])
@app.post("/api/v1/auth/request-code", response_model=SmsRequestResponse, tags=["Авторизация"])
async def auth_sms_request(
    payload: SmsRequestPayload,
    session: AsyncSession = Depends(get_session),
) -> SmsRequestResponse:
    demo_code = f"{secrets.randbelow(10000):04d}"
    exists = await session.scalar(text("SELECT 1 FROM users WHERE phone = :phone"), {"phone": payload.phone})
    await session.execute(
        text(
            "INSERT INTO sms_codes (phone, code, expires_at) VALUES (:phone, :code, :exp) "
            "ON CONFLICT (phone) DO UPDATE SET code = :code, expires_at = :exp"
        ),
        {"phone": payload.phone, "code": demo_code, "exp": utcnow() + timedelta(minutes=5)},
    )
    await session.commit()
    return SmsRequestResponse(phone=payload.phone, demo_code=demo_code, is_new_user=not exists, expires_in_sec=300)


@app.post("/api/v1/auth/sms/verify", response_model=AuthResponse, tags=["Авторизация"])
@app.post("/api/v1/auth/verify-code", response_model=AuthResponse, tags=["Авторизация"])
@app.post("/api/v1/auth/login", response_model=AuthResponse, tags=["Авторизация"])
async def auth_sms_verify(
    payload: SmsVerifyPayload,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    row = (
        await session.execute(
            text("DELETE FROM sms_codes WHERE phone = :phone AND code = :code AND expires_at > NOW() RETURNING phone"),
            {"phone": payload.phone, "code": payload.code},
        )
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Неверный или просроченный код")

    urow = (
        await session.execute(text("SELECT user_id FROM users WHERE phone = :phone"), {"phone": payload.phone})
    ).first()
    if urow is None:
        if not payload.full_name or len(payload.full_name.strip()) < 2:
            raise HTTPException(status_code=400, detail="Укажите имя для регистрации")
        new_uid = uuid4()
        await session.execute(
            text(
                "INSERT INTO users (user_id, phone, full_name, role, created_at) "
                "VALUES (:uid, :phone, :fname, 'client', :cat)"
            ),
            {"uid": new_uid, "phone": payload.phone, "fname": payload.full_name.strip(), "cat": utcnow()},
        )
        user = await _fetch_user_profile(session, new_uid)
    else:
        user = await _fetch_user_profile(session, urow[0])
    await session.commit()
    assert user is not None
    return _issue_auth_response(user)


@app.post("/api/v1/auth/oauth/{provider}", response_model=AuthResponse, tags=["Авторизация"])
async def auth_oauth_login(
    provider: Literal["vk", "sber"],
    payload: OAuthLoginPayload,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    role = normalize_role_alias(payload.role)
    urow = (
        await session.execute(text("SELECT user_id FROM users WHERE role = :role ORDER BY created_at LIMIT 1"), {"role": role})
    ).first()
    if urow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь для OAuth не найден")
    user = await _fetch_user_profile(session, urow[0])
    assert user is not None
    return _issue_auth_response(user)


@app.post("/api/v1/auth/demo-login", response_model=AuthResponse, tags=["Авторизация"])
async def auth_demo_login(
    payload: DemoLoginPayload,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    try:
        role = normalize_role_alias(payload.role)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    urow = (
        await session.execute(text("SELECT user_id FROM users WHERE role = :role ORDER BY created_at LIMIT 1"), {"role": role})
    ).first()
    if urow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Демо-пользователь не найден")
    user = await _fetch_user_profile(session, urow[0])
    assert user is not None
    return _issue_auth_response(user)


@app.get("/api/v1/auth/me", response_model=UserProfile, tags=["Авторизация"])
async def auth_me(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    return user


# ---------------------------------------------------------------------------
# Каталог и геопоиск PostGIS + GiST (core_api)
# ---------------------------------------------------------------------------


async def _load_occupancy_snapshots_batch(
    session: AsyncSession,
    gyms: list[dict[str, object]],
) -> dict[UUID, OccupancySnapshotDto]:
    if not gyms:
        return {}
    redis = get_redis()
    keys = [occupancy_cache_key(g["gym_id"]) for g in gyms]  # type: ignore[arg-type]
    cached_vals: list[str | None] = []
    try:
        cached_vals = await redis.mget(keys)
    except Exception:
        cached_vals = [None] * len(keys)

    out: dict[UUID, OccupancySnapshotDto] = {}
    missing_ids: list[UUID] = []
    for g, raw in zip(gyms, cached_vals):
        gid: UUID = g["gym_id"]  # type: ignore[assignment]
        if raw:
            try:
                data = json.loads(raw)
                out[gid] = OccupancySnapshotDto(**data)
                continue
            except Exception:
                pass
        missing_ids.append(gid)

    if missing_ids:
        for gid in missing_ids:
            snap, cap = await recalculate_occupancy_with_l4(session, redis, gid)
            out[gid] = OccupancySnapshotDto(
                gym_id=gid,
                status=snap.status,
                visitors=snap.visitors,
                capacity=cap,
                index=snap.index,
                strategy_name=snap.strategy_name,
                calculated_at=snap.calculated_at,
            )
    return out


@app.get("/api/v1/gyms", response_model=list[GymListItemDto], tags=["Каталог залов"])
async def list_gyms(
    lat: float | None = Query(default=None, ge=-90, le=90),
    lon: float | None = Query(default=None, ge=-180, le=180),
    radius: float = Query(default=5.0, gt=0, le=100000),
    radius_m: float | None = Query(default=None, gt=0, le=100000),
    price_max: int | None = Query(default=None, ge=0),
    activity: str | None = Query(default=None),
    rating_min: float | None = Query(default=None, ge=0, le=5),
    search: str | None = Query(default=None),
    include_all: bool = Query(default=False),
    mine: bool = Query(default=False),
    user: UserProfile | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> list[GymListItemDto]:
    started = time.perf_counter()

    where_clauses: list[str] = ["NOT g.retired"]
    params: dict[str, object] = {}

    if mine:
        if user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Требуется авторизация")
        if user.role != "platform_operator":
            where_clauses.append("g.gym_id = ANY(:my_gyms)")
            params["my_gyms"] = list(user.gym_ids)
    elif include_all:
        if user is None or user.role not in ("gym_admin", "platform_operator", "analyst"):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Недостаточно прав")
    else:
        where_clauses.append("g.status = 'published'")

    has_geo = lat is not None and lon is not None
    if has_geo:
        effective_radius_m = float(radius_m) if radius_m is not None else (float(radius) if radius > 100 else float(radius) * 1000.0)
        params["lat"] = lat
        params["lon"] = lon
        params["radius_m"] = effective_radius_m
        where_clauses.append(
            "ST_DWithin(g.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, :radius_m)"
        )
        dist_expr = "ROUND((ST_Distance(g.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography) / 1000.0)::numeric, 2)::float"
    else:
        dist_expr = "NULL::float"

    if activity:
        where_clauses.append("EXISTS (SELECT 1 FROM gym_activity_types f WHERE f.gym_id = g.gym_id AND f.activity_slug = :act)")
        params["act"] = activity

    if search and search.strip():
        where_clauses.append("(g.name ILIKE :q OR g.address ILIKE :q OR g.search_area ILIKE :q)")
        params["q"] = f"%{search.strip()}%"

    having_clauses: list[str] = []
    if price_max is not None:
        having_clauses.append("MIN(t.price_kop) FILTER (WHERE t.is_active) <= :price_max")
        params["price_max"] = price_max
    if rating_min is not None:
        having_clauses.append("COALESCE(ROUND(AVG(r.rating) FILTER (WHERE r.status = 'approved'), 1), 0.0) >= :rating_min")
        params["rating_min"] = rating_min

    where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
    having_sql = ("HAVING " + " AND ".join(having_clauses)) if having_clauses else ""
    order_sql = "ORDER BY distance_km ASC NULLS LAST, g.name ASC" if has_geo else "ORDER BY g.name ASC"

    sql = f"""
        SELECT
            g.gym_id, g.partner_id, p.name AS partner_name, g.name, g.address,
            g.lat, g.lon, {dist_expr} AS distance_km,
            g.capacity, g.access_mode, g.occupancy_strategy, g.status,
            g.opening_time, g.closing_time, g.photos,
            COALESCE(ROUND(AVG(r.rating) FILTER (WHERE r.status = 'approved'), 1), 0.0)::float AS rating,
            COUNT(DISTINCT r.review_id) FILTER (WHERE r.status = 'approved')::int AS reviews_count,
            MIN(t.price_kop) FILTER (WHERE t.is_active) AS min_price_kop,
            COALESCE(ARRAY_REMOVE(ARRAY_AGG(DISTINCT gat.activity_slug), NULL), ARRAY[]::varchar[]) AS activities
        FROM gyms g
        JOIN partners p ON p.partner_id = g.partner_id
        LEFT JOIN tariffs t ON t.gym_id = g.gym_id
        LEFT JOIN reviews r ON r.gym_id = g.gym_id
        LEFT JOIN gym_activity_types gat ON gat.gym_id = g.gym_id
        {where_sql}
        GROUP BY g.gym_id, p.name
        {having_sql}
        {order_sql}
    """
    rows = [dict(r) for r in (await session.execute(text(sql), params)).mappings().all()]
    occ_map = await _load_occupancy_snapshots_batch(session, rows)

    items = [
        GymListItemDto(
            gym_id=r["gym_id"],
            partner_id=r["partner_id"],
            partner_name=r["partner_name"],
            name=r["name"],
            address=r["address"],
            lat=r["lat"],
            lon=r["lon"],
            distance_km=r["distance_km"],
            capacity=r["capacity"],
            access_mode=r["access_mode"],
            occupancy_strategy=r["occupancy_strategy"],
            status=r["status"],
            rating=float(r["rating"]),
            reviews_count=int(r["reviews_count"]),
            min_price_kop=int(r["min_price_kop"]) if r["min_price_kop"] is not None else None,
            activities=list(r["activities"]),
            photos=list(r["photos"] or []),
            occupancy=occ_map[r["gym_id"]],
            opening_time=r["opening_time"],
            closing_time=r["closing_time"],
        )
        for r in rows
    ]
    GEOSEARCH_DURATION.observe(time.perf_counter() - started)
    return items


async def _build_gym_detail(
    session: AsyncSession,
    gym_id: UUID,
    include_unapproved_reviews: bool = False,
) -> GymDetailDto:
    row = (
        await session.execute(
            text(
                "SELECT g.*, p.name AS partner_name, "
                "COALESCE(ARRAY_REMOVE(ARRAY_AGG(DISTINCT gat.activity_slug), NULL), ARRAY[]::varchar[]) AS activities "
                "FROM gyms g JOIN partners p ON p.partner_id = g.partner_id "
                "LEFT JOIN gym_activity_types gat ON gat.gym_id = g.gym_id "
                "WHERE g.gym_id = :gid GROUP BY g.gym_id, p.name"
            ),
            {"gid": gym_id},
        )
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")

    tariffs_rows = (
        await session.execute(
            text("SELECT * FROM tariffs WHERE gym_id = :gid ORDER BY price_kop ASC"),
            {"gid": gym_id},
        )
    ).mappings().all()
    tariffs = [
        TariffDto(
            tariff_id=t["tariff_id"], gym_id=t["gym_id"], title=t["title"],
            description=t["description"], price_kop=int(t["price_kop"]),
            duration_days=int(t["duration_days"]), visits_total=t["visits_total"],
            is_active=bool(t["is_active"]),
        )
        for t in tariffs_rows
    ]

    slots_rows = (
        await session.execute(
            text("SELECT * FROM schedule_slots WHERE gym_id = :gid ORDER BY day_of_week, start_time"),
            {"gid": gym_id},
        )
    ).mappings().all()
    schedule = [
        ScheduleSlotDto(
            slot_id=s["slot_id"], gym_id=s["gym_id"], title=s["title"],
            coach_name=s["coach_name"], day_of_week=int(s["day_of_week"]),
            start_time=s["start_time"], end_time=s["end_time"],
            activity_slug=s["activity_slug"], capacity=int(s["capacity"]),
        )
        for s in slots_rows
    ]

    rev_sql = "SELECT * FROM reviews WHERE gym_id = :gid"
    if not include_unapproved_reviews:
        rev_sql += " AND status = 'approved'"
    rev_sql += " ORDER BY created_at DESC"
    rev_rows = (await session.execute(text(rev_sql), {"gid": gym_id})).mappings().all()
    reviews = [
        ReviewDto(
            review_id=r["review_id"], gym_id=r["gym_id"], gym_name=row["name"],
            user_id=r["user_id"], author_name=r["author_name"], rating=int(r["rating"]),
            comment=r["comment"], status=r["status"], moderator_comment=r["moderator_comment"],
            created_at=r["created_at"],
        )
        for r in rev_rows
    ]

    approved_ratings = [
        int(r["rating"])
        for r in (await session.execute(text("SELECT rating FROM reviews WHERE gym_id = :gid AND status = 'approved'"), {"gid": gym_id})).mappings().all()
    ]
    rating_avg = round(sum(approved_ratings) / len(approved_ratings), 1) if approved_ratings else 0.0

    trow = (
        await session.execute(text("SELECT * FROM placement_terms WHERE gym_id = :gid"), {"gid": gym_id})
    ).mappings().first()
    terms_dto = (
        PlacementTermsDto(
            gym_id=trow["gym_id"], gym_name=row["name"], partner_name=row["partner_name"],
            model=PlacementModel(trow["model"]), commission_rate=str(trow["commission_rate"]),
            minimum_fee_kop=int(trow["minimum_fee_kop"]), monthly_fee_kop=int(trow["monthly_fee_kop"]),
            valid_from=trow["valid_from"], valid_to=trow["valid_to"],
        )
        if trow
        else None
    )

    occ_map = await _load_occupancy_snapshots_batch(session, [dict(row)])
    active_prices = [t.price_kop for t in tariffs if t.is_active]

    return GymDetailDto(
        gym_id=row["gym_id"], partner_id=row["partner_id"], partner_name=row["partner_name"],
        name=row["name"], address=row["address"], lat=row["lat"], lon=row["lon"],
        distance_km=None, capacity=int(row["capacity"]), access_mode=row["access_mode"],
        occupancy_strategy=row["occupancy_strategy"], status=row["status"],
        rating=rating_avg, reviews_count=len(approved_ratings),
        min_price_kop=min(active_prices) if active_prices else None,
        activities=list(row["activities"]), photos=list(row["photos"] or []),
        occupancy=occ_map[gym_id], opening_time=row["opening_time"], closing_time=row["closing_time"],
        description=row["description"], phone=row["phone"], amenities=list(row["amenities"] or []),
        tariffs=tariffs, schedule=schedule, reviews=reviews,
        placement_terms=terms_dto, moderation_comment=row["moderation_comment"],
    )


@app.get("/api/v1/gyms/{gym_id}", response_model=GymDetailDto, tags=["Каталог залов"])
async def get_gym_detail(
    gym_id: UUID,
    user: UserProfile | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> GymDetailDto:
    include_unapproved = user is not None and (user.role in ("platform_operator", "analyst") or gym_id in user.gym_ids)
    return await _build_gym_detail(session, gym_id, include_unapproved_reviews=include_unapproved)


@app.get("/api/v1/gyms/{gym_id}/tariffs", response_model=list[TariffDto], tags=["Каталог залов"])
async def get_gym_tariffs(
    gym_id: UUID,
    active_only: bool = Query(default=True),
    session: AsyncSession = Depends(get_session),
) -> list[TariffDto]:
    exists = (await session.execute(text("SELECT 1 FROM gyms WHERE gym_id = :gid"), {"gid": gym_id})).first()
    if exists is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")
    sql = "SELECT * FROM tariffs WHERE gym_id = :gid"
    if active_only:
        sql += " AND is_active = TRUE"
    sql += " ORDER BY price_kop ASC"
    rows = (await session.execute(text(sql), {"gid": gym_id})).mappings().all()
    return [
        TariffDto(
            tariff_id=t["tariff_id"], gym_id=t["gym_id"], title=t["title"],
            description=t["description"], price_kop=int(t["price_kop"]),
            duration_days=int(t["duration_days"]), visits_total=t["visits_total"],
            is_active=bool(t["is_active"]),
        )
        for t in rows
    ]


@app.get("/api/v1/gyms/{gym_id}/occupancy", response_model=OccupancySnapshotDto, tags=["Загруженность и допуск"])
async def get_gym_occupancy(gym_id: UUID, session: AsyncSession = Depends(get_session)) -> OccupancySnapshotDto:
    row = (await session.execute(text("SELECT gym_id, capacity FROM gyms WHERE gym_id = :gid"), {"gid": gym_id})).mappings().first()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")
    occ_map = await _load_occupancy_snapshots_batch(session, [dict(row)])
    await session.commit()
    return occ_map[gym_id]


@app.post("/api/v1/gyms/{gym_id}/reviews", response_model=ReviewDto, status_code=201, tags=["Каталог залов"])
async def create_review(
    gym_id: UUID,
    payload: ReviewCreateRequest,
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ReviewDto:
    grow = (await session.execute(text("SELECT name FROM gyms WHERE gym_id = :gid"), {"gid": gym_id})).mappings().first()
    if grow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")
    rid = uuid4()
    now = utcnow()
    await session.execute(
        text(
            "INSERT INTO reviews (review_id, gym_id, user_id, author_name, rating, comment, status, created_at) "
            "VALUES (:rid, :gid, :uid, :aname, :rating, :comment, 'pending', :cat)"
        ),
        {"rid": rid, "gid": gym_id, "uid": user.user_id, "aname": user.full_name, "rating": payload.rating, "comment": payload.comment.strip(), "cat": now},
    )
    await session.commit()
    return ReviewDto(
        review_id=rid, gym_id=gym_id, gym_name=grow["name"], user_id=user.user_id,
        author_name=user.full_name, rating=payload.rating, comment=payload.comment.strip(),
        status="pending", moderator_comment=None, created_at=now,
    )


# ---------------------------------------------------------------------------
# Покупка, оплата, идемпотентный webhook и абонементы
# ---------------------------------------------------------------------------


async def _is_first_purchase(session: AsyncSession, user_id: UUID) -> bool:
    cnt = (
        await session.execute(
            text("SELECT COUNT(*) FROM orders WHERE user_id = :uid AND status IN ('paid', 'refunded')"),
            {"uid": user_id},
        )
    ).scalar_one()
    return int(cnt) == 0


async def _compute_quote(session: AsyncSession, tariff_id: UUID, user_id: UUID, promo_code: str | None) -> QuoteResponse:
    trow = (
        await session.execute(text("SELECT gym_id, is_active FROM tariffs JOIN gyms USING (gym_id) WHERE tariff_id = :tid AND NOT retired AND status = 'published'"), {"tid": tariff_id})
    ).mappings().first()
    if trow is None or not trow["is_active"]:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Тариф не найден или снят с продажи")
    clean_promo = promo_code.strip().upper() if promo_code and promo_code.strip() else None
    try:
        quote = await quote_with_l4(
            session=session,
            order_id=uuid4(),
            tariff_id=tariff_id,
            user_id=user_id,
            promo_code=clean_promo,
            is_first_purchase=await _is_first_purchase(session, user_id),
        )
    except TariffNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (InvalidPromoCodeError, PlacementTermsMissingError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    applied = clean_promo if quote.pricing_strategy == "promo_code" else None
    return QuoteResponse(
        tariff_id=tariff_id,
        gym_id=trow["gym_id"],
        list_price_kop=quote.list_price.amount_minor,
        discount_kop=quote.discount.amount_minor,
        total_kop=quote.total.amount_minor,
        gym_share_kop=quote.gym_share.amount_minor,
        platform_commission_kop=quote.platform_commission.amount_minor,
        pricing_strategy=quote.pricing_strategy,
        commission_strategy=quote.commission_strategy,
        applied_promo_code=applied,
    )


async def _order_row_to_dto(session: AsyncSession, orow: dict[str, object]) -> OrderDto:
    prow = (
        await session.execute(
            text("SELECT provider_payment_id FROM payments WHERE order_id = :oid ORDER BY created_at DESC LIMIT 1"),
            {"oid": orow["order_id"]},
        )
    ).mappings().first()
    return OrderDto(
        order_id=orow["order_id"],  # type: ignore[arg-type]
        user_id=orow["user_id"],  # type: ignore[arg-type]
        gym_id=orow["gym_id"],  # type: ignore[arg-type]
        gym_name=str(orow["gym_name"]),
        tariff_id=orow["tariff_id"],  # type: ignore[arg-type]
        tariff_title=str(orow["tariff_title"]),
        list_price_kop=int(orow["list_price_kop"]),  # type: ignore[arg-type]
        discount_kop=int(orow["discount_kop"]),  # type: ignore[arg-type]
        total_kop=int(orow["total_kop"]),  # type: ignore[arg-type]
        gym_share_kop=int(orow["gym_share_kop"]),  # type: ignore[arg-type]
        platform_commission_kop=int(orow["platform_commission_kop"]),  # type: ignore[arg-type]
        pricing_strategy=str(orow["pricing_strategy"]),
        commission_strategy=str(orow["commission_strategy"]),
        status=orow["status"],  # type: ignore[arg-type]
        idempotency_key=str(orow["idempotency_key"]),
        provider_payment_id=prow["provider_payment_id"] if prow else None,
        created_at=orow["created_at"],  # type: ignore[arg-type]
    )


@app.post("/api/v1/orders/quote", response_model=QuoteResponse, tags=["Заказы и оплата"])
async def quote_order(
    payload: QuoteRequest,
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> QuoteResponse:
    return await _compute_quote(session, payload.tariff_id, user.user_id, payload.promo_code)


@app.post("/api/v1/orders", response_model=OrderDto, status_code=201, tags=["Заказы и оплата"])
async def create_order(
    payload: OrderCreateRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> OrderDto:
    idem = (idempotency_key or str(uuid4())).strip()
    existing = (
        await session.execute(
            text(
                "SELECT o.*, g.name AS gym_name, t.title AS tariff_title "
                "FROM orders o JOIN gyms g ON g.gym_id = o.gym_id JOIN tariffs t ON t.tariff_id = o.tariff_id "
                "WHERE o.user_id = :uid AND o.idempotency_key = :ikey"
            ),
            {"uid": user.user_id, "ikey": idem},
        )
    ).mappings().first()
    if existing is not None:
        return await _order_row_to_dto(session, dict(existing))

    quote = await _compute_quote(session, payload.tariff_id, user.user_id, payload.promo_code)
    oid = uuid4()
    now = utcnow()
    await session.execute(
        text(
            "INSERT INTO orders (order_id, user_id, gym_id, tariff_id, list_price_kop, discount_kop, total_kop, "
            "gym_share_kop, platform_commission_kop, pricing_strategy, commission_strategy, status, idempotency_key, created_at) "
            "VALUES (:oid, :uid, :gid, :tid, :lp, :disc, :tot, :gs, :pc, :ps, :cs, 'pending', :ikey, :cat)"
        ),
        {
            "oid": oid, "uid": user.user_id, "gid": quote.gym_id, "tid": quote.tariff_id,
            "lp": quote.list_price_kop, "disc": quote.discount_kop, "tot": quote.total_kop,
            "gs": quote.gym_share_kop, "pc": quote.platform_commission_kop,
            "ps": quote.pricing_strategy, "cs": quote.commission_strategy,
            "ikey": idem, "cat": now,
        },
    )
    await record_domain_event(
        session,
        "order.created",
        "core_api",
        OrderCreated(
            order_id=oid,
            user_id=user.user_id,
            gym_id=quote.gym_id,
            tariff_id=quote.tariff_id,
            total=Money(amount_minor=quote.total_kop),
        ),
    )
    await session.commit()

    created = (
        await session.execute(
            text(
                "SELECT o.*, g.name AS gym_name, t.title AS tariff_title "
                "FROM orders o JOIN gyms g ON g.gym_id = o.gym_id JOIN tariffs t ON t.tariff_id = o.tariff_id "
                "WHERE o.order_id = :oid"
            ),
            {"oid": oid},
        )
    ).mappings().one()
    return await _order_row_to_dto(session, dict(created))


@app.post("/api/v1/orders/{order_id}/payments", response_model=PaymentDto, status_code=201, tags=["Заказы и оплата"])
async def create_payment(
    order_id: UUID,
    _payload: PaymentCreateRequest | None = None,
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> PaymentDto:
    orow = (
        await session.execute(text("SELECT * FROM orders WHERE order_id = :oid"), {"oid": order_id})
    ).mappings().first()
    if orow is None or orow["user_id"] != user.user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Заказ не найден")

    # Проверяем инвариант PaymentSplit (fitagg_contracts)
    split = PaymentSplit(
        order_id=order_id,
        total=Money(amount_minor=int(orow["total_kop"])),
        gym_share=Money(amount_minor=int(orow["gym_share_kop"])),
        platform_commission=Money(amount_minor=int(orow["platform_commission_kop"])),
    )

    existing = (
        await session.execute(
            text("SELECT * FROM payments WHERE order_id = :oid AND status = 'pending' ORDER BY created_at DESC LIMIT 1"),
            {"oid": order_id},
        )
    ).mappings().first()
    if existing is not None:
        return PaymentDto(**dict(existing))

    pid = uuid4()
    now = utcnow()
    conf_tok = f"yk_conf_{secrets.token_hex(8)}"
    prov_id = f"yk_{secrets.token_hex(8)}"
    await session.execute(
        text(
            "INSERT INTO payments (payment_id, order_id, amount_kop, gym_share_kop, platform_commission_kop, "
            "status, confirmation_token, provider_payment_id, created_at) "
            "VALUES (:pid, :oid, :amt, :gs, :pc, 'pending', :ctok, :prov, :cat)"
        ),
        {
            "pid": pid, "oid": order_id,
            "amt": split.total.amount_minor,
            "gs": split.gym_share.amount_minor,
            "pc": split.platform_commission.amount_minor,
            "ctok": conf_tok, "prov": prov_id, "cat": now,
        },
    )
    await session.commit()
    return PaymentDto(
        payment_id=pid, order_id=order_id, amount_kop=split.total.amount_minor,
        gym_share_kop=split.gym_share.amount_minor, platform_commission_kop=split.platform_commission.amount_minor,
        status="pending", confirmation_token=conf_tok, provider_payment_id=prov_id, created_at=now,
    )


async def _process_payment_outcome(
    session: AsyncSession,
    payment_row: dict[str, object],
    outcome: Literal["succeeded", "failed"],
    reason: str | None = None,
) -> tuple[PaymentDto, OrderDto, SubscriptionDto | None, bool]:
    """Идемпотентная обработка результата платежа (используется из /confirm и /webhooks/payments)."""
    pid: UUID = payment_row["payment_id"]  # type: ignore[assignment]
    oid: UUID = payment_row["order_id"]  # type: ignore[assignment]
    prov_id = str(payment_row["provider_payment_id"])

    log_hit = (
        await session.execute(
            text("SELECT 1 FROM payment_webhook_log WHERE provider_payment_id = :prov AND outcome = :out"),
            {"prov": prov_id, "out": outcome},
        )
    ).first()
    duplicate = log_hit is not None or (payment_row["status"] == "succeeded" and outcome == "succeeded")

    orow = (
        await session.execute(
            text(
                "SELECT o.*, g.name AS gym_name, g.address AS gym_address, t.title AS tariff_title, "
                "t.duration_days, t.visits_total "
                "FROM orders o JOIN gyms g ON g.gym_id = o.gym_id JOIN tariffs t ON t.tariff_id = o.tariff_id "
                "WHERE o.order_id = :oid FOR UPDATE"
            ),
            {"oid": oid},
        )
    ).mappings().one()

    sub_dto: SubscriptionDto | None = None
    if duplicate:
        srow = (
            await session.execute(text("SELECT * FROM subscriptions WHERE order_id = :oid"), {"oid": oid})
        ).mappings().first()
        if srow is not None:
            sub_dto = SubscriptionDto(
                subscription_id=srow["subscription_id"], order_id=srow["order_id"],
                user_id=srow["user_id"], gym_id=srow["gym_id"],
                gym_name=orow["gym_name"], gym_address=orow["gym_address"],
                tariff_title=srow["tariff_title"], status=srow["status"],
                valid_from=srow["valid_from"], valid_to=srow["valid_to"],
                visits_total=srow["visits_total"], visits_left=srow["visits_left"],
                activated_at=srow["activated_at"],
            )
        p_fresh = (await session.execute(text("SELECT * FROM payments WHERE payment_id = :pid"), {"pid": pid})).mappings().one()
        return PaymentDto(**dict(p_fresh)), await _order_row_to_dto(session, dict(orow)), sub_dto, True

    now = utcnow()
    if outcome == "failed":
        await session.execute(text("UPDATE payments SET status = 'failed' WHERE payment_id = :pid"), {"pid": pid})
        await session.execute(text("UPDATE orders SET status = 'failed' WHERE order_id = :oid"), {"oid": oid})
        await session.execute(
            text("INSERT INTO payment_webhook_log (provider_payment_id, outcome) VALUES (:prov, 'failed') ON CONFLICT DO NOTHING"),
            {"prov": prov_id},
        )
        await record_domain_event(
            session,
            "payment.failed",
            "integration_service",
            PaymentFailed(payment_id=pid, order_id=oid, reason=reason or "Отказ банка-эмитента"),
        )
        await session.execute(
            text(
                "INSERT INTO notifications (notification_id, user_id, title, body, kind, is_read, created_at) "
                "VALUES (:nid, :uid, 'Оплата не прошла', :body, 'payment', FALSE, :cat)"
            ),
            {"nid": uuid4(), "uid": orow["user_id"], "body": f"Платёж по заказу «{orow['tariff_title']}» отклонён: {reason or 'отказ банка'}.", "cat": now},
        )
    else:
        await session.execute(text("UPDATE payments SET status = 'succeeded' WHERE payment_id = :pid"), {"pid": pid})
        await session.execute(text("UPDATE orders SET status = 'paid' WHERE order_id = :oid"), {"oid": oid})
        await session.execute(
            text("INSERT INTO payment_webhook_log (provider_payment_id, outcome) VALUES (:prov, 'succeeded') ON CONFLICT DO NOTHING"),
            {"prov": prov_id},
        )

        existing_sub = (
            await session.execute(text("SELECT * FROM subscriptions WHERE order_id = :oid"), {"oid": oid})
        ).mappings().first()
        if existing_sub is None:
            sid = uuid4()
            valid_from = now.date()
            valid_to = valid_from + timedelta(days=int(orow["duration_days"]))
            await session.execute(
                text(
                    "INSERT INTO subscriptions (subscription_id, order_id, user_id, gym_id, tariff_title, status, "
                    "valid_from, valid_to, visits_total, visits_left, activated_at) "
                    "VALUES (:sid, :oid, :uid, :gid, :title, 'active', :vf, :vt, :vtot, :vl, :act)"
                ),
                {
                    "sid": sid, "oid": oid, "uid": orow["user_id"], "gid": orow["gym_id"],
                    "title": orow["tariff_title"], "vf": valid_from, "vt": valid_to,
                    "vtot": orow["visits_total"], "vl": orow["visits_total"], "act": now,
                },
            )
            sub_dto = SubscriptionDto(
                subscription_id=sid, order_id=oid, user_id=orow["user_id"], gym_id=orow["gym_id"],
                gym_name=orow["gym_name"], gym_address=orow["gym_address"],
                tariff_title=orow["tariff_title"], status="active",
                valid_from=valid_from, valid_to=valid_to,
                visits_total=orow["visits_total"], visits_left=orow["visits_total"], activated_at=now,
            )
            await record_domain_event(
                session,
                "payment.succeeded",
                "integration_service",
                PaymentSucceeded(
                    payment_id=pid,
                    order_id=oid,
                    total=Money(amount_minor=int(orow["total_kop"])),
                    gym_share=Money(amount_minor=int(orow["gym_share_kop"])),
                    platform_commission=Money(amount_minor=int(orow["platform_commission_kop"])),
                ),
            )
            await record_domain_event(
                session,
                "subscription.activated",
                "core_api",
                SubscriptionActivated(
                    subscription_id=sid,
                    order_id=oid,
                    user_id=orow["user_id"],
                    gym_id=orow["gym_id"],
                    valid_from=valid_from,
                    valid_to=valid_to,
                    visits_total=orow["visits_total"],
                ),
            )
            await session.execute(
                text(
                    "INSERT INTO notifications (notification_id, user_id, title, body, kind, is_read, created_at) "
                    "VALUES (:nid, :uid, 'Абонемент активирован', :body, 'subscription', FALSE, :cat)"
                ),
                {"nid": uuid4(), "uid": orow["user_id"], "body": f"Абонемент «{orow['tariff_title']}» в зал «{orow['gym_name']}» активен.", "cat": now},
            )

    await session.commit()
    p_fresh = (await session.execute(text("SELECT * FROM payments WHERE payment_id = :pid"), {"pid": pid})).mappings().one()
    o_fresh = (
        await session.execute(
            text(
                "SELECT o.*, g.name AS gym_name, t.title AS tariff_title "
                "FROM orders o JOIN gyms g ON g.gym_id = o.gym_id JOIN tariffs t ON t.tariff_id = o.tariff_id "
                "WHERE o.order_id = :oid"
            ),
            {"oid": oid},
        )
    ).mappings().one()
    return PaymentDto(**dict(p_fresh)), await _order_row_to_dto(session, dict(o_fresh)), sub_dto, False


@app.post("/api/v1/payments/{payment_id}/confirm", response_model=PaymentConfirmResponse, tags=["Заказы и оплата"])
async def confirm_payment(
    payment_id: UUID,
    payload: PaymentConfirmRequest,
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> PaymentConfirmResponse:
    prow = (
        await session.execute(
            text("SELECT p.*, o.user_id FROM payments p JOIN orders o ON o.order_id = p.order_id WHERE p.payment_id = :pid FOR UPDATE"),
            {"pid": payment_id},
        )
    ).mappings().first()
    if prow is None or prow["user_id"] != user.user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Платёж не найден")

    pay_dto, ord_dto, sub_dto, _ = await _process_payment_outcome(session, dict(prow), payload.outcome, payload.reason)
    return PaymentConfirmResponse(payment=pay_dto, order=ord_dto, subscription=sub_dto)


@app.post("/webhooks/payments", response_model=PaymentWebhookResponse, tags=["Интеграции"])
async def payment_webhook(
    payload: PaymentWebhookRequest,
    session: AsyncSession = Depends(get_session),
) -> PaymentWebhookResponse:
    prow = (
        await session.execute(
            text("SELECT * FROM payments WHERE provider_payment_id = :prov FOR UPDATE"),
            {"prov": payload.provider_payment_id},
        )
    ).mappings().first()
    if prow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Платёж с таким provider_payment_id не найден")

    outcome: Literal["succeeded", "failed"] = "succeeded" if payload.event == "payment.succeeded" else "failed"
    _, ord_dto, sub_dto, duplicate = await _process_payment_outcome(session, dict(prow), outcome, payload.reason)
    msg = (
        "Повторный webhook проигнорирован (идемпотентность R-04)"
        if duplicate
        else ("Оплата подтверждена, абонемент активирован" if outcome == "succeeded" else "Зафиксирован отказ банка")
    )
    return PaymentWebhookResponse(
        status="ok",
        duplicate=duplicate,
        outcome=outcome,
        order_id=ord_dto.order_id,
        subscription_id=sub_dto.subscription_id if sub_dto else None,
        message=msg,
    )


def _dated_subscription(row: Mapping[str, Any]) -> dict[str, Any]:
    data: dict[str, Any] = dict(row)
    if data["status"] == "active" and data["valid_to"] < utcnow().date():
        data["status"] = "expired"
    return data


@app.get("/api/v1/subscriptions/my", response_model=list[SubscriptionDto], tags=["Заказы и оплата"])
@app.get("/api/v1/subscriptions", response_model=list[SubscriptionDto], tags=["Заказы и оплата"])
async def get_my_subscriptions(
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[SubscriptionDto]:
    rows = (
        await session.execute(
            text(
                "SELECT s.*, g.name AS gym_name, g.address AS gym_address "
                "FROM subscriptions s JOIN gyms g ON g.gym_id = s.gym_id "
                "WHERE s.user_id = :uid AND NOT g.retired ORDER BY s.activated_at DESC"
            ),
            {"uid": user.user_id},
        )
    ).mappings().all()
    return [SubscriptionDto(**_dated_subscription(r)) for r in rows]


@app.get("/api/v1/orders/my", response_model=list[OrderDto], tags=["Заказы и оплата"])
async def get_my_orders(
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[OrderDto]:
    rows = (
        await session.execute(
            text(
                "SELECT o.*, g.name AS gym_name, t.title AS tariff_title "
                "FROM orders o JOIN gyms g ON g.gym_id = o.gym_id JOIN tariffs t ON t.tariff_id = o.tariff_id "
                "WHERE o.user_id = :uid ORDER BY o.created_at DESC"
            ),
            {"uid": user.user_id},
        )
    ).mappings().all()
    return [await _order_row_to_dto(session, dict(r)) for r in rows]


@app.get("/api/v1/notifications/my", response_model=list[NotificationDto], tags=["Уведомления"])
async def get_my_notifications(
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[NotificationDto]:
    rows = (
        await session.execute(
            text("SELECT * FROM notifications WHERE user_id = :uid ORDER BY created_at DESC"),
            {"uid": user.user_id},
        )
    ).mappings().all()
    return [NotificationDto(**dict(r)) for r in rows]


@app.post("/api/v1/notifications/read-all", tags=["Уведомления"])
async def mark_notifications_read(
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, int]:
    res = await session.execute(
        text("UPDATE notifications SET is_read = TRUE WHERE user_id = :uid AND is_read = FALSE"),
        {"uid": user.user_id},
    )
    await session.commit()
    return {"updated": int(res.rowcount or 0)}


# ---------------------------------------------------------------------------
# Контур допуска и QR-пропуска (Redis EX 60 + iot_occupancy_service + MQTT)
# ---------------------------------------------------------------------------


@app.post("/api/v1/access/passes", response_model=AccessPassDto, status_code=201, tags=["Загруженность и допуск"])
async def issue_access_pass(
    payload: AccessPassRequest,
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> AccessPassDto:
    started = time.perf_counter()
    srow = (
        await session.execute(
            text(
                "SELECT s.*, g.name AS gym_name FROM subscriptions s JOIN gyms g ON g.gym_id = s.gym_id "
                "WHERE s.subscription_id = :sid"
            ),
            {"sid": payload.subscription_id},
        )
    ).mappings().first()
    if srow is None or srow["user_id"] != user.user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Абонемент не найден")
    if srow["status"] != "active" or srow["valid_to"] < utcnow().date():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Абонемент не активен или истёк")
    if srow["visits_left"] is not None and int(srow["visits_left"]) <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Посещения по абонементу исчерпаны")

    now = utcnow()
    ttl = settings.qr_ttl_seconds
    expires_at = now + timedelta(seconds=ttl)
    pass_token = f"QRPASS-{secrets.token_hex(12).upper()}"

    redis = get_redis()
    pass_payload = json.dumps(
        {
            "subscription_id": str(srow["subscription_id"]),
            "gym_id": str(srow["gym_id"]),
            "user_id": str(user.user_id),
            "issued_at": now.isoformat(),
            "expires_at": expires_at.isoformat(),
        }
    )
    await redis.set(f"pass:active:{pass_token}", pass_payload, ex=ttl)
    await redis.set(
        f"pass:meta:{pass_token}",
        json.dumps({"issued_at": now.isoformat(), "gym_id": str(srow["gym_id"]), "used_at": None}),
        ex=86400,
    )
    QR_ISSUE_DURATION.observe(time.perf_counter() - started)

    return AccessPassDto(
        pass_token=pass_token,
        subscription_id=srow["subscription_id"],
        gym_id=srow["gym_id"],
        gym_name=srow["gym_name"],
        user_id=user.user_id,
        ttl_seconds=ttl,
        expires_at=expires_at,
        issued_at=now,
    )


@app.post("/api/v1/access/marks", response_model=AccessMarkResult, tags=["Загруженность и допуск"])
async def mark_access(
    payload: AdminAccessMarkRequest,
    x_simulate_rate_limit: str | None = Header(default=None, alias="X-Simulate-Rate-Limit"),
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> AccessMarkResult | JSONResponse:
    if x_simulate_rate_limit == "1":
        err = RateLimitedError(error="rate_limited", retry_after=5)
        return JSONResponse(status_code=429, content=err.model_dump(), headers={"Retry-After": str(err.retry_after)})

    _ensure_gym_staff_or_operator(user, payload.gym_id)

    # Проверка идемпотентности (R-08: повторная отправка из офлайн-очереди не дублирует визит)
    dup = (
        await session.execute(
            text("SELECT visit_event_id, decision, direction, reason FROM access_events WHERE gym_id = :gid AND idempotency_key = :ikey"),
            {"gid": payload.gym_id, "ikey": payload.idempotency_key},
        )
    ).mappings().first()
    if dup is not None:
        return AccessMarkResult(
            decision=dup["decision"],
            direction=Direction(dup["direction"]),
            reason=dup["reason"],
            visit_event_id=dup["visit_event_id"] if dup["decision"] == "ALLOWED" else None,
        )

    now = utcnow()
    today = now.date()
    redis = get_redis()
    deny_reason: str | None = None
    sub_row: dict[str, object] | None = None
    visitor_uid: UUID = UUID(int=0)
    visitor_name = "Неизвестный пропуск"

    if payload.method is MarkMethod.SCAN:
        assert payload.pass_token is not None
        raw_pass = await redis.getdel(f"pass:active:{payload.pass_token}")
        if raw_pass is None:
            meta_raw = await redis.get(f"pass:meta:{payload.pass_token}")
            if meta_raw is None:
                deny_reason = "QR-пропуск не найден в системе"
            else:
                meta = json.loads(meta_raw)
                if meta.get("used_at") is not None:
                    deny_reason = "Вход запрещён: одноразовый QR-код уже использован"
                else:
                    deny_reason = "Вход запрещён: срок действия кода истёк (60 с)"
        else:
            pdata = json.loads(raw_pass)
            visitor_uid = UUID(pdata["user_id"])
            sub_id = UUID(pdata["subscription_id"])
            pass_gym_id = UUID(pdata["gym_id"])
            await redis.set(
                f"pass:meta:{payload.pass_token}",
                json.dumps({"issued_at": pdata.get("issued_at"), "gym_id": str(pass_gym_id), "used_at": now.isoformat()}),
                ex=86400,
            )
            if pass_gym_id != payload.gym_id:
                deny_reason = "QR-пропуск выдан для другого зала"
            else:
                urow = (await session.execute(text("SELECT user_id, full_name FROM users WHERE user_id = :uid"), {"uid": visitor_uid})).mappings().first()
                srow = (await session.execute(text("SELECT * FROM subscriptions WHERE subscription_id = :sid FOR UPDATE"), {"sid": sub_id})).mappings().first()
                if urow:
                    visitor_name = urow["full_name"]
                if srow is None or urow is None:
                    deny_reason = "Абонемент клиента не найден"
                else:
                    sub_row = dict(srow)
                    if srow["status"] != "active" or srow["valid_to"] < today:
                        deny_reason = "Абонемент не активен или истёк"
                    elif payload.direction is Direction.IN and srow["visits_left"] is not None and int(srow["visits_left"]) <= 0:
                        deny_reason = "Закончились посещения по абонементу"
    else:
        assert payload.user_id is not None
        visitor_uid = payload.user_id
        urow = (await session.execute(text("SELECT user_id, full_name FROM users WHERE user_id = :uid"), {"uid": visitor_uid})).mappings().first()
        if urow is None:
            deny_reason = "Клиент не найден"
        else:
            visitor_name = urow["full_name"]
            srow = (
                await session.execute(
                    text(
                        "SELECT * FROM subscriptions WHERE user_id = :uid AND gym_id = :gid "
                        "ORDER BY (status = 'active') DESC, valid_to DESC LIMIT 1 FOR UPDATE"
                    ),
                    {"uid": visitor_uid, "gid": payload.gym_id},
                )
            ).mappings().first()
            sub_row = dict(srow) if srow else None
            if payload.direction is Direction.IN:
                if sub_row is None or sub_row["status"] != "active" or sub_row["valid_to"] < today:  # type: ignore[operator]
                    deny_reason = "У клиента нет активного абонемента в этот зал"
                elif sub_row["visits_left"] is not None and int(sub_row["visits_left"]) <= 0:  # type: ignore[arg-type]
                    deny_reason = "Закончились посещения по абонементу"

    source = AccessSource.ADMIN_SCANNER if payload.method is MarkMethod.SCAN else AccessSource.MANUAL
    visit_event_id = uuid4()

    if deny_reason is not None:
        await session.execute(
            text(
                "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id, "
                "direction, source, decision, reason, note, idempotency_key, occurred_at) "
                "VALUES (:veid, :gid, :uid, :uname, :sid, :dir, :src, 'DENIED', :reason, :note, :ikey, :occ)"
            ),
            {
                "veid": visit_event_id, "gid": payload.gym_id, "uid": visitor_uid, "uname": visitor_name,
                "sid": sub_row["subscription_id"] if sub_row else None,
                "dir": payload.direction.value, "src": source.value,
                "reason": deny_reason, "note": payload.note, "ikey": payload.idempotency_key, "occ": now,
            },
        )
        await session.commit()
        return AccessMarkResult(decision="DENIED", direction=payload.direction, reason=deny_reason, visit_event_id=None)

    sub_id_val = sub_row["subscription_id"] if sub_row else None
    if payload.direction is Direction.IN and sub_row is not None and sub_row["visits_left"] is not None:
        await session.execute(
            text("UPDATE subscriptions SET visits_left = GREATEST(visits_left - 1, 0) WHERE subscription_id = :sid"),
            {"sid": sub_id_val},
        )

    await session.execute(
        text(
            "INSERT INTO access_events (visit_event_id, gym_id, user_id, user_name, subscription_id, "
            "direction, source, decision, reason, note, idempotency_key, occurred_at) "
            "VALUES (:veid, :gid, :uid, :uname, :sid, :dir, :src, 'ALLOWED', NULL, :note, :ikey, :occ)"
        ),
        {
            "veid": visit_event_id, "gid": payload.gym_id, "uid": visitor_uid, "uname": visitor_name,
            "sid": sub_id_val, "dir": payload.direction.value, "src": source.value,
            "note": payload.note, "ikey": payload.idempotency_key, "occ": now,
        },
    )
    await record_domain_event(
        session,
        "access.passed",
        "iot_service",
        AccessPassed(
            visit_event_id=visit_event_id,
            gym_id=payload.gym_id,
            user_id=visitor_uid,
            subscription_id=sub_id_val,  # type: ignore[arg-type]
            direction=payload.direction,
            source=source,
            occurred_at=now,
        ),
    )

    grow = (await session.execute(text("SELECT name FROM gyms WHERE gym_id = :gid"), {"gid": payload.gym_id})).mappings().one()
    dir_label = "Вход в зал" if payload.direction is Direction.IN else "Выход из зала"
    await session.execute(
        text(
            "INSERT INTO notifications (notification_id, user_id, title, body, kind, is_read, created_at) "
            "VALUES (:nid, :uid, :title, :body, 'access', FALSE, :cat)"
        ),
        {"nid": uuid4(), "uid": visitor_uid, "title": dir_label, "body": f"{dir_label} «{grow['name']}» зафиксирован.", "cat": now},
    )
    await recalculate_occupancy_with_l4(session, redis, payload.gym_id)
    await session.commit()

    return AccessMarkResult(
        decision="ALLOWED",
        direction=payload.direction,
        reason=f"{dir_label} разрешён ({visitor_name})",
        visit_event_id=visit_event_id,
    )


@app.post("/api/v1/iot/turnstile/simulate", response_model=TurnstileSimulateResponse, tags=["Загруженность и допуск"])
async def simulate_turnstile_mqtt(
    payload: TurnstileSimulateRequest,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
) -> TurnstileSimulateResponse:
    _ensure_gym_staff_or_operator(user, payload.gym_id)
    res = await mqtt_bridge.publish_and_wait(payload.gym_id, payload.user_id, payload.direction)
    return TurnstileSimulateResponse(
        event_id=UUID(str(res["event_id"])),
        topic=str(res["topic"]),
        command_topic=str(res["command_topic"]),
        decision=res["decision"],  # type: ignore[arg-type]
        direction=Direction(str(res["direction"])),
        reason=res["reason"],  # type: ignore[arg-type]
        occupancy_index=res["occupancy_index"],  # type: ignore[arg-type]
    )


@app.get("/api/v1/gyms/{gym_id}/clients", response_model=list[GymClientSearchItemDto], tags=["Загруженность и допуск"])
async def search_gym_clients(
    gym_id: UUID,
    query: str | None = Query(default=None),
    phone: str | None = Query(default=None),
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> list[GymClientSearchItemDto]:
    _ensure_gym_staff_or_operator(user, gym_id)
    q = (query or phone or "").strip().lower()
    rows = (
        await session.execute(
            text(
                "SELECT u.user_id, u.full_name, u.phone, "
                "s.subscription_id, s.tariff_title, CASE WHEN s.status = 'active' AND s.valid_to < CURRENT_DATE THEN 'expired' ELSE s.status END AS subscription_status, s.visits_left, s.valid_to "
                "FROM users u "
                "JOIN LATERAL ("
                "  SELECT * FROM subscriptions sub WHERE sub.user_id = u.user_id AND sub.gym_id = :gid "
                "  ORDER BY (sub.status = 'active') DESC, sub.valid_to DESC LIMIT 1"
                ") s ON TRUE "
                "WHERE u.role = 'client' "
                "ORDER BY (s.status = 'active') DESC NULLS LAST, u.full_name ASC"
            ),
            {"gid": gym_id},
        )
    ).mappings().all()

    out: list[GymClientSearchItemDto] = []
    for r in rows:
        if q and q not in r["full_name"].lower() and q not in r["phone"].lower():
            continue
        out.append(GymClientSearchItemDto(**dict(r)))
    return out


@app.get("/api/v1/gyms/{gym_id}/access-events", response_model=list[AccessEventDto], tags=["Загруженность и допуск"])
async def list_gym_access_events(
    gym_id: UUID,
    limit: int = Query(default=40, ge=1, le=200),
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> list[AccessEventDto]:
    _ensure_gym_staff_or_operator(user, gym_id)
    rows = (
        await session.execute(
            text(
                "SELECT visit_event_id, gym_id, user_id, user_name, subscription_id, "
                "direction, source, decision, reason, note, occurred_at "
                "FROM access_events WHERE gym_id = :gid ORDER BY occurred_at DESC LIMIT :lim"
            ),
            {"gid": gym_id, "lim": limit},
        )
    ).mappings().all()
    return [AccessEventDto(**dict(r)) for r in rows]


# ---------------------------------------------------------------------------
# Кабинет зала и тарифы (Ф6)
# ---------------------------------------------------------------------------


async def _add_audit(session: AsyncSession, gym_id: UUID, actor: UserProfile, action: str, details: str) -> None:
    await session.execute(
        text(
            "INSERT INTO audit_log (log_id, gym_id, actor_user_id, actor_name, actor_role, action, details, created_at) "
            "VALUES (:lid, :gid, :uid, :uname, :urole, :act, :det, :cat)"
        ),
        {"lid": uuid4(), "gid": gym_id, "uid": actor.user_id, "uname": actor.full_name, "urole": actor.role, "act": action, "det": details, "cat": utcnow()},
    )


async def _notify_client(session: AsyncSession, uid: UUID, kind: str, title: str, body: str) -> None:
    await session.execute(text("""
        INSERT INTO notifications (notification_id, user_id, kind, title, body, is_read, created_at)
        VALUES (:nid, :uid, :kind, :title, :body, FALSE, NOW())
    """), {"nid": uuid4(), "uid": uid, "kind": kind, "title": title, "body": body})


@app.get("/api/v1/gyms/{gym_id}/subscriptions", tags=["Кабинет зала"])
async def gym_subscriptions(
    gym_id: UUID,
    user: UserProfile = Depends(require_roles("gym_admin")),
    session: AsyncSession = Depends(get_session),
) -> list[ManagedSubscriptionDto]:
    _ensure_gym_staff_or_operator(user, gym_id)
    rows = (await session.execute(text("""
        SELECT s.*, g.name AS gym_name, g.address AS gym_address, u.full_name, u.phone
        FROM subscriptions s JOIN users u USING (user_id) JOIN gyms g USING (gym_id)
        WHERE s.gym_id = :gid ORDER BY s.activated_at DESC
    """), {"gid": gym_id})).mappings()
    return [ManagedSubscriptionDto(**_dated_subscription(row)) for row in rows]


@app.patch("/api/v1/gyms/{gym_id}/subscriptions/{subscription_id}", tags=["Кабинет зала"])
async def change_gym_subscription(
    gym_id: UUID, subscription_id: UUID, payload: SubscriptionChange,
    user: UserProfile = Depends(require_roles("gym_admin")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, str]:
    _ensure_gym_staff_or_operator(user, gym_id)
    reason = payload.reason.strip()
    if len(reason) < 3:
        raise HTTPException(400, "Укажите причину изменения")
    row = (await session.execute(text("""
        SELECT s.*, g.name AS gym_name FROM subscriptions s JOIN gyms g USING (gym_id)
        WHERE s.subscription_id = :sid AND s.gym_id = :gid FOR UPDATE OF s
    """), {"sid": subscription_id, "gid": gym_id})).mappings().first()
    if not row:
        raise HTTPException(404, "Абонемент в этом зале не найден")
    if payload.action == "delete":
        if row["status"] == "refunded" or row["valid_to"] != payload.expected_valid_to:
            raise HTTPException(409, "Абонемент уже изменён или оформлен возврат. Обновите список.")
        await session.execute(
            text("UPDATE access_events SET subscription_id = NULL WHERE subscription_id = :sid"),
            {"sid": subscription_id},
        )
        await session.execute(text("DELETE FROM subscriptions WHERE subscription_id = :sid"), {"sid": subscription_id})
        action = "subscription_deleted"
        title = "Абонемент удалён"
    elif row["status"] not in ("active", "expired") or row["valid_to"] != payload.expected_valid_to:
        raise HTTPException(409, "Абонемент уже изменён или закрыт. Обновите список.")
    elif payload.action == "extend":
        if not payload.days:
            raise HTTPException(400, "Укажите срок продления")
        if row["visits_left"] is None and payload.extra_visits:
            raise HTTPException(400, "У безлимитного тарифа нет счётчика посещений")
        if row["visits_left"] == 0 and not payload.extra_visits:
            raise HTTPException(400, "Посещения закончились. Добавьте посещения при продлении.")
        today = utcnow().date()
        until = max(row["valid_to"], today - timedelta(days=1)) + timedelta(days=payload.days)
        await session.execute(text("""
            UPDATE subscriptions SET valid_to = :until, status = 'active',
                visits_total = visits_total + :extra, visits_left = visits_left + :extra
            WHERE subscription_id = :sid
        """), {"sid": subscription_id, "until": until, "extra": payload.extra_visits})
        action = "subscription_extended"
        title = f"Абонемент продлён до {until:%d.%m.%Y}"
        if payload.extra_visits:
            title += f" · добавлено посещений: {payload.extra_visits}"
    else:
        await session.execute(text("UPDATE subscriptions SET status = 'cancelled' WHERE subscription_id = :sid"),
                              {"sid": subscription_id})
        action = "subscription_cancelled"
        title = "Абонемент отменён"
    body = f"{row['gym_name']} · {row['tariff_title']}. Причина: {reason}"
    await _add_audit(session, gym_id, user, action, f"{title} · {subscription_id} · {body}")
    await _notify_client(session, row["user_id"], "subscription", title, body)
    await session.commit()
    return {"message": title}


@app.get("/api/v1/gyms/{gym_id}/visitors", tags=["Загруженность и допуск"])
async def gym_visitors(
    gym_id: UUID,
    user: UserProfile = Depends(require_roles("gym_admin")),
    session: AsyncSession = Depends(get_session),
) -> list[GymVisitorDto]:
    _ensure_gym_staff_or_operator(user, gym_id)
    # Показываем людей по последней успешной отметке, а не сглаженную оценку.
    # Окно совпадает с OccupancyService: после закрытия, не более 16 ч.
    now = utcnow()
    gym = (await session.execute(text("SELECT closing_time, occupancy_strategy FROM gyms WHERE gym_id = :gid"),
                                 {"gid": gym_id})).mappings().one()
    hour, minute = map(int, gym["closing_time"].split(":"))
    closing = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if closing > now:
        closing -= timedelta(days=1)
    hours = 3 if gym["occupancy_strategy"].endswith("visit_timeout") else 16
    since = max(closing, now - timedelta(hours=hours))
    rows = (await session.execute(text("""
        WITH latest AS (
            SELECT DISTINCT ON (user_id) user_id, user_name, subscription_id, occurred_at, direction, source
            FROM access_events
            WHERE gym_id = :gid AND decision = 'ALLOWED' AND occurred_at BETWEEN :since AND :now
            ORDER BY user_id, occurred_at DESC, visit_event_id DESC
        )
        SELECT e.user_id, COALESCE(u.full_name, e.user_name) AS full_name, u.phone,
               e.occurred_at AS entered_at, e.source,
               COALESCE(
                   s.tariff_title,
                   (SELECT t.title FROM tariffs t WHERE t.gym_id = :gid AND t.is_active ORDER BY t.price_kop ASC LIMIT 1)
               ) AS tariff_title
        FROM latest e LEFT JOIN users u ON u.user_id = e.user_id
        LEFT JOIN subscriptions s ON s.subscription_id = e.subscription_id AND s.gym_id = :gid
        WHERE e.direction = 'IN' ORDER BY e.occurred_at DESC
    """), {"gid": gym_id, "since": since, "now": now})).mappings()
    return [GymVisitorDto(**dict(row)) for row in rows]


@app.post("/api/v1/gyms", response_model=GymDetailDto, status_code=201, tags=["Кабинет зала"])
async def create_gym(
    payload: GymCreateRequest,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> GymDetailDto:
    gid = uuid4()
    pid = uuid4()
    await session.execute(
        text("INSERT INTO partners (partner_id, name, inn) VALUES (:pid, :name, '7799001122')"),
        {"pid": pid, "name": f"Партнёр «{payload.name.strip()}»"},
    )
    await session.execute(
        text(
            "INSERT INTO gyms (gym_id, partner_id, name, description, address, lat, lon, location, "
            "phone, capacity, access_mode, occupancy_strategy, connected_since, status, "
            "opening_time, closing_time, amenities, photos) "
            "VALUES (:gid, :pid, :name, :desc, :addr, :lat, :lon, "
            "ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, "
            ":phone, :cap, :amode, :ostr, :csince, 'draft', :ot, :ct, CAST(:amens AS jsonb), CAST(:photos AS jsonb))"
        ),
        {
            "gid": gid, "pid": pid, "name": payload.name.strip(), "desc": payload.description.strip(),
            "addr": payload.address.strip(), "lat": payload.lat, "lon": payload.lon, "phone": payload.phone.strip(),
            "cap": payload.capacity, "amode": payload.access_mode, "ostr": payload.occupancy_strategy,
            "csince": utcnow() - timedelta(days=30), "ot": payload.opening_time, "ct": payload.closing_time,
            "amens": json.dumps(payload.amenities, ensure_ascii=False),
            "photos": json.dumps(payload.photos or ["/api/v1/media/gym-1.svg"], ensure_ascii=False),
        },
    )
    for slug in payload.activities:
        await session.execute(
            text("INSERT INTO gym_activity_types (gym_id, activity_slug) VALUES (:gid, :slug) ON CONFLICT DO NOTHING"),
            {"gid": gid, "slug": slug},
        )
    terms = PlacementTerms(gym_id=gid, model=PlacementModel.COMMISSION, commission_rate=Decimal("0.15"))
    await validate_terms_via_l4(terms)
    await session.execute(
        text(
            "INSERT INTO placement_terms (gym_id, model, commission_rate, minimum_fee_kop, monthly_fee_kop, valid_from) "
            "VALUES (:gid, 'COMMISSION', 0.15, 0, 0, :vf)"
        ),
        {"gid": gid, "vf": utcnow().date()},
    )
    for sl in payload.schedule:
        await session.execute(
            text(
                "INSERT INTO schedule_slots (slot_id, gym_id, title, coach_name, day_of_week, start_time, end_time, activity_slug, capacity) "
                "VALUES (:sid, :gid, :title, :coach, :dow, :st, :et, :act, :cap)"
            ),
            {"sid": uuid4(), "gid": gid, "title": sl.title, "coach": sl.coach_name, "dow": sl.day_of_week, "st": sl.start_time, "et": sl.end_time, "act": sl.activity_slug, "cap": sl.capacity},
        )
    if user.role == "gym_admin":
        await session.execute(
            text("INSERT INTO user_gyms (user_id, gym_id) VALUES (:uid, :gid) ON CONFLICT DO NOTHING"),
            {"uid": user.user_id, "gid": gid},
        )
    await _add_audit(session, gid, user, "gym_created", f"Создан зал «{payload.name.strip()}»")
    await recalculate_occupancy_with_l4(session, get_redis(), gid)
    await session.commit()
    return await _build_gym_detail(session, gid, include_unapproved_reviews=True)


@app.put("/api/v1/gyms/{gym_id}", response_model=GymDetailDto, tags=["Кабинет зала"])
async def update_gym(
    gym_id: UUID,
    payload: GymUpdateRequest,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> GymDetailDto:
    _ensure_gym_staff_or_operator(user, gym_id)
    grow = (await session.execute(text("SELECT * FROM gyms WHERE gym_id = :gid"), {"gid": gym_id})).mappings().first()
    if grow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")

    new_lat = payload.lat if payload.lat is not None else grow["lat"]
    new_lon = payload.lon if payload.lon is not None else grow["lon"]
    await session.execute(
        text(
            "UPDATE gyms SET "
            "name = :name, description = :desc, address = :addr, lat = :lat, lon = :lon, "
            "location = ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography, "
            "phone = :phone, capacity = :cap, access_mode = :amode, occupancy_strategy = :ostr, "
            "opening_time = :ot, closing_time = :ct, amenities = CAST(:amens AS jsonb), photos = CAST(:photos AS jsonb) "
            "WHERE gym_id = :gid"
        ),
        {
            "gid": gym_id,
            "name": payload.name.strip() if payload.name is not None else grow["name"],
            "desc": payload.description.strip() if payload.description is not None else grow["description"],
            "addr": payload.address.strip() if payload.address is not None else grow["address"],
            "lat": new_lat, "lon": new_lon,
            "phone": payload.phone.strip() if payload.phone is not None else grow["phone"],
            "cap": payload.capacity if payload.capacity is not None else grow["capacity"],
            "amode": payload.access_mode if payload.access_mode is not None else grow["access_mode"],
            "ostr": payload.occupancy_strategy if payload.occupancy_strategy is not None else grow["occupancy_strategy"],
            "ot": payload.opening_time if payload.opening_time is not None else grow["opening_time"],
            "ct": payload.closing_time if payload.closing_time is not None else grow["closing_time"],
            "amens": json.dumps(payload.amenities if payload.amenities is not None else grow["amenities"], ensure_ascii=False),
            "photos": json.dumps(payload.photos if payload.photos is not None else grow["photos"], ensure_ascii=False),
        },
    )
    if payload.activities is not None:
        await session.execute(text("DELETE FROM gym_activity_types WHERE gym_id = :gid"), {"gid": gym_id})
        for slug in payload.activities:
            await session.execute(
                text("INSERT INTO gym_activity_types (gym_id, activity_slug) VALUES (:gid, :slug) ON CONFLICT DO NOTHING"),
                {"gid": gym_id, "slug": slug},
            )
    if payload.schedule is not None:
        await session.execute(text("DELETE FROM schedule_slots WHERE gym_id = :gid"), {"gid": gym_id})
        for sl in payload.schedule:
            await session.execute(
                text(
                    "INSERT INTO schedule_slots (slot_id, gym_id, title, coach_name, day_of_week, start_time, end_time, activity_slug, capacity) "
                    "VALUES (:sid, :gid, :title, :coach, :dow, :st, :et, :act, :cap)"
                ),
                {"sid": uuid4(), "gid": gym_id, "title": sl.title, "coach": sl.coach_name, "dow": sl.day_of_week, "st": sl.start_time, "et": sl.end_time, "act": sl.activity_slug, "cap": sl.capacity},
            )
    await _add_audit(session, gym_id, user, "gym_updated", "Обновлены параметры карточки зала")
    await recalculate_occupancy_with_l4(session, get_redis(), gym_id)
    await session.commit()
    return await _build_gym_detail(session, gym_id, include_unapproved_reviews=True)


@app.post("/api/v1/gyms/{gym_id}/tariffs", response_model=TariffDto, status_code=201, tags=["Кабинет зала"])
async def create_tariff(
    gym_id: UUID,
    payload: TariffCreateRequest,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> TariffDto:
    _ensure_gym_staff_or_operator(user, gym_id)
    tid = uuid4()
    tariff_domain = SubscriptionTariff(
        tariff_id=tid,
        gym_id=gym_id,
        title=payload.title.strip(),
        list_price=Money(amount_minor=payload.price_kop),
        duration_days=payload.duration_days,
        visits_total=payload.visits_total,
    )
    try:
        await validate_tariff_via_l4(session, tariff_domain)
    except PlacementTermsMissingError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await session.execute(
        text(
            "INSERT INTO tariffs (tariff_id, gym_id, title, description, price_kop, duration_days, visits_total, is_active) "
            "VALUES (:tid, :gid, :title, :desc, :price, :days, :visits, TRUE)"
        ),
        {
            "tid": tid, "gid": gym_id, "title": tariff_domain.title,
            "desc": payload.description.strip() if payload.description else None,
            "price": payload.price_kop, "days": payload.duration_days, "visits": payload.visits_total,
        },
    )
    await _add_audit(session, gym_id, user, "tariff_created", f"Добавлен тариф «{tariff_domain.title}» ({payload.price_kop // 100} ₽)")
    await session.commit()
    return TariffDto(
        tariff_id=tid, gym_id=gym_id, title=tariff_domain.title,
        description=payload.description, price_kop=payload.price_kop,
        duration_days=payload.duration_days, visits_total=payload.visits_total, is_active=True,
    )


@app.patch("/api/v1/tariffs/{tariff_id}", response_model=TariffDto, tags=["Кабинет зала"])
async def update_tariff(
    tariff_id: UUID,
    payload: TariffUpdateRequest,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> TariffDto:
    trow = (await session.execute(text("SELECT * FROM tariffs WHERE tariff_id = :tid"), {"tid": tariff_id})).mappings().first()
    if trow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Тариф не найден")
    _ensure_gym_staff_or_operator(user, trow["gym_id"])

    new_title = payload.title.strip() if payload.title is not None else trow["title"]
    new_desc = payload.description.strip() if payload.description is not None else trow["description"]
    new_price = payload.price_kop if payload.price_kop is not None else int(trow["price_kop"])
    new_days = payload.duration_days if payload.duration_days is not None else int(trow["duration_days"])
    new_visits = payload.visits_total if "visits_total" in payload.model_fields_set else trow["visits_total"]
    new_active = payload.is_active if payload.is_active is not None else bool(trow["is_active"])

    tariff_domain = SubscriptionTariff(
        tariff_id=tariff_id, gym_id=trow["gym_id"], title=new_title,
        list_price=Money(amount_minor=new_price), duration_days=new_days, visits_total=new_visits,
    )
    await validate_tariff_via_l4(session, tariff_domain)
    await session.execute(
        text(
            "UPDATE tariffs SET title = :title, description = :desc, price_kop = :price, "
            "duration_days = :days, visits_total = :visits, is_active = :act WHERE tariff_id = :tid"
        ),
        {"tid": tariff_id, "title": new_title, "desc": new_desc, "price": new_price, "days": new_days, "visits": new_visits, "act": new_active},
    )
    await _add_audit(session, trow["gym_id"], user, "tariff_updated", f"Тариф «{new_title}»: {new_price // 100} ₽")
    await session.commit()
    return TariffDto(
        tariff_id=tariff_id, gym_id=trow["gym_id"], title=new_title, description=new_desc,
        price_kop=new_price, duration_days=new_days, visits_total=new_visits, is_active=new_active,
    )


@app.post("/api/v1/gyms/{gym_id}/submit", response_model=GymDetailDto, tags=["Кабинет зала"])
async def submit_gym_for_moderation(
    gym_id: UUID,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> GymDetailDto:
    _ensure_gym_staff_or_operator(user, gym_id)
    active_tariffs = (
        await session.execute(text("SELECT COUNT(*) FROM tariffs WHERE gym_id = :gid AND is_active = TRUE"), {"gid": gym_id})
    ).scalar_one()
    if int(active_tariffs) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Добавьте хотя бы один активный тариф перед отправкой")
    await session.execute(
        text("UPDATE gyms SET status = 'moderation', moderation_comment = 'Направлено на проверку оператору платформы.' WHERE gym_id = :gid"),
        {"gid": gym_id},
    )
    await _add_audit(session, gym_id, user, "gym_submitted", "Карточка зала отправлена на модерацию")
    await session.commit()
    return await _build_gym_detail(session, gym_id, include_unapproved_reviews=True)


@app.get("/api/v1/gyms/{gym_id}/audit-log", response_model=list[AuditLogDto], tags=["Кабинет зала"])
async def get_gym_audit_log(
    gym_id: UUID,
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> list[AuditLogDto]:
    if user.role == "gym_admin":
        _ensure_gym_staff_or_operator(user, gym_id)
    rows = (
        await session.execute(text("SELECT * FROM audit_log WHERE gym_id = :gid ORDER BY created_at DESC LIMIT 50"), {"gid": gym_id})
    ).mappings().all()
    return [AuditLogDto(**dict(r)) for r in rows]


# ---------------------------------------------------------------------------
# Модерация, условия, поддержка, отчётность и контроль качества (L4)
# ---------------------------------------------------------------------------


@app.get("/api/v1/moderation/gyms", response_model=list[GymDetailDto], tags=["Модерация и поддержка"])
async def moderation_list_gyms(
    status_filter: str = Query(default="all", alias="status"),
    _user: UserProfile = Depends(require_roles("platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> list[GymDetailDto]:
    sql = "SELECT gym_id FROM gyms WHERE NOT retired"
    params: dict[str, object] = {}
    if status_filter != "all":
        sql += " AND status = :st"
        params["st"] = status_filter
    sql += " ORDER BY (status = 'moderation') DESC, name ASC"
    gids = [r[0] for r in (await session.execute(text(sql), params)).all()]
    return [await _build_gym_detail(session, gid, include_unapproved_reviews=True) for gid in gids]


@app.post("/api/v1/moderation/gyms/{gym_id}/verdict", response_model=GymDetailDto, tags=["Модерация и поддержка"])
@app.post("/api/v1/operator/gyms/{gym_id}/approve", response_model=GymDetailDto, tags=["Модерация и поддержка"])
async def moderation_gym_verdict(
    gym_id: UUID,
    payload: ModerationVerdictRequest | None = None,
    user: UserProfile = Depends(require_roles("platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> GymDetailDto:
    action = payload.action if payload else "approve"
    comment = payload.comment if payload else None
    new_status = "published" if action == "approve" else ("blocked" if action == "block" else "draft")
    res = await session.execute(
        text("UPDATE gyms SET status = :st, moderation_comment = :comm WHERE gym_id = :gid"),
        {"gid": gym_id, "st": new_status, "comm": comment},
    )
    if (res.rowcount or 0) == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")
    await _add_audit(session, gym_id, user, f"gym_{new_status}", f"Вердикт модератора: {new_status}")
    await session.commit()
    return await _build_gym_detail(session, gym_id, include_unapproved_reviews=True)


@app.get("/api/v1/moderation/reviews", response_model=list[ReviewDto], tags=["Модерация и поддержка"])
async def moderation_list_reviews(
    status_filter: str = Query(default="all", alias="status"),
    _user: UserProfile = Depends(require_roles("platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> list[ReviewDto]:
    sql = "SELECT r.*, g.name AS gym_name FROM reviews r JOIN gyms g ON g.gym_id = r.gym_id WHERE NOT g.retired"
    params: dict[str, object] = {}
    if status_filter != "all":
        sql += " AND r.status = :st"
        params["st"] = status_filter
    sql += " ORDER BY (r.status = 'pending') DESC, r.created_at DESC"
    rows = (await session.execute(text(sql), params)).mappings().all()
    return [ReviewDto(**dict(r)) for r in rows]


@app.post("/api/v1/moderation/reviews/{review_id}/verdict", response_model=ReviewDto, tags=["Модерация и поддержка"])
async def moderation_review_verdict(
    review_id: UUID,
    payload: ModerationVerdictRequest,
    user: UserProfile = Depends(require_roles("platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> ReviewDto:
    new_status = "approved" if payload.action == "approve" else "rejected"
    row = (
        await session.execute(
            text("UPDATE reviews SET status = :st, moderator_comment = :comm WHERE review_id = :rid RETURNING *"),
            {"rid": review_id, "st": new_status, "comm": payload.comment},
        )
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Отзыв не найден")
    await _add_audit(session, row["gym_id"], user, f"review_{new_status}", f"Отзыв {row['author_name']}: {new_status}")
    await session.commit()
    gname = (await session.execute(text("SELECT name FROM gyms WHERE gym_id = :gid"), {"gid": row["gym_id"]})).scalar_one()
    return ReviewDto(**dict(row), gym_name=gname)


@app.get("/api/v1/placement-terms", response_model=list[PlacementTermsDto], tags=["Модерация и поддержка"])
async def list_placement_terms(
    _user: UserProfile = Depends(require_roles("platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> list[PlacementTermsDto]:
    rows = (
        await session.execute(
            text(
                "SELECT pt.*, g.name AS gym_name, p.name AS partner_name "
                "FROM placement_terms pt JOIN gyms g ON g.gym_id = pt.gym_id JOIN partners p ON p.partner_id = g.partner_id "
                "WHERE NOT g.retired ORDER BY g.name ASC"
            )
        )
    ).mappings().all()
    return [
        PlacementTermsDto(
            gym_id=r["gym_id"], gym_name=r["gym_name"], partner_name=r["partner_name"],
            model=PlacementModel(r["model"]), commission_rate=str(r["commission_rate"]),
            minimum_fee_kop=int(r["minimum_fee_kop"]), monthly_fee_kop=int(r["monthly_fee_kop"]),
            valid_from=r["valid_from"], valid_to=r["valid_to"],
        )
        for r in rows
    ]


@app.put("/api/v1/gyms/{gym_id}/placement-terms", response_model=PlacementTermsDto, tags=["Модерация и поддержка"])
@app.put("/api/v1/operator/gyms/{gym_id}/terms", response_model=PlacementTermsDto, tags=["Модерация и поддержка"])
async def update_placement_terms(
    gym_id: UUID,
    payload: PlacementTermsUpdateRequest,
    user: UserProfile = Depends(require_roles("platform_operator")),
    session: AsyncSession = Depends(get_session),
) -> PlacementTermsDto:
    grow = (
        await session.execute(
            text("SELECT g.name, p.name AS partner_name FROM gyms g JOIN partners p ON p.partner_id = g.partner_id WHERE g.gym_id = :gid"),
            {"gid": gym_id},
        )
    ).mappings().first()
    if grow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Зал не найден")

    terms = PlacementTerms(
        gym_id=gym_id,
        model=payload.model,
        commission_rate=Decimal(payload.commission_rate),
        minimum_fee=Money(amount_minor=payload.minimum_fee_kop),
        monthly_fee=Money(amount_minor=payload.monthly_fee_kop),
    )
    await validate_terms_via_l4(terms)
    today = utcnow().date()
    await session.execute(
        text(
            "INSERT INTO placement_terms (gym_id, model, commission_rate, minimum_fee_kop, monthly_fee_kop, valid_from) "
            "VALUES (:gid, :model, :rate, :min_k, :mon_k, :vf) "
            "ON CONFLICT (gym_id) DO UPDATE SET model = :model, commission_rate = :rate, "
            "minimum_fee_kop = :min_k, monthly_fee_kop = :mon_k, valid_from = :vf"
        ),
        {
            "gid": gym_id, "model": payload.model.value, "rate": Decimal(payload.commission_rate),
            "min_k": payload.minimum_fee_kop, "mon_k": payload.monthly_fee_kop, "vf": today,
        },
    )
    await _add_audit(session, gym_id, user, "placement_terms_updated", f"Модель {payload.model.value}, ставка {payload.commission_rate}")
    await session.commit()
    return PlacementTermsDto(
        gym_id=gym_id, gym_name=grow["name"], partner_name=grow["partner_name"],
        model=payload.model, commission_rate=str(Decimal(payload.commission_rate)),
        minimum_fee_kop=payload.minimum_fee_kop, monthly_fee_kop=payload.monthly_fee_kop,
        valid_from=today, valid_to=None,
    )


@app.get("/api/v1/support/tickets", response_model=list[SupportTicketDto], tags=["Модерация и поддержка"])
async def list_support_tickets(
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[SupportTicketDto]:
    sql = """
        SELECT st.*, u.full_name AS user_name, u.phone AS user_phone,
               g.name AS gym_name, o.total_kop AS order_total_kop
        FROM support_tickets st
        JOIN users u ON u.user_id = st.user_id
        LEFT JOIN gyms g ON g.gym_id = st.gym_id
        LEFT JOIN orders o ON o.order_id = st.order_id
    """
    params: dict[str, object] = {}
    if user.role == "gym_admin":
        sql += " WHERE st.gym_id = ANY(:managed) AND u.role = 'client'"
        params["managed"] = list(user.gym_ids)
    elif user.role != "platform_operator":
        sql += " WHERE st.user_id = :uid"
        params["uid"] = user.user_id
    sql += " ORDER BY st.created_at DESC"
    rows = (await session.execute(text(sql), params)).mappings().all()
    return [SupportTicketDto(**dict(r)) for r in rows]


@app.post("/api/v1/support/tickets", response_model=SupportTicketDto, status_code=201, tags=["Модерация и поддержка"])
async def create_support_ticket(
    payload: SupportTicketCreateRequest,
    user: UserProfile = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> SupportTicketDto:
    if user.role != "client":
        raise HTTPException(403, "Обращения создаются из профиля клиента")
    gym_id = payload.gym_id
    if payload.order_id:
        order_gym = await session.scalar(
            text("SELECT gym_id FROM orders WHERE order_id = :oid AND user_id = :uid"),
            {"oid": payload.order_id, "uid": user.user_id},
        )
        if not order_gym or gym_id and order_gym != gym_id:
            raise HTTPException(400, "Заказ не найден или относится к другому залу")
        gym_id = order_gym
    elif payload.request_refund:
        raise HTTPException(400, "Для возврата укажите заказ")
    elif gym_id and not await session.scalar(
        text("SELECT 1 FROM subscriptions WHERE user_id = :uid AND gym_id = :gid LIMIT 1"),
        {"uid": user.user_id, "gid": gym_id},
    ):
        raise HTTPException(403, "Нет абонемента в этом зале")
    tid = uuid4()
    now = utcnow()
    await session.execute(
        text(
            "INSERT INTO support_tickets (ticket_id, user_id, gym_id, order_id, subject, message, status, request_refund, created_at, updated_at) "
            "VALUES (:tid, :uid, :gid, :oid, :subj, :msg, 'open', :ref, :cat, :cat)"
        ),
        {
            "tid": tid, "uid": user.user_id, "gid": gym_id, "oid": payload.order_id,
            "subj": payload.subject.strip(), "msg": payload.message.strip(), "ref": payload.request_refund, "cat": now,
        },
    )
    await session.commit()
    rows = await list_support_tickets(user=user, session=session)
    return next(t for t in rows if t.ticket_id == tid)


@app.patch("/api/v1/support/tickets/{ticket_id}", response_model=SupportTicketDto, tags=["Модерация и поддержка"])
async def update_support_ticket(
    ticket_id: UUID,
    payload: SupportTicketUpdateRequest,
    user: UserProfile = Depends(require_roles("platform_operator", "gym_admin")),
    session: AsyncSession = Depends(get_session),
) -> SupportTicketDto:
    trow = (await session.execute(text("SELECT * FROM support_tickets WHERE ticket_id = :tid FOR UPDATE"), {"tid": ticket_id})).mappings().first()
    if trow is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Обращение не найдено")

    if user.role == "gym_admin":
        if trow["gym_id"] not in user.gym_ids:
            raise HTTPException(403, "Обращение не относится к вашему залу")
        if payload.approve_refund or payload.status == "refunded":
            raise HTTPException(403, "Возврат может оформить только оператор платформы")
        if trow["request_refund"] and payload.status not in ("open", "in_progress"):
            raise HTTPException(403, "Решение о возврате принимает оператор платформы")
    if trow["status"] == "refunded":
        raise HTTPException(409, "Возврат уже оформлен")
    if payload.status == "refunded" and not payload.approve_refund:
        raise HTTPException(400, "Подтвердите оформление возврата")
    if payload.approve_refund:
        paid = await session.scalar(text("""
            SELECT 1 FROM orders WHERE order_id = :oid AND gym_id = :gid AND user_id = :uid
            AND status = 'paid' FOR UPDATE
        """), {"oid": trow["order_id"], "gid": trow["gym_id"], "uid": trow["user_id"]})
        if not paid:
            raise HTTPException(409, "Не найден оплаченный заказ для возврата")
    now = utcnow()
    new_status = "refunded" if payload.approve_refund else payload.status
    await session.execute(
        text("UPDATE support_tickets SET status = :st, resolution_note = :note, updated_at = :upd WHERE ticket_id = :tid"),
        {"tid": ticket_id, "st": new_status, "note": payload.resolution_note, "upd": now},
    )
    if payload.approve_refund and trow["order_id"] is not None:
        oid = trow["order_id"]
        await session.execute(text("UPDATE orders SET status = 'refunded' WHERE order_id = :oid"), {"oid": oid})
        await session.execute(text("UPDATE payments SET status = 'refunded' WHERE order_id = :oid"), {"oid": oid})
        await session.execute(text("UPDATE subscriptions SET status = 'refunded' WHERE order_id = :oid"), {"oid": oid})
        orow = (await session.execute(text("SELECT total_kop FROM orders WHERE order_id = :oid"), {"oid": oid})).mappings().first()
        prow = (await session.execute(text("SELECT payment_id FROM payments WHERE order_id = :oid LIMIT 1"), {"oid": oid})).mappings().first()
        if orow and prow:
            await record_domain_event(
                session,
                "payment.refunded",
                "integration_service",
                PaymentRefunded(payment_id=prow["payment_id"], order_id=oid, refunded=Money(amount_minor=int(orow["total_kop"]))),
            )
    if trow["gym_id"]:
        await _add_audit(session, trow["gym_id"], user, "ticket_updated", f"{ticket_id} · {new_status}")
    await _notify_client(session, trow["user_id"], "support", "Обращение обновлено",
                         f"{trow['subject']}: {payload.resolution_note or 'Проверьте статус в профиле'}")
    await session.commit()
    rows = await list_support_tickets(user=user, session=session)
    return next(t for t in rows if t.ticket_id == ticket_id)


async def _build_reports_overview(
    session: AsyncSession,
    user: UserProfile,
    gym_id: UUID | None,
    date_from: date | None,
    date_to: date | None,
) -> ReportOverviewDto:
    if gym_id is not None and user.role == "gym_admin":
        _ensure_gym_staff_or_operator(user, gym_id)
    d_to = date_to or utcnow().date()
    d_from = date_from or (d_to - timedelta(days=29))

    params: dict[str, object] = {"df": d_from, "dt": d_to}
    gym_filter = ""
    if gym_id is not None:
        gym_filter = " AND o.gym_id = :gid"
        params["gid"] = gym_id
    elif user.role == "gym_admin":
        gym_filter = " AND o.gym_id = ANY(:my_gyms)"
        params["my_gyms"] = list(user.gym_ids)

    orders = (
        await session.execute(
            text(
                f"SELECT o.order_id, o.gym_id, o.total_kop, o.gym_share_kop, o.platform_commission_kop, o.created_at "
                f"FROM orders o JOIN gyms g ON g.gym_id = o.gym_id "
                f"WHERE o.status = 'paid' AND NOT g.retired AND o.created_at::date BETWEEN :df AND :dt {gym_filter}"
            ),
            params,
        )
    ).mappings().all()

    ev_filter = gym_filter.replace("o.", "ae.")
    visits = (
        await session.execute(
            text(
                f"SELECT ae.gym_id, ae.occurred_at FROM access_events ae "
                f"JOIN gyms g ON g.gym_id = ae.gym_id "
                f"WHERE ae.decision = 'ALLOWED' AND ae.direction = 'IN' AND NOT g.retired "
                f"AND ae.occurred_at::date BETWEEN :df AND :dt {ev_filter}"
            ),
            params,
        )
    ).mappings().all()

    daily_map: dict[date, dict[str, int]] = {}
    cur = d_from
    while cur <= d_to:
        daily_map[cur] = {"rev": 0, "comm": 0, "orders": 0, "visits": 0}
        cur += timedelta(days=1)

    for o in orders:
        d = o["created_at"].date()
        if d in daily_map:
            daily_map[d]["rev"] += int(o["total_kop"])
            daily_map[d]["comm"] += int(o["platform_commission_kop"])
            daily_map[d]["orders"] += 1
    for v in visits:
        d = v["occurred_at"].date()
        if d in daily_map:
            daily_map[d]["visits"] += 1

    daily = [
        ReportDailyPointDto(
            date=d, revenue_kop=vals["rev"], commission_kop=vals["comm"],
            orders_count=vals["orders"], visits_count=vals["visits"],
        )
        for d, vals in sorted(daily_map.items())
    ]

    gym_rows = (
        await session.execute(
            text(
                "SELECT g.gym_id, g.name, "
                "(SELECT oh.occupancy_index FROM occupancy_history oh WHERE oh.gym_id = g.gym_id ORDER BY oh.calculated_at DESC LIMIT 1) AS occ_idx "
                "FROM gyms g WHERE NOT g.retired ORDER BY g.name"
            )
        )
    ).mappings().all()

    by_gym: list[ReportGymBreakdownDto] = []
    for g in gym_rows:
        gid = g["gym_id"]
        if gym_id is not None and gid != gym_id:
            continue
        if user.role == "gym_admin" and gid not in user.gym_ids:
            continue
        g_orders = [o for o in orders if o["gym_id"] == gid]
        g_visits = [v for v in visits if v["gym_id"] == gid]
        by_gym.append(
            ReportGymBreakdownDto(
                gym_id=gid, gym_name=g["name"], orders_count=len(g_orders),
                gross_revenue_kop=sum(int(o["total_kop"]) for o in g_orders),
                gym_share_kop=sum(int(o["gym_share_kop"]) for o in g_orders),
                platform_commission_kop=sum(int(o["platform_commission_kop"]) for o in g_orders),
                visits_count=len(g_visits), current_occupancy_index=g["occ_idx"],
            )
        )

    total_rev = sum(int(o["total_kop"]) for o in orders)
    total_orders = len(orders)
    return ReportOverviewDto(
        date_from=d_from, date_to=d_to,
        total_revenue_kop=total_rev,
        total_gym_share_kop=sum(int(o["gym_share_kop"]) for o in orders),
        total_commission_kop=sum(int(o["platform_commission_kop"]) for o in orders),
        total_orders=total_orders,
        total_visits=len(visits),
        average_check_kop=(total_rev // total_orders) if total_orders > 0 else 0,
        daily=daily, by_gym=by_gym,
    )


@app.get("/api/v1/reports/overview", response_model=ReportOverviewDto, tags=["Отчётность"])
async def get_reports_overview(
    gym_id: UUID | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> ReportOverviewDto:
    return await _build_reports_overview(session, user, gym_id, date_from, date_to)


@app.get("/api/v1/gyms/{gym_id}/reports/sales", response_model=ReportOverviewDto, tags=["Отчётность"])
async def get_gym_sales_report(
    gym_id: UUID,
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> ReportOverviewDto:
    return await _build_reports_overview(session, user, gym_id, date_from, date_to)


async def _build_payout_registry(session: AsyncSession, month: str | None) -> list[PayoutRegistryItemDto]:
    target_month = month or utcnow().strftime("%Y-%m")
    rows = (
        await session.execute(
            text(
                "SELECT p.partner_id, p.name AS partner_name, p.inn AS partner_inn, "
                "COUNT(o.order_id)::int AS orders_count, "
                "COALESCE(SUM(o.total_kop), 0)::bigint AS gross_amount_kop, "
                "COALESCE(SUM(o.platform_commission_kop), 0)::bigint AS commission_kop, "
                "COALESCE(SUM(o.gym_share_kop), 0)::bigint AS payout_amount_kop, "
                "COALESCE(ps.status, 'calculated') AS status "
                "FROM orders o "
                "JOIN gyms g ON g.gym_id = o.gym_id "
                "JOIN partners p ON p.partner_id = g.partner_id "
                "LEFT JOIN payout_statuses ps ON ps.partner_id = p.partner_id AND ps.period_month = :pm "
                "WHERE o.status = 'paid' AND NOT g.retired AND TO_CHAR(o.created_at, 'YYYY-MM') = :pm "
                "GROUP BY p.partner_id, p.name, p.inn, ps.status "
                "ORDER BY p.name ASC"
            ),
            {"pm": target_month},
        )
    ).mappings().all()

    return [
        PayoutRegistryItemDto(
            payout_id=r["partner_id"], partner_id=r["partner_id"],
            partner_name=r["partner_name"], partner_inn=r["partner_inn"],
            period_month=target_month, orders_count=int(r["orders_count"]),
            gross_amount_kop=int(r["gross_amount_kop"]), commission_kop=int(r["commission_kop"]),
            payout_amount_kop=int(r["payout_amount_kop"]), status=r["status"],
        )
        for r in rows
    ]


@app.get("/api/v1/reports/payout-registry", response_model=list[PayoutRegistryItemDto], tags=["Отчётность"])
async def get_payout_registry(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    _user: UserProfile = Depends(require_roles("platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> list[PayoutRegistryItemDto]:
    return await _build_payout_registry(session, month)


@app.get("/api/v1/reports/payout-registry/xml", tags=["Отчётность"])
async def export_payout_registry_xml(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    _user: UserProfile = Depends(require_roles("platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> Response:
    target_month = month or utcnow().strftime("%Y-%m")
    items = await _build_payout_registry(session, target_month)
    for item in items:
        await session.execute(
            text(
                "INSERT INTO payout_statuses (partner_id, period_month, status) VALUES (:pid, :pm, 'exported_1c') "
                "ON CONFLICT (partner_id, period_month) DO UPDATE SET status = 'exported_1c'"
            ),
            {"pid": item.partner_id, "pm": target_month},
        )
    await session.commit()

    root = Element("PayoutRegistry", {"period": target_month, "currency": "RUB", "generatedAt": utcnow().isoformat()})
    for item in items:
        node = SubElement(root, "PartnerPayout")
        SubElement(node, "PartnerId").text = str(item.partner_id)
        SubElement(node, "PartnerName").text = item.partner_name
        SubElement(node, "INN").text = item.partner_inn
        SubElement(node, "OrdersCount").text = str(item.orders_count)
        SubElement(node, "GrossAmountRub").text = f"{item.gross_amount_kop / 100:.2f}"
        SubElement(node, "PlatformCommissionRub").text = f"{item.commission_kop / 100:.2f}"
        SubElement(node, "PayoutAmountRub").text = f"{item.payout_amount_kop / 100:.2f}"

    xml_bytes = b'<?xml version="1.0" encoding="UTF-8"?>\n' + tostring(root, encoding="utf-8")
    return Response(
        content=xml_bytes,
        media_type="application/xml; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="payout_registry_{target_month}.xml"'},
    )


@app.get("/api/v1/reports/sales/export", tags=["Отчётность"])
async def export_sales_report(
    format: Literal["csv", "xlsx"] = Query(default="csv"),
    gym_id: UUID | None = Query(default=None),
    user: UserProfile = Depends(require_roles("gym_admin", "platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> Response:
    if gym_id is not None and user.role == "gym_admin":
        _ensure_gym_staff_or_operator(user, gym_id)

    params: dict[str, object] = {}
    conditions = ["NOT g.retired"]
    if gym_id is not None:
        conditions.append("o.gym_id = :gid")
        params["gid"] = gym_id
    elif user.role == "gym_admin":
        conditions.append("o.gym_id = ANY(:my_gyms)")
        params["my_gyms"] = list(user.gym_ids)
    where = "WHERE " + " AND ".join(conditions)

    orders = (
        await session.execute(
            text(
                f"SELECT o.*, g.name AS gym_name, t.title AS tariff_title "
                f"FROM orders o JOIN gyms g ON g.gym_id = o.gym_id JOIN tariffs t ON t.tariff_id = o.tariff_id "
                f"{where} ORDER BY o.created_at DESC"
            ),
            params,
        )
    ).mappings().all()

    headers = [
        "ID заказа", "Дата", "Зал", "Тариф", "Цена (₽)", "Скидка (₽)", "Итого (₽)",
        "Доля зала (₽)", "Комиссия платформы (₽)", "Стратегия цены", "Стратегия комиссии", "Статус",
    ]
    rows = [
        [
            str(o["order_id"]),
            o["created_at"].strftime("%Y-%m-%d %H:%M"),
            o["gym_name"],
            o["tariff_title"],
            round(int(o["list_price_kop"]) / 100, 2),
            round(int(o["discount_kop"]) / 100, 2),
            round(int(o["total_kop"]) / 100, 2),
            round(int(o["gym_share_kop"]) / 100, 2),
            round(int(o["platform_commission_kop"]) / 100, 2),
            o["pricing_strategy"],
            o["commission_strategy"],
            o["status"],
        ]
        for o in orders
    ]

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf, delimiter=";")
        writer.writerow(headers)
        writer.writerows(rows)
        return Response(
            content=("\ufeff" + buf.getvalue()).encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="sales_report.csv"'},
        )

    wb = Workbook()
    ws = wb.active
    ws.title = "Продажи"
    ws.append(headers)
    for row in rows:
        ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return Response(
        content=out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="sales_report.xlsx"'},
    )


def _dq_report_to_dto(rep: ValidationReport) -> DqDatasetReportDto:
    return DqDatasetReportDto(
        dataset=rep.dataset,
        batch_id=rep.batch_id,
        status=rep.status.value,
        policy_name=rep.policy_name,
        total_rows=rep.total_rows,
        accepted_rows=len(rep.accepted),
        quarantined_rows=len(rep.quarantined),
        reason=rep.reason,
        results=[
            DqRuleResultDto(
                rule_name=r.rule_name,
                severity=r.severity.value,
                passed=r.passed,
                failed_rows_count=len(r.failed_rows),
                details=r.message or ("OK" if r.passed else f"Ошибок в строках: {len(r.failed_rows)}"),
            )
            for r in rep.results
        ],
    )


@app.post("/api/v1/operator/dq/validate", response_model=DqValidationResponseDto, tags=["Отчётность"])
async def validate_data_quality(
    payload: DqValidateRequest | None = None,
    _user: UserProfile = Depends(require_roles("platform_operator", "analyst")),
    session: AsyncSession = Depends(get_session),
) -> DqValidationResponseDto:
    simulate = bool(payload.simulate_corrupted_batch) if payload else False
    pay_rep, vis_rep = await run_dq_validation_with_l4(session, simulate_corrupted_batch=simulate)
    return DqValidationResponseDto(
        simulated_anomaly=simulate,
        fact_payments=_dq_report_to_dto(pay_rep),
        fact_visits=_dq_report_to_dto(vis_rep),
    )
