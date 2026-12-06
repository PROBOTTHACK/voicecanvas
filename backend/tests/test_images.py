"""P-5: images kept once per account in object storage (in-memory storage, real database)."""

import asyncio
import hashlib
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import asyncpg
import pytest
from fastapi.testclient import TestClient

from app.auth.sessions import COOKIE_NAME
from app.config import Settings
from app.main import create_app
from app.storage.objects import MemoryObjectStore, image_key
from tests.conftest import _asyncpg_dsn
from tests.test_designs import OURS, new_id, project, sign_up, use

PNG = b"\x89PNG\r\n\x1a\n" + bytes(range(256))


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def packed(design_id: str, *hashes: str) -> dict[str, Any]:
    """A packed (version 4) design whose assets refer to these images."""
    body = project(design_id)
    body["version"] = 4
    body["document"]["assets"] = {
        f"asset-{index}": {
            "id": f"asset-{index}",
            "name": "photo.png",
            "mime": "image/png",
            "image": f"sha256:{image_hash}",
            "width": 16,
            "height": 16,
        }
        for index, image_hash in enumerate(hashes)
    }
    return body


@contextmanager
def app_client(
    database_url: str, **overrides: Any
) -> Iterator[tuple[TestClient, MemoryObjectStore]]:
    store = MemoryObjectStore()
    settings = Settings(_env_file=None, database_url=database_url, **overrides)
    with TestClient(create_app(settings, object_store=store), headers=OURS) as client:
        sign_up(client)
        yield client, store


@pytest.fixture
def signed_in(database_url: str) -> Iterator[tuple[TestClient, MemoryObjectStore]]:
    with app_client(database_url) as pair:
        yield pair


def upload(
    client: TestClient, store: MemoryObjectStore, data: bytes, mime: str = "image/png"
) -> None:
    """The browser's whole upload: ask, PUT to storage, confirm."""
    image_hash = sha(data)
    asked = client.post(f"/api/images/{image_hash}/upload", json={"mime": mime, "size": len(data)})
    assert asked.status_code == 200
    if asked.json()["exists"]:
        return
    assert store.upload(asked.json()["url"], data, asked.json()["headers"])
    assert client.post(f"/api/images/{image_hash}/confirm").status_code == 204


def missing(client: TestClient, *hashes: str) -> Any:
    return client.post("/api/images/missing", json={"hashes": list(hashes)})


# --- Flows ---------------------------------------------------------------------------


def test_upload_confirm_and_download(signed_in: tuple[TestClient, MemoryObjectStore]) -> None:
    client, store = signed_in
    image_hash = sha(PNG)
    assert missing(client, image_hash).json() == {"missing": [image_hash]}

    asked = client.post(
        f"/api/images/{image_hash}/upload", json={"mime": "image/png", "size": len(PNG)}
    )
    assert asked.status_code == 200
    body = asked.json()
    assert body["exists"] is False
    assert body["headers"]["Content-Type"] == "image/png"
    assert "x-amz-checksum-sha256" in body["headers"]
    # Storage refuses bytes that don't match the hash, the type or the size.
    assert not store.upload(body["url"], PNG + b"x", body["headers"])
    assert not store.upload(body["url"], PNG, {**body["headers"], "Content-Type": "image/gif"})
    assert store.upload(body["url"], PNG, body["headers"])

    assert missing(client, image_hash).json() == {"missing": [image_hash]}  # not confirmed yet
    assert client.post(f"/api/images/{image_hash}/confirm").status_code == 204
    assert client.post(f"/api/images/{image_hash}/confirm").status_code == 204  # idempotent
    assert missing(client, image_hash).json() == {"missing": []}

    got = client.get(f"/api/images/{image_hash}", follow_redirects=False)
    assert got.status_code == 302
    assert got.headers["location"].startswith("memory://get/images/")
    assert got.headers["location"].endswith(image_hash)
    assert got.headers["cache-control"] == "no-store"

    # Already in the account: no second upload.
    again = client.post(
        f"/api/images/{image_hash}/upload", json={"mime": "image/png", "size": len(PNG)}
    )
    assert again.json() == {"exists": True}


def test_missing_keeps_order_and_removes_repeats(
    signed_in: tuple[TestClient, MemoryObjectStore],
) -> None:
    client, store = signed_in
    first, second = PNG, PNG + b"2"
    upload(client, store, first)
    result = missing(client, sha(second), sha(first), sha(second))
    assert result.json() == {"missing": [sha(second)]}
    assert missing(client).json() == {"missing": []}


def test_confirm_refuses_what_isnt_there_or_doesnt_match(database_url: str) -> None:
    with app_client(database_url) as (client, store):
        image_hash = sha(PNG)
        none = client.post(f"/api/images/{image_hash}/confirm")
        assert none.status_code == 422
        assert none.json()["detail"] == "The image wasn't uploaded."

        owner = client.get("/api/auth/me").json()["account"]["id"]
        key = image_key(owner, image_hash)
        # Storage that didn't check: other bytes under this hash are deleted, not recorded.
        store.put_raw(key, b"something else", "image/png")
        wrong = client.post(f"/api/images/{image_hash}/confirm")
        assert wrong.status_code == 422
        assert wrong.json()["detail"] == "The uploaded image didn't match. Try again."
        assert key not in store.objects
        # Right bytes, but not an image type the editor accepts.
        store.put_raw(key, PNG, "image/svg+xml")
        assert client.post(f"/api/images/{image_hash}/confirm").status_code == 422
        assert missing(client, image_hash).json() == {"missing": [image_hash]}

    with app_client(database_url, max_image_bytes=100) as (client, store):
        owner = client.get("/api/auth/me").json()["account"]["id"]
        store.put_raw(image_key(owner, sha(PNG)), PNG, "image/png")
        assert client.post(f"/api/images/{sha(PNG)}/confirm").status_code == 422


def test_upload_limits_and_malformed_requests(database_url: str) -> None:
    with app_client(database_url, max_image_bytes=1024 * 1024) as (client, _store):
        image_hash = sha(PNG)
        too_big = client.post(
            f"/api/images/{image_hash}/upload", json={"mime": "image/png", "size": 1024 * 1024 + 1}
        )
        assert too_big.status_code == 413
        assert too_big.json()["detail"] == "This image is too large (limit 1 MB)."
        for body in [{"mime": "image/svg+xml", "size": 10}, {"mime": "image/png", "size": -1}, {}]:
            response = client.post(f"/api/images/{image_hash}/upload", json=body)
            assert response.status_code == 422
            assert response.json()["detail"] == "The request was malformed."
        assert (
            client.post(
                "/api/images/NOT-A-HASH/upload", json={"mime": "image/png", "size": 1}
            ).status_code
            == 422
        )
        assert client.get(f"/api/images/{image_hash.upper()}").status_code == 422
        assert missing(client, "abc").status_code == 422
        assert missing(client, *([image_hash] * 501)).status_code == 422


def test_uploads_are_rate_limited_per_account(database_url: str) -> None:
    with app_client(database_url, design_writes_per_minute=2) as (client, _store):
        body = {"mime": "image/png", "size": len(PNG)}

        def ask() -> Any:
            return client.post(f"/api/images/{sha(PNG)}/upload", json=body)

        assert [ask().status_code for _ in range(3)] == [200, 200, 429]
        assert "Too many uploads" in ask().json()["detail"]


# --- Owners --------------------------------------------------------------------------


def test_images_are_kept_per_account(signed_in: tuple[TestClient, MemoryObjectStore]) -> None:
    client, store = signed_in
    first_owner = client.cookies.get(COOKIE_NAME)
    upload(client, store, PNG)
    image_hash = sha(PNG)

    second_owner = sign_up(client)
    assert client.get(f"/api/images/{image_hash}", follow_redirects=False).status_code == 404
    assert missing(client, image_hash).json() == {"missing": [image_hash]}
    # Confirming can't claim the first account's object: each account has its own keys.
    assert client.post(f"/api/images/{image_hash}/confirm").status_code == 422
    # A design can't refer to someone else's image either.
    design_id = new_id()
    refused = client.put(
        f"/api/designs/{design_id}", json={"project": packed(design_id, image_hash)}
    )
    assert refused.status_code == 422

    upload(client, store, PNG)
    assert len([key for key in store.objects if key.endswith(image_hash)]) == 2
    use(client, first_owner)
    assert missing(client, image_hash).json() == {"missing": []}
    use(client, second_owner)


def test_signed_out_and_foreign_origin(database_url: str) -> None:
    settings = Settings(_env_file=None, database_url=database_url)
    with TestClient(create_app(settings, object_store=MemoryObjectStore()), headers=OURS) as client:
        image_hash = sha(PNG)
        assert missing(client, image_hash).status_code == 401
        assert client.get(f"/api/images/{image_hash}").status_code == 401
        sign_up(client)
        foreign = client.post(
            "/api/images/missing",
            json={"hashes": [image_hash]},
            headers={"Origin": "https://evil.example"},
        )
        assert foreign.status_code == 403
        bare = client.post(f"/api/images/{image_hash}/confirm", headers={"Origin": ""})
        assert bare.status_code == 403


def test_storage_down_is_a_calm_503(signed_in: tuple[TestClient, MemoryObjectStore]) -> None:
    client, store = signed_in
    upload(client, store, PNG)
    store.down = True
    image_hash = sha(PNG + b"new")
    asked = client.post(f"/api/images/{image_hash}/upload", json={"mime": "image/png", "size": 4})
    assert asked.status_code == 503
    assert "still saved in this browser" in asked.json()["detail"]
    assert client.post(f"/api/images/{image_hash}/confirm").status_code == 503
    assert client.get(f"/api/images/{sha(PNG)}", follow_redirects=False).status_code == 503
    # Knowing what is uploaded needs only the database.
    assert missing(client, sha(PNG)).json() == {"missing": []}


def test_database_down_is_a_calm_503() -> None:
    settings = Settings(_env_file=None, database_url="postgresql+asyncpg://x:y@127.0.0.1:1/none")
    with TestClient(create_app(settings, object_store=MemoryObjectStore()), headers=OURS) as client:
        client.cookies.set(COOKIE_NAME, "some-token", path="/api")
        response = missing(client, sha(PNG))
        assert response.status_code == 503


# --- Packed designs ------------------------------------------------------------------


def test_packed_design_needs_its_images_uploaded(
    signed_in: tuple[TestClient, MemoryObjectStore],
) -> None:
    client, store = signed_in
    design_id = new_id()
    image_hash = sha(PNG)
    body = packed(design_id, image_hash, image_hash)

    refused = client.put(f"/api/designs/{design_id}", json={"project": body})
    assert refused.status_code == 422
    assert refused.json()["detail"] == "Some of this design's images haven't been uploaded yet."

    upload(client, store, PNG)
    created = client.put(f"/api/designs/{design_id}", json={"project": body})
    assert created.status_code == 201
    assert client.get(f"/api/designs/{design_id}").json()["project"] == body

    # An update adding an image not uploaded is refused; the stored design stays.
    other = sha(PNG + b"other")
    stale = client.put(
        f"/api/designs/{design_id}",
        json={"project": packed(design_id, image_hash, other)},
        headers={"If-Match": '"1"'},
    )
    assert stale.status_code == 422
    assert client.get(f"/api/designs/{design_id}").json()["summary"]["revision"] == 1


def test_packed_design_envelope(signed_in: tuple[TestClient, MemoryObjectStore]) -> None:
    client, _store = signed_in
    design_id = new_id()
    good = packed(design_id)
    assert client.put(f"/api/designs/{design_id}", json={"project": good}).status_code == 201

    other = new_id()
    cases: list[Any] = [
        {"x": {"id": "x", "dataUrl": "data:image/png;base64,"}},  # embedded image in v4
        {"x": {"id": "x", "image": "sha256:" + "A" * 64}},
        {"x": {"id": "x", "image": "md5:" + "a" * 64}},
        {"x": "sha256:" + "a" * 64},
    ]
    for assets in cases:
        body = packed(other)
        body["document"]["assets"] = assets
        response = client.put(f"/api/designs/{other}", json={"project": body})
        assert response.status_code == 422, assets
        assert response.json()["detail"] == "This design's images are damaged."
    body = packed(other)
    body["document"]["assets"] = []
    assert client.put(f"/api/designs/{other}", json={"project": body}).status_code == 422

    # Version 3 designs with embedded images are still accepted (repacked on the next save).
    legacy = project(other)
    legacy["document"]["assets"] = {"x": {"id": "x", "dataUrl": "data:image/png;base64,AAAA"}}
    assert client.put(f"/api/designs/{other}", json={"project": legacy}).status_code == 201


def test_deleting_an_account_deletes_its_image_rows(
    database_url: str, signed_in: tuple[TestClient, MemoryObjectStore]
) -> None:
    client, store = signed_in
    upload(client, store, PNG)
    account_id = uuid.UUID(client.get("/api/auth/me").json()["account"]["id"])

    async def remaining() -> int:
        connection = await asyncpg.connect(_asyncpg_dsn(database_url))
        try:
            await connection.execute("DELETE FROM users WHERE id = $1", account_id)
            count: int = await connection.fetchval(
                "SELECT count(*) FROM images WHERE owner_id = $1", account_id
            )
            return count
        finally:
            await connection.close()

    assert asyncio.run(remaining()) == 0
