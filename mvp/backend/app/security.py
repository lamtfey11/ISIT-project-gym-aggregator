"""JWT Bearer (HS256) аутентификация и нормализация ролей."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import jwt

from .config import settings
from .models import UserRole


def normalize_role_alias(raw: str) -> UserRole:
    """Приводит внешние синонимы ролей (например, operator) к каноническим UserRole."""
    cleaned = raw.strip().lower()
    if cleaned == "operator":
        return "platform_operator"
    if cleaned in ("client", "gym_admin", "platform_operator", "analyst"):
        return cleaned  # type: ignore[return-value]
    raise ValueError(f"Неизвестная роль пользователя: {raw}")


def create_access_token(user_id: UUID, role: UserRole, phone: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "phone": phone,
        "jti": str(uuid4()),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=settings.jwt_ttl_seconds)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, object]:
    return jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
