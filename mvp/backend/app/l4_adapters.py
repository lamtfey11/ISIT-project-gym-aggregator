"""Адаптеры к портам L4-модулей (core_tariff_service, iot_occupancy_service, fitagg_contracts, etl_dq_validator)
поверх PostgreSQL/PostGIS и Redis.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from uuid import UUID, uuid4

import pandas as pd
from pydantic import BaseModel
from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .l4_bridge import (
    AccessSource,
    Batch,
    CommissionStrategyRegistry,
    DataQualityValidator,
    Direction,
    DqSystemClock,
    EventEnvelope,
    GymOccupancySettings,
    LiveCalendar,
    LiveOccupancyClock,
    Money,
    OccupancyEvent,
    OccupancySnapshot,
    OccupancyStatus,
    OccupancyService,
    PlacementModel,
    PlacementTerms,
    PriceQuote,
    PriceRequest,
    PromoCode,
    SubscriptionTariff,
    TariffService,
    ValidationReport,
    build_default_selector,
    build_dq_registry,
    build_occupancy_registry,
    utcnow,
)


def _parse_hhmm(raw: str | None) -> time | None:
    if not raw:
        return None
    parts = raw.split(":")
    if len(parts) != 2:
        return None
    return time(hour=int(parts[0]), minute=int(parts[1]))


class LoadedTariffRepository:
    """Реализация порта TariffRepository на основе данных, загруженных из PostgreSQL."""

    def __init__(
        self,
        tariffs: dict[UUID, SubscriptionTariff],
        terms: dict[UUID, PlacementTerms],
        promos: dict[str, PromoCode],
    ) -> None:
        self._tariffs = tariffs
        self._terms = terms
        self._promos = promos
        self.saved_tariffs: list[SubscriptionTariff] = []
        self.saved_terms: list[PlacementTerms] = []

    def get_tariff(self, tariff_id: UUID) -> SubscriptionTariff | None:
        return self._tariffs.get(tariff_id)

    def save_tariff(self, tariff: SubscriptionTariff) -> None:
        self._tariffs[tariff.tariff_id] = tariff
        self.saved_tariffs.append(tariff)

    def get_placement_terms(self, gym_id: UUID) -> PlacementTerms | None:
        return self._terms.get(gym_id)

    def save_placement_terms(self, terms: PlacementTerms) -> None:
        self._terms[terms.gym_id] = terms
        self.saved_terms.append(terms)

    def find_promo(self, code: str) -> PromoCode | None:
        return self._promos.get(code.strip().upper())


def _build_tariff_service(repo: LoadedTariffRepository) -> TariffService:
    return TariffService(
        repository=repo,
        pricing=build_default_selector(),
        commissions=CommissionStrategyRegistry(),
        calendar=LiveCalendar(),
    )


async def load_tariff_repo_for_gym(
    session: AsyncSession,
    gym_id: UUID | None = None,
    tariff_id: UUID | None = None,
    promo_code: str | None = None,
) -> LoadedTariffRepository:
    tariffs: dict[UUID, SubscriptionTariff] = {}
    terms: dict[UUID, PlacementTerms] = {}
    promos: dict[str, PromoCode] = {}

    if tariff_id is not None:
        row = (
            await session.execute(
                text("SELECT tariff_id, gym_id, title, price_kop, duration_days, visits_total FROM tariffs WHERE tariff_id = :tid"),
                {"tid": tariff_id},
            )
        ).mappings().first()
        if row:
            gym_id = row["gym_id"]
            tariffs[row["tariff_id"]] = SubscriptionTariff(
                tariff_id=row["tariff_id"],
                gym_id=row["gym_id"],
                title=row["title"],
                list_price=Money(amount_minor=int(row["price_kop"])),
                duration_days=int(row["duration_days"]),
                visits_total=row["visits_total"],
            )

    if gym_id is not None:
        trow = (
            await session.execute(
                text("SELECT gym_id, model, commission_rate, minimum_fee_kop, monthly_fee_kop FROM placement_terms WHERE gym_id = :gid"),
                {"gid": gym_id},
            )
        ).mappings().first()
        if trow:
            terms[trow["gym_id"]] = PlacementTerms(
                gym_id=trow["gym_id"],
                model=PlacementModel(trow["model"]),
                commission_rate=Decimal(str(trow["commission_rate"])),
                minimum_fee=Money(amount_minor=int(trow["minimum_fee_kop"])),
                monthly_fee=Money(amount_minor=int(trow["monthly_fee_kop"])),
            )

    if promo_code:
        prow = (
            await session.execute(
                text("SELECT code, percent_off, valid_until, max_discount_kop FROM promo_codes WHERE UPPER(code) = UPPER(:code)"),
                {"code": promo_code.strip()},
            )
        ).mappings().first()
        if prow:
            max_disc = Money(amount_minor=int(prow["max_discount_kop"])) if prow["max_discount_kop"] is not None else None
            promos[prow["code"].upper()] = PromoCode(
                code=prow["code"].upper(),
                percent_off=int(prow["percent_off"]),
                valid_until=prow["valid_until"],
                max_discount=max_disc,
            )

    return LoadedTariffRepository(tariffs, terms, promos)


async def quote_with_l4(
    session: AsyncSession,
    order_id: UUID,
    tariff_id: UUID,
    user_id: UUID,
    promo_code: str | None,
    is_first_purchase: bool,
) -> PriceQuote:
    repo = await load_tariff_repo_for_gym(session, tariff_id=tariff_id, promo_code=promo_code)
    service = _build_tariff_service(repo)
    return service.quote(
        PriceRequest(
            order_id=order_id,
            tariff_id=tariff_id,
            user_id=user_id,
            promo_code=promo_code,
            is_first_purchase=is_first_purchase,
        )
    )


async def validate_tariff_via_l4(session: AsyncSession, tariff: SubscriptionTariff) -> None:
    repo = await load_tariff_repo_for_gym(session, gym_id=tariff.gym_id)
    service = _build_tariff_service(repo)
    service.save_tariff(tariff)


async def validate_terms_via_l4(terms: PlacementTerms) -> None:
    repo = LoadedTariffRepository({}, {}, {})
    service = _build_tariff_service(repo)
    service.set_placement_terms(terms)


# ---------------------------------------------------------------------------
# Адаптеры для iot_occupancy_service
# ---------------------------------------------------------------------------


class PgLoadedEventSource:
    def __init__(self, events: list[OccupancyEvent]) -> None:
        self._events = events

    def events_since(self, gym_id: UUID, since: datetime) -> Sequence[OccupancyEvent]:
        return [e for e in self._events if e.gym_id == gym_id and e.occurred_at >= since]


class CollectingHistoryRepository:
    def __init__(self) -> None:
        self.snapshots: list[OccupancySnapshot] = []

    def save(self, snapshot: OccupancySnapshot) -> None:
        self.snapshots.append(snapshot)


class CollectingOccupancyPublisher:
    def __init__(self) -> None:
        self.published: list[OccupancySnapshot] = []

    def publish(self, snapshot: OccupancySnapshot) -> None:
        self.published.append(snapshot)


class PgLoadedGymSettingsStore:
    def __init__(self, settings_map: dict[UUID, GymOccupancySettings]) -> None:
        self._map = settings_map

    def get(self, gym_id: UUID) -> GymOccupancySettings | None:
        return self._map.get(gym_id)

    def save(self, settings: GymOccupancySettings) -> None:
        self._map[settings.gym_id] = settings


def occupancy_cache_key(gym_id: UUID) -> str:
    return f"occupancy:gym:{gym_id}"


def serialize_snapshot_cache(snapshot: OccupancySnapshot, capacity: int) -> str:
    return json.dumps(
        {
            "gym_id": str(snapshot.gym_id),
            "status": snapshot.status.value,
            "visitors": snapshot.visitors,
            "capacity": capacity,
            "index": snapshot.index,
            "strategy_name": snapshot.strategy_name,
            "calculated_at": snapshot.calculated_at.isoformat(),
        }
    )


async def recalculate_occupancy_with_l4(
    session: AsyncSession,
    redis: Redis | None,
    gym_id: UUID,
) -> tuple[OccupancySnapshot, int]:
    if not settings.verification_mode and str(gym_id).startswith("6f1c2a8e-2026-4000-8000-"):
        from .seed import ensure_gym_demo_crowd

        await ensure_gym_demo_crowd(session, gym_id)

    gym_row = (
        await session.execute(
            text(
                "SELECT gym_id, capacity, occupancy_strategy, connected_since, closing_time "
                "FROM gyms WHERE gym_id = :gid"
            ),
            {"gid": gym_id},
        )
    ).mappings().first()
    if gym_row is None:
        raise KeyError(f"Зал {gym_id} не найден")

    capacity = int(gym_row["capacity"])
    strategy_name = gym_row["occupancy_strategy"] or "visit_timeout"
    connected_since = gym_row["connected_since"]
    if connected_since.tzinfo is None:
        connected_since = connected_since.replace(tzinfo=timezone.utc)

    settings_obj = GymOccupancySettings(
        gym_id=gym_id,
        capacity=capacity,
        strategy_name=strategy_name,
        connected_since=connected_since,
        closing_time=_parse_hhmm(gym_row["closing_time"]),
    )

    since_cutoff = utcnow() - timedelta(hours=18)
    ev_rows = (
        await session.execute(
            text(
                "SELECT gym_id, user_id, direction, occurred_at "
                "FROM access_events "
                "WHERE gym_id = :gid AND decision = 'ALLOWED' AND occurred_at >= :since "
                "ORDER BY occurred_at ASC"
            ),
            {"gid": gym_id, "since": since_cutoff},
        )
    ).mappings().all()

    events = [
        OccupancyEvent(
            gym_id=r["gym_id"],
            visitor_id=r["user_id"],
            direction=Direction(r["direction"]),
            occurred_at=r["occurred_at"].replace(tzinfo=timezone.utc)
            if r["occurred_at"].tzinfo is None
            else r["occurred_at"],
        )
        for r in ev_rows
    ]

    history_repo = CollectingHistoryRepository()
    publisher = CollectingOccupancyPublisher()
    service = OccupancyService(
        registry=build_occupancy_registry(),
        events=PgLoadedEventSource(events),
        history=history_repo,
        publisher=publisher,
        settings=PgLoadedGymSettingsStore({gym_id: settings_obj}),
        clock=LiveOccupancyClock(),
        default_strategy_name=strategy_name,
    )
    snapshot = service.recalculate(gym_id)

    await session.execute(
        text(
            "INSERT INTO occupancy_history (gym_id, status, visitors, occupancy_index, strategy_name, calculated_at) "
            "VALUES (:gid, :status, :visitors, :idx, :strategy, :calc_at)"
        ),
        {
            "gid": gym_id,
            "status": snapshot.status.value,
            "visitors": snapshot.visitors,
            "idx": snapshot.index,
            "strategy": snapshot.strategy_name,
            "calc_at": snapshot.calculated_at,
        },
    )

    if redis is not None:
        try:
            await redis.set(occupancy_cache_key(gym_id), serialize_snapshot_cache(snapshot, capacity), ex=60)
        except Exception:
            pass

    return snapshot, capacity


async def record_domain_event(
    session: AsyncSession,
    event_type: str,
    producer: str,
    payload_model: BaseModel,
) -> EventEnvelope:
    envelope = EventEnvelope(
        event_id=uuid4(),
        event_type=event_type,  # type: ignore[arg-type]
        producer=producer,  # type: ignore[arg-type]
        occurred_at=utcnow(),
        version=1,
        payload=payload_model.model_dump(mode="json"),
    )
    await session.execute(
        text(
            "INSERT INTO domain_events (event_id, event_type, producer, occurred_at, version, payload) "
            "VALUES (:eid, :etype, :prod, :occ, :ver, CAST(:payload AS jsonb))"
        ),
        {
            "eid": envelope.event_id,
            "etype": envelope.event_type,
            "prod": envelope.producer,
            "occ": envelope.occurred_at,
            "ver": envelope.version,
            "payload": json.dumps(envelope.payload, ensure_ascii=False),
        },
    )
    return envelope


# ---------------------------------------------------------------------------
# Адаптер для etl_dq_validator
# ---------------------------------------------------------------------------


async def run_dq_validation_with_l4(
    session: AsyncSession,
    simulate_corrupted_batch: bool = False,
) -> tuple[ValidationReport, ValidationReport]:
    gym_ids = frozenset(
        str(r[0]) for r in (await session.execute(text("SELECT gym_id FROM gyms"))).all()
    )

    pay_rows = (
        await session.execute(
            text(
                "SELECT p.payment_id, o.order_id, o.gym_id, p.amount_kop, p.gym_share_kop, "
                "p.platform_commission_kop, p.created_at "
                "FROM payments p JOIN orders o ON o.order_id = p.order_id "
                "WHERE p.status = 'succeeded' ORDER BY p.created_at DESC"
            )
        )
    ).mappings().all()

    pay_records = [
        {
            "event_id": str(r["payment_id"]),
            "order_id": str(r["order_id"]),
            "gym_id": str(r["gym_id"]),
            "total_minor": int(r["amount_kop"]),
            "gym_share_minor": int(r["gym_share_kop"]),
            "platform_commission_minor": int(r["platform_commission_kop"]),
            "occurred_at": r["created_at"],
        }
        for r in pay_rows
    ]
    if simulate_corrupted_batch:
        sample_gym = next(iter(gym_ids), str(uuid4()))
        pay_records.append(
            {
                "event_id": str(uuid4()),
                "order_id": str(uuid4()),
                "gym_id": sample_gym,
                "total_minor": 200000,
                "gym_share_minor": 180000,
                "platform_commission_minor": 15000,  # Нарушение SumEqualsRule (180k + 15k != 200k)
                "occurred_at": utcnow(),
            }
        )

    pay_df = pd.DataFrame(pay_records)
    if pay_df.empty:
        pay_df = pd.DataFrame(
            {
                "event_id": pd.Series(dtype="object"),
                "order_id": pd.Series(dtype="object"),
                "gym_id": pd.Series(dtype="object"),
                "total_minor": pd.Series(dtype="int64"),
                "gym_share_minor": pd.Series(dtype="int64"),
                "platform_commission_minor": pd.Series(dtype="int64"),
                "occurred_at": pd.Series(dtype="datetime64[ns, UTC]"),
            }
        )
    else:
        pay_df["total_minor"] = pay_df["total_minor"].astype("int64")
        pay_df["gym_share_minor"] = pay_df["gym_share_minor"].astype("int64")
        pay_df["platform_commission_minor"] = pay_df["platform_commission_minor"].astype("int64")
        pay_df["occurred_at"] = pd.to_datetime(pay_df["occurred_at"], utc=True)

    vis_rows = (
        await session.execute(
            text(
                "SELECT visit_event_id, gym_id, user_id, direction, source, occurred_at "
                "FROM access_events WHERE decision = 'ALLOWED' ORDER BY occurred_at DESC LIMIT 500"
            )
        )
    ).mappings().all()

    vis_records = [
        {
            "event_id": str(r["visit_event_id"]),
            "visit_event_id": str(r["visit_event_id"]),
            "gym_id": str(r["gym_id"]),
            "user_id": str(r["user_id"]),
            "direction": r["direction"],
            "source": r["source"],
            "occurred_at": r["occurred_at"],
        }
        for r in vis_rows
    ]
    vis_df = pd.DataFrame(vis_records)
    if vis_df.empty:
        vis_df = pd.DataFrame(
            {
                "event_id": pd.Series(dtype="object"),
                "visit_event_id": pd.Series(dtype="object"),
                "gym_id": pd.Series(dtype="object"),
                "user_id": pd.Series(dtype="object"),
                "direction": pd.Series(dtype="object"),
                "source": pd.Series(dtype="object"),
                "occurred_at": pd.Series(dtype="datetime64[ns, UTC]"),
            }
        )
    else:
        vis_df["occurred_at"] = pd.to_datetime(vis_df["occurred_at"], utc=True)

    validator = DataQualityValidator(build_dq_registry(), DqSystemClock())
    refs = {"gyms": gym_ids}
    pay_report = validator.validate(Batch(batch_id=str(uuid4()), dataset="fact_payments", frame=pay_df), refs)
    vis_report = validator.validate(Batch(batch_id=str(uuid4()), dataset="fact_visits", frame=vis_df), refs)
    return pay_report, vis_report
