"""Shared test fixtures.

Database tests run against the development PostgreSQL (`docker compose up -d db`, port
5433) in a throw-away database per test module, migrated with Alembic and dropped
afterwards. When PostgreSQL isn't reachable they are skipped with that reason, and the
rest of the suite still runs. Override the server with VOICECANVAS_TEST_DATABASE_URL.
"""

import asyncio
import os
import uuid
from collections.abc import Iterator
from pathlib import Path

import asyncpg
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy.engine import make_url

from app.config import Settings

BACKEND = Path(__file__).resolve().parents[1]
SERVER_URL = (
    os.environ.get("VOICECANVAS_TEST_DATABASE_URL") or Settings(_env_file=None).database_url
)
NOT_RUNNING = "PostgreSQL isn't running: start it with `docker compose up -d db` (repo root)"


def _asyncpg_dsn(url: str) -> str:
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


async def _admin(sql: str) -> None:
    connection = await asyncpg.connect(_asyncpg_dsn(SERVER_URL), timeout=3)
    try:
        await connection.execute(sql)
    finally:
        await connection.close()


def alembic_config(url: str) -> Config:
    config = Config(str(BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND / "migrations"))
    config.set_main_option("sqlalchemy.url", url)
    config.attributes["configure_logger"] = False
    return config


@pytest.fixture(scope="module")
def database_url() -> Iterator[str]:
    """A fresh, migrated database for this test module; its SQLAlchemy URL."""
    name = f"voicecanvas_test_{uuid.uuid4().hex[:10]}"
    try:
        asyncio.run(_admin(f'CREATE DATABASE "{name}"'))
    except (OSError, asyncpg.PostgresError, TimeoutError) as error:
        pytest.skip(f"{NOT_RUNNING} ({type(error).__name__})")
    url = make_url(SERVER_URL).set(database=name).render_as_string(hide_password=False)
    try:
        command.upgrade(alembic_config(url), "head")
        yield url
    finally:
        asyncio.run(_admin(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
