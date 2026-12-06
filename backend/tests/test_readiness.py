"""P-6 readiness: delete my account, the image quota, the unused-image cleanup."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import asyncpg
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.maintenance.gc_images import collect_garbage
from app.storage.objects import MemoryObjectStore, image_key
from tests.conftest import _asyncpg_dsn
from tests.test_designs import PASSWORD, new_id, sign_up
from tests.test_images import PNG, app_client, packed, sha, upload


def account_id(client: TestClient) -> str:
    return str(client.get("/api/auth/me").json()["account"]["id"])


def delete_account(client: TestClient, password: str | None = PASSWORD) -> Any:
    body = {} if password is None else {"password": password}
    return client.request("DELETE", "/api/auth/account", json=body)


async def _count(database_url: str, sql: str, owner: str) -> int:
    connection = await asyncpg.connect(_asyncpg_dsn(database_url))
    try:
        value: int = await connection.fetchval(sql, uuid.UUID(owner))
        return value
    finally:
        await connection.close()


def count(database_url: str, table: str, column: str, owner: str) -> int:
    return asyncio.run(
        _count(database_url, f"SELECT count(*) FROM {table} WHERE {column} = $1", owner)
    )


# --- Delete my account -----------------------------------------------------------------


def test_deleting_an_account_removes_everything_kept_in_it(database_url: str) -> None:
    with app_client(database_url) as (client, store):
        owner = account_id(client)
        upload(client, store, PNG)
        design_id = new_id()
        assert (
            client.put(
                f"/api/designs/{design_id}", json={"project": packed(design_id, sha(PNG))}
            ).status_code
            == 201
        )
        other_owner_key = image_key(uuid.uuid4(), sha(PNG))
        store.put_raw(other_owner_key, PNG, "image/png")

        wrong = delete_account(client, "not my password")
        assert wrong.status_code == 401
        assert wrong.json()["detail"] == "That password isn't right."
        assert delete_account(client, None).status_code == 401

        done = delete_account(client)
        assert done.status_code == 204
        assert client.get("/api/auth/me").json()["account"] is None
        assert [key for key in store.objects if owner in key] == []
        assert other_owner_key in store.objects  # someone else's image stays
        for table, column in [
            ("users", "id"),
            ("designs", "owner_id"),
            ("images", "owner_id"),
            ("sessions", "user_id"),
        ]:
            assert count(database_url, table, column, owner) == 0, table
        # Signed out now: nothing more to delete.
        assert delete_account(client).status_code == 401


def test_storage_down_keeps_the_account_whole(database_url: str) -> None:
    with app_client(database_url) as (client, store):
        owner = account_id(client)
        upload(client, store, PNG)
        store.down = True
        refused = delete_account(client)
        assert refused.status_code == 503
        assert "can't be deleted right now" in refused.json()["detail"]
        assert count(database_url, "users", "id", owner) == 1
        assert count(database_url, "images", "owner_id", owner) == 1


def test_an_account_without_a_password_needs_none(database_url: str) -> None:
    with app_client(database_url) as (client, _store):
        owner = account_id(client)

        async def drop_password() -> None:
            connection = await asyncpg.connect(_asyncpg_dsn(database_url))
            try:
                await connection.execute(
                    "UPDATE users SET password_hash = NULL WHERE id = $1", uuid.UUID(owner)
                )
            finally:
                await connection.close()

        asyncio.run(drop_password())
        assert delete_account(client, None).status_code == 204
        assert count(database_url, "users", "id", owner) == 0


# --- Quota -----------------------------------------------------------------------------


def test_the_image_quota_refuses_uploads_past_it(database_url: str) -> None:
    with app_client(database_url, max_account_image_bytes=len(PNG) + 10) as (client, store):
        upload(client, store, PNG)
        second = PNG + b"second"
        refused = client.post(
            f"/api/images/{sha(second)}/upload", json={"mime": "image/png", "size": len(second)}
        )
        assert refused.status_code == 413
        assert "image storage is full" in refused.json()["detail"]
        # One already stored doesn't count again.
        again = client.post(
            f"/api/images/{sha(PNG)}/upload", json={"mime": "image/png", "size": len(PNG)}
        )
        assert again.json() == {"exists": True}


# --- Unused-image cleanup ----------------------------------------------------------------


def test_cleanup_removes_only_old_images_no_design_uses(database_url: str) -> None:
    with app_client(database_url) as (client, store):
        owner = account_id(client)
        kept, unused, recent = PNG + b"kept", PNG + b"unused", PNG + b"recent"
        for data in (kept, unused, recent):
            upload(client, store, data)
        design_id = new_id()
        assert (
            client.put(
                f"/api/designs/{design_id}", json={"project": packed(design_id, sha(kept))}
            ).status_code
            == 201
        )
        # A second account has the same bytes as its own copy: untouched by this cleanup.
        sign_up(client)
        upload(client, store, unused)
        other = account_id(client)

        async def run() -> int:
            engine = create_async_engine(database_url)
            try:
                connection = await asyncpg.connect(_asyncpg_dsn(database_url))
                try:
                    await connection.execute(
                        "UPDATE images SET created_at = now() - interval '2 days' "
                        "WHERE owner_id = $1 AND hash <> $2",
                        uuid.UUID(owner),
                        sha(recent),
                    )
                finally:
                    await connection.close()
                async with async_sessionmaker(engine, expire_on_commit=False)() as db:
                    return await collect_garbage(db, store, datetime.now(UTC), timedelta(hours=24))
            finally:
                await engine.dispose()

        assert asyncio.run(run()) == 1
        assert image_key(owner, sha(kept)) in store.objects
        assert image_key(owner, sha(recent)) in store.objects
        assert image_key(owner, sha(unused)) not in store.objects
        assert image_key(other, sha(unused)) in store.objects
        assert count(database_url, "images", "owner_id", owner) == 2


def test_storage_delete_prefix() -> None:
    store = MemoryObjectStore()
    store.put_raw("images/a/1", b"x", "image/png")
    store.put_raw("images/a/2", b"x", "image/png")
    store.put_raw("images/ab/1", b"x", "image/png")
    assert asyncio.run(store.delete_prefix("images/a/")) == 2
    assert list(store.objects) == ["images/ab/1"]
