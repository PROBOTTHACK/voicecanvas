"""P-5: the S3 object store against real S3-compatible storage (`docker compose up -d storage`).

Skipped with a visible reason when the storage isn't running. Each run works under its own
random owner prefix and deletes what it wrote.
"""

import asyncio
import hashlib
import os
import uuid

import httpx
import pytest

from app.config import Settings
from app.storage.objects import S3ObjectStore, StorageUnavailable, checksum_of_hex, image_key

ENDPOINT = os.environ.get("VOICECANVAS_TEST_STORAGE_URL", "http://localhost:9000")
NOT_RUNNING = (
    "Image storage isn't running: start it with `docker compose up -d storage` (repo root)"
)


@pytest.fixture(scope="module")
def store() -> S3ObjectStore:
    try:
        httpx.get(f"{ENDPOINT}/health", timeout=2)
    except httpx.HTTPError as error:
        pytest.skip(f"{NOT_RUNNING} ({type(error).__name__})")
    return S3ObjectStore(Settings(_env_file=None, storage_endpoint_url=ENDPOINT))


def test_presigned_upload_is_checked_by_storage(store: S3ObjectStore) -> None:
    data = b"\x89PNG\r\n\x1a\n" + uuid.uuid4().bytes * 64
    image_hash = hashlib.sha256(data).hexdigest()
    key = image_key(uuid.uuid4(), image_hash)

    async def run() -> None:
        assert await store.head(key) is None
        target = await store.presign_put(key, "image/png", len(data), checksum_of_hex(image_hash))
        async with httpx.AsyncClient() as http:
            wrong = await http.put(target.url, content=data[:-1] + b"!", headers=target.headers)
            assert wrong.status_code >= 400
            unsigned = await http.put(
                target.url, content=data, headers={"Content-Type": "image/png"}
            )
            assert unsigned.status_code >= 400
            assert await store.head(key) is None

            good = await http.put(target.url, content=data, headers=target.headers)
            assert good.status_code == 200
            stored = await store.head(key)
            assert stored is not None
            assert stored.size == len(data)
            assert stored.content_type == "image/png"
            assert stored.checksum_sha256 == checksum_of_hex(image_hash)

            got = await http.get(await store.presign_get(key))
            assert got.status_code == 200
            assert got.content == data
        await store.delete(key)
        assert await store.head(key) is None

    asyncio.run(run())


def test_unreachable_storage_raises_storage_unavailable() -> None:
    settings = Settings(
        _env_file=None, storage_endpoint_url="http://127.0.0.1:1", storage_timeout_seconds=1
    )
    with pytest.raises(StorageUnavailable):
        asyncio.run(S3ObjectStore(settings).head("images/x/y"))


def test_delete_prefix_removes_one_accounts_images(store: S3ObjectStore) -> None:
    owner, other = uuid.uuid4(), uuid.uuid4()

    async def run() -> None:
        async with httpx.AsyncClient() as http:
            for who, data in [(owner, b"a"), (owner, b"b"), (other, b"c")]:
                image_hash = hashlib.sha256(data).hexdigest()
                target = await store.presign_put(
                    image_key(who, image_hash), "image/png", len(data), checksum_of_hex(image_hash)
                )
                assert (
                    await http.put(target.url, content=data, headers=target.headers)
                ).status_code == 200
        assert await store.delete_prefix(f"images/{owner}/") == 2
        assert await store.head(image_key(owner, hashlib.sha256(b"a").hexdigest())) is None
        kept = image_key(other, hashlib.sha256(b"c").hexdigest())
        assert await store.head(kept) is not None
        await store.delete(kept)

    asyncio.run(run())
