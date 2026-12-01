"""P-1: the database foundation (connection, migrations, health)."""

import asyncio

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import Settings
from app.db.engine import database_ok
from app.db.models import Base
from app.main import create_app
from tests.conftest import alembic_config

UNREACHABLE = "postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none"


def test_connects_and_runs_queries(database_url: str) -> None:
    async def check() -> int:
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as connection:
                return int((await connection.execute(text("SELECT 41 + 1"))).scalar_one())
        finally:
            await engine.dispose()

    assert asyncio.run(check()) == 42


def test_migrations_go_down_and_up_cleanly(database_url: str) -> None:
    config = alembic_config(database_url)
    command.downgrade(config, "base")
    command.upgrade(config, "head")

    async def version() -> str:
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as connection:
                result = await connection.execute(text("SELECT version_num FROM alembic_version"))
                return str(result.scalar_one())
        finally:
            await engine.dispose()

    assert asyncio.run(version())


def test_models_match_the_migrations(database_url: str) -> None:
    """What `alembic revision --autogenerate` would find: nothing, if the hand-checked
    migrations describe exactly the tables in app/db/models.py."""

    def diff(connection: Connection) -> list[object]:
        context = MigrationContext.configure(connection)
        return list(compare_metadata(context, Base.metadata))

    async def check() -> list[object]:
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as connection:
                return await connection.run_sync(diff)
        finally:
            await engine.dispose()

    assert asyncio.run(check()) == []


def test_health_reports_the_database(database_url: str) -> None:
    settings = Settings(_env_file=None, database_url=database_url)
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/health").json()["database"] == "ok"


def test_health_without_a_database_still_answers() -> None:
    settings = Settings(_env_file=None, database_url=UNREACHABLE)
    with TestClient(create_app(settings)) as client:
        body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["database"] == "unavailable"


def test_database_ok_is_false_quickly_when_unreachable() -> None:
    async def check() -> bool:
        engine = create_async_engine(UNREACHABLE)
        try:
            return await database_ok(engine, timeout=1)
        finally:
            await engine.dispose()

    assert asyncio.run(check()) is False
