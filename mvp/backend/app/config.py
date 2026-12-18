"""Конфигурация MVP-стенда из переменных окружения."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str = os.getenv(
        "DATABASE_URL",
        "postgresql+asyncpg://fitagg:fitagg_pass@db:5432/fitagg",
    )
    redis_url: str = os.getenv("REDIS_URL", "redis://redis:6379/0")
    verification_mode: bool = os.getenv("VERIFICATION_MODE") == "1"
    mqtt_host: str = os.getenv("MQTT_HOST", "mosquitto")
    mqtt_port: int = int(os.getenv("MQTT_PORT", "1883"))
    mqtt_enabled: bool = os.getenv("MQTT_ENABLED", "true").lower() in ("1", "true", "yes")
    jwt_secret: str = os.getenv("JWT_SECRET", "fitagg-stankin-idb2314-team8-jwt-secret-2026")
    jwt_algorithm: str = "HS256"
    jwt_ttl_seconds: int = int(os.getenv("JWT_TTL_SECONDS", "86400"))
    qr_ttl_seconds: int = int(os.getenv("QR_TTL_SECONDS", "60"))


settings = Settings()
