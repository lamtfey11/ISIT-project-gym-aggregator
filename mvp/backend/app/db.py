"""Асинхронное подключение к PostgreSQL/PostGIS и Redis."""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from .config import settings

engine: AsyncEngine = create_async_engine(
    settings.database_url,
    pool_size=20,
    max_overflow=30,
    pool_pre_ping=True,
)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

_redis_client: Redis | None = None


def get_redis() -> Redis:
    global _redis_client
    if _redis_client is None:
        _redis_client = Redis.from_url(settings.redis_url, decode_responses=True)
    return _redis_client


async def close_connections() -> None:
    global _redis_client
    if _redis_client is not None:
        await _redis_client.aclose()
        _redis_client = None
    await engine.dispose()


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session


def _split_sql_statements(sql_text: str) -> list[str]:
    statements: list[str] = []
    buf: list[str] = []
    for line in sql_text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("--"):
            continue
        buf.append(line)
        if stripped.endswith(";"):
            statements.append("\n".join(buf))
            buf.clear()
    if buf:
        statements.append("\n".join(buf))
    return statements


async def ensure_schema() -> None:
    """Гарантирует наличие PostGIS и всех таблиц (идемпотентно при каждом старте)."""
    candidates = [
        Path("/app/db/init/01_schema.sql"),
        Path(__file__).resolve().parents[2] / "db" / "init" / "01_schema.sql",
    ]
    sql_path = next((p for p in candidates if p.exists()), None)
    if sql_path is None:
        return
    sql_text = sql_path.read_text(encoding="utf-8")
    async with engine.begin() as conn:
        for stmt in _split_sql_statements(sql_text):
            await conn.execute(text(stmt))
