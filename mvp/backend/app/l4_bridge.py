"""Мост к каноническим L4-компонентам команды (fitagg_contracts, core_tariff_service, iot_occupancy_service, etl_dq_validator)."""

from __future__ import annotations

import os
import sys
from datetime import date, datetime, timezone
from pathlib import Path


def _resolve_l4_root() -> Path:
    env_root = os.getenv("L4_ROOT")
    if env_root:
        p = Path(env_root)
        if p.exists():
            return p
    # Локальный запуск: mvp/backend/app/l4_bridge.py -> repo_root/src/local/L4
    return Path(__file__).resolve().parents[3] / "src" / "local" / "L4"


L4_ROOT = _resolve_l4_root()

for _pkg_path in (
    L4_ROOT / "contracts" / "python",
    L4_ROOT / "kutenkov" / "core_tariff_service" / "src",
    L4_ROOT / "lisov" / "iot_occupancy_service" / "src",
    L4_ROOT / "erendzhenova" / "etl_dq_validator" / "src",
):
    _s = str(_pkg_path)
    if _s not in sys.path:
        sys.path.insert(0, _s)

from fitagg_contracts import (  # noqa: E402
    AccessMarkResult,
    AccessPassed,
    AccessSource,
    AdminAccessMarkRequest,
    Direction,
    EventEnvelope,
    GymUpdated,
    MarkMethod,
    Money,
    OrderCreated,
    PaymentFailed,
    PaymentRefunded,
    PaymentSplit,
    PaymentSucceeded,
    RateLimitedError,
    ReportReady,
    SubscriptionActivated,
)
from core_tariff_service import (  # noqa: E402
    CommissionStrategyRegistry,
    InvalidPromoCodeError,
    PlacementModel,
    PlacementTerms,
    PlacementTermsMissingError,
    PriceQuote,
    PriceRequest,
    PromoCode,
    SubscriptionTariff,
    TariffError,
    TariffNotFoundError,
    TariffService,
    build_default_selector,
)
from core_tariff_service.ports import Calendar, TariffRepository  # noqa: E402
from iot_occupancy_service import (  # noqa: E402
    ExactBalanceStrategy,
    GymOccupancySettings,
    OccupancyEvent,
    OccupancyScale,
    OccupancyService,
    OccupancySnapshot,
    OccupancyStatus,
    SmoothedStrategy,
    VisitTimeoutStrategy,
    build_default_registry as build_occupancy_registry,
)
from iot_occupancy_service.ports import (  # noqa: E402
    AccessEventSource,
    Clock as OccupancyClock,
    GymSettingsStore,
    OccupancyHistoryRepository,
    OccupancyPublisher,
)
from etl_dq_validator import (  # noqa: E402
    Batch,
    BatchStatus,
    DataQualityValidator,
    QuarantineRowsPolicy,
    StrictBatchPolicy,
    SystemClock as DqSystemClock,
    ValidationReport,
    build_default_registry as build_dq_registry,
)


def utcnow() -> datetime:
    """Текущее время в UTC с таймзоной."""
    return datetime.now(timezone.utc)


class LiveCalendar:
    """Порт Calendar для core_tariff_service."""

    def today(self) -> date:
        return utcnow().date()


class LiveOccupancyClock:
    """Порт Clock для iot_occupancy_service."""

    def now(self) -> datetime:
        return utcnow()


__all__ = [
    "AccessEventSource",
    "AccessMarkResult",
    "AccessPassed",
    "AccessSource",
    "AdminAccessMarkRequest",
    "Batch",
    "BatchStatus",
    "Calendar",
    "CommissionStrategyRegistry",
    "DataQualityValidator",
    "Direction",
    "DqSystemClock",
    "EventEnvelope",
    "ExactBalanceStrategy",
    "GymOccupancySettings",
    "GymSettingsStore",
    "GymUpdated",
    "InvalidPromoCodeError",
    "L4_ROOT",
    "LiveCalendar",
    "LiveOccupancyClock",
    "MarkMethod",
    "Money",
    "OccupancyClock",
    "OccupancyEvent",
    "OccupancyHistoryRepository",
    "OccupancyPublisher",
    "OccupancyScale",
    "OccupancyService",
    "OccupancySnapshot",
    "OccupancyStatus",
    "OrderCreated",
    "PaymentFailed",
    "PaymentRefunded",
    "PaymentSplit",
    "PaymentSucceeded",
    "PlacementModel",
    "PlacementTerms",
    "PlacementTermsMissingError",
    "PriceQuote",
    "PriceRequest",
    "PromoCode",
    "QuarantineRowsPolicy",
    "RateLimitedError",
    "ReportReady",
    "SmoothedStrategy",
    "StrictBatchPolicy",
    "SubscriptionActivated",
    "SubscriptionTariff",
    "TariffError",
    "TariffNotFoundError",
    "TariffRepository",
    "TariffService",
    "ValidationReport",
    "VisitTimeoutStrategy",
    "build_default_selector",
    "build_dq_registry",
    "build_occupancy_registry",
    "utcnow",
]
