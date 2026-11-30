"""The database connection (PostgreSQL through SQLAlchemy's async engine and asyncpg).

The engine is created with the app but connects lazily, so the service starts (and voice
keeps working) when the database is down; only database features report it.
"""

import asyncio
from collections.abc import AsyncIterator

from fastapi import Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import Settings

HEALTH_TIMEOUT_SECONDS = 2.0


def create_engine(settings: Settings) -> AsyncEngine:
    return create_async_engine(settings.database_url, pool_pre_ping=True)


async def database_ok(engine: AsyncEngine, timeout: float = HEALTH_TIMEOUT_SECONDS) -> bool:
    """True when `SELECT 1` answers within `timeout` seconds."""

    async def ping() -> None:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))

    try:
        await asyncio.wait_for(ping(), timeout)
    except Exception:  # noqa: BLE001 - any failure means "unavailable"; details aren't for clients
        return False
    return True


async def session(request: Request) -> AsyncIterator[AsyncSession]:
    """FastAPI dependency: one session per request, closed afterwards."""
    factory: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    async with factory() as db_session:
        yield db_session
