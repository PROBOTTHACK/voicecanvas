"""Images kept in PostgreSQL (`storage_backend` "database", for Render + Neon): signed
links, the upload checks S3 would make, and the whole images API flow on top of it."""

import asyncio
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import asyncpg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import Settings, asyncpg_url
from app.main import create_app
from app.storage.database_store import DatabaseObjectStore, Grant, TokenSigner
from app.storage.objects import checksum_of_hex
from tests.conftest import _asyncpg_dsn
from tests.test_designs import OURS, PASSWORD, new_id, sign_up
from tests.test_images import PNG, packed, sha

SECRET = "test-secret-key"


# --- Tokens ----------------------------------------------------------------------------


def test_tokens_round_trip_and_refuse_tampering() -> None:
    now = [1_000.0]
    signer = TokenSigner(b"k", clock=lambda: now[0])
    grant = Grant("put", "images/a/b", 1_300, "image/png", 10, "c2hh")
    token = signer.sign(grant)
    assert signer.verify(token, "put") == grant
    assert signer.verify(token, "get") is None  # another action
    assert TokenSigner(b"other").verify(token, "put") is None  # another key
    payload, _, mac = token.partition(".")
    assert (
        signer.verify(payload[:-1] + ("A" if payload[-1] != "A" else "B") + "." + mac, "put")
        is None
    )
    assert signer.verify("garbage", "put") is None
    assert signer.verify("", "put") is None
    now[0] = 1_301.0
    assert signer.verify(token, "put") is None  # expired


def test_neon_urls_are_taken_as_pasted() -> None:
    neon = "postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/db?sslmode=require&channel_binding=require"
    assert (
        asyncpg_url(neon)
        == "postgresql+asyncpg://u:p@ep-x.eu-central-1.aws.neon.tech/db?ssl=require"
    )
    assert asyncpg_url("postgres://u:p@h/db").startswith("postgresql+asyncpg://")
    local = "postgresql+asyncpg://voicecanvas:voicecanvas@localhost:5433/voicecanvas"
    assert asyncpg_url(local) == local
    assert Settings(_env_file=None, database_url=neon).database_url.endswith("?ssl=require")


def test_render_address_is_the_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://vc.onrender.com")
    settings = Settings(_env_file=None)
    assert settings.public_url == "https://vc.onrender.com"
    assert settings.cors_origins == ["https://vc.onrender.com"]
    monkeypatch.setenv("VOICECANVAS_PUBLIC_URL", "https://own.example")
    assert Settings(_env_file=None).public_url == "https://own.example"


# --- The images API on database storage ------------------------------------------------


@contextmanager
def db_client(database_url: str, **overrides: Any) -> Iterator[TestClient]:
    settings = Settings(
        _env_file=None,
        database_url=database_url,
        storage_backend="database",
        secret_key=SECRET,
        **overrides,
    )
    app = create_app(settings)
    assert isinstance(app.state.object_store, DatabaseObjectStore)
    with TestClient(app, headers=OURS) as client:
        sign_up(client)
        yield client


def ask(client: TestClient, data: bytes, mime: str = "image/png") -> dict[str, Any]:
    asked = client.post(f"/api/images/{sha(data)}/upload", json={"mime": mime, "size": len(data)})
    assert asked.status_code == 200
    body: dict[str, Any] = asked.json()
    return body


def put(client: TestClient, url: str, data: bytes, headers: dict[str, str]) -> int:
    # The browser's PUT with exactly the signed headers (its cookie is ignored there).
    return client.put(url, content=data, headers=headers).status_code


def blob_count(database_url: str) -> int:
    async def run() -> int:
        connection = await asyncpg.connect(_asyncpg_dsn(database_url))
        try:
            return int(await connection.fetchval("SELECT count(*) FROM image_blobs"))
        finally:
            await connection.close()

    return asyncio.run(run())


def test_upload_confirm_download_and_delete(database_url: str) -> None:
    with db_client(database_url) as client:
        before = blob_count(database_url)
        body = ask(client, PNG)
        assert body["exists"] is False
        assert body["url"].startswith("/api/blobs/")
        headers = body["headers"]
        assert headers == {
            "Content-Type": "image/png",
            "x-amz-checksum-sha256": checksum_of_hex(sha(PNG)),
        }
        # Refused like S3 refuses a presigned PUT that doesn't match.
        assert put(client, body["url"], PNG + b"x", headers) == 400
        assert put(client, body["url"], PNG[:-1], headers) == 400
        assert put(client, body["url"], PNG, {**headers, "Content-Type": "image/gif"}) == 400
        assert (
            put(
                client,
                body["url"],
                PNG,
                {**headers, "x-amz-checksum-sha256": checksum_of_hex(sha(b"x"))},
            )
            == 400
        )
        assert put(client, body["url"] + "x", PNG, headers) == 403
        assert client.post(f"/api/images/{sha(PNG)}/confirm").status_code == 422  # not stored
        assert put(client, body["url"], PNG, headers) == 204
        assert client.post(f"/api/images/{sha(PNG)}/confirm").status_code == 204
        assert blob_count(database_url) == before + 1

        got = client.get(f"/api/images/{sha(PNG)}", follow_redirects=False)
        assert got.status_code == 302
        location = got.headers["location"]
        assert location.startswith("/api/blobs/")
        blob = client.get(location)
        assert blob.status_code == 200
        assert blob.content == PNG
        assert blob.headers["content-type"] == "image/png"
        assert blob.headers["x-content-type-options"] == "nosniff"
        # A download link doesn't upload, and an upload link doesn't download.
        assert put(client, location, PNG, headers) == 403
        assert client.get(body["url"]).status_code == 403
        # Followed like the browser does.
        assert client.get(f"/api/images/{sha(PNG)}").content == PNG

        # A design refers to it; deleting the account removes the stored bytes too.
        design_id = new_id()
        saved = client.put(
            f"/api/designs/{design_id}", json={"project": packed(design_id, sha(PNG))}
        )
        assert saved.status_code == 201, saved.text
        deleted = client.request("DELETE", "/api/auth/account", json={"password": PASSWORD})
        assert deleted.status_code in (200, 204), deleted.text
        assert blob_count(database_url) == before


def test_blob_routes_are_off_with_s3(database_url: str) -> None:
    settings = Settings(_env_file=None, database_url=database_url)
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/blobs/anything").status_code == 404


def test_delete_prefix_only_touches_that_owner(database_url: str) -> None:
    async def run() -> tuple[int, bool, bool]:
        engine = create_async_engine(database_url)
        store = DatabaseObjectStore(async_sessionmaker(engine), TokenSigner(b"k"), 60)
        try:
            await store.put("images/a_1/x", "image/png", b"1")
            await store.put("images/a%1/y", "image/png", b"2")
            await store.put("images/b/z", "image/png", b"3")
            removed = await store.delete_prefix("images/a_1/")
            return (
                removed,
                await store.head("images/a%1/y") is not None,
                await store.head("images/b/z") is not None,
            )
        finally:
            await store.delete_prefix("images/")
            await engine.dispose()

    assert asyncio.run(run()) == (1, True, True)


# --- Security headers ------------------------------------------------------------------


def test_security_headers_in_production_only(database_url: str) -> None:
    production = Settings(_env_file=None, database_url=database_url, app_env="production")
    with TestClient(create_app(production)) as client:
        headers = client.get("/api/health").headers
        assert headers["strict-transport-security"] == "max-age=31536000"
        assert headers["x-frame-options"] == "DENY"
        assert "connect-src 'self';" in headers["content-security-policy"]
        assert "microphone=(self)" in headers["permissions-policy"]
    development = Settings(_env_file=None, database_url=database_url)
    with TestClient(create_app(development)) as client:
        assert "content-security-policy" not in client.get("/api/health").headers
