"""Object storage behind one small interface: S3-compatible storage in the app (VersityGW in
development, Cloudflare R2 in production), memory in tests.

Browsers never send image bytes through this server. They upload and download with
short-lived presigned URLs. An upload URL is signed for one key, one content type, one
size and one SHA-256 checksum, so the storage itself refuses bytes that don't match the
hash the image is filed under. `head` reads back what was stored, so the server can check
an upload before it records it.
"""

import asyncio
import base64
import hashlib
from dataclasses import dataclass, field
from typing import Any, Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.config import Settings


class StorageUnavailable(Exception):
    """The storage couldn't be reached or answered with an error."""


@dataclass(frozen=True)
class UploadTarget:
    """Where and how the browser uploads: PUT `url` with exactly these headers."""

    url: str
    headers: dict[str, str]


@dataclass(frozen=True)
class StoredObject:
    size: int
    content_type: str
    # Base64 of the SHA-256 digest, as storage reports it (None when it has none).
    checksum_sha256: str | None


class ObjectStore(Protocol):
    async def presign_put(
        self, key: str, content_type: str, size: int, checksum_sha256: str
    ) -> UploadTarget: ...

    async def presign_get(self, key: str) -> str: ...

    async def head(self, key: str) -> StoredObject | None: ...

    async def delete(self, key: str) -> None: ...

    async def delete_prefix(self, prefix: str) -> int:
        """Deletes every object whose key starts with `prefix`; how many."""
        ...


def checksum_of_hex(hex_digest: str) -> str:
    """A hex SHA-256 as storage writes checksums: base64 of the raw digest."""
    return base64.b64encode(bytes.fromhex(hex_digest)).decode("ascii")


def owner_prefix(owner_id: object) -> str:
    """Every image of one account: `images/<owner id>/`."""
    return f"images/{owner_id}/"


def image_key(owner_id: object, image_hash: str) -> str:
    """Each account's images apart: `images/<owner id>/<sha256>`."""
    return f"images/{owner_id}/{image_hash}"


def _client(settings: Settings, endpoint: str) -> Any:
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=settings.storage_access_key,
        aws_secret_access_key=settings.storage_secret_key.get_secret_value(),
        region_name=settings.storage_region,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=settings.storage_timeout_seconds,
            read_timeout=settings.storage_timeout_seconds,
            retries={"max_attempts": 2},
            # Only the checksums asked for: an automatic CRC32 would have to be sent by
            # the browser too.
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


class S3ObjectStore:
    """Any S3-compatible storage. boto3 blocks, so its network calls run in a thread;
    signing a URL needs no network."""

    def __init__(self, settings: Settings) -> None:
        self._bucket = settings.storage_bucket
        self._expires = settings.image_url_seconds
        self._client = _client(settings, settings.storage_endpoint_url)
        # URLs are signed for the host browsers use.
        public = settings.storage_public_url or settings.storage_endpoint_url
        self._signer = (
            self._client if public == settings.storage_endpoint_url else _client(settings, public)
        )

    async def presign_put(
        self, key: str, content_type: str, size: int, checksum_sha256: str
    ) -> UploadTarget:
        url: str = self._signer.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self._bucket,
                "Key": key,
                "ContentType": content_type,
                "ContentLength": size,
                "ChecksumSHA256": checksum_sha256,
            },
            ExpiresIn=self._expires,
        )
        # Content-Length is set by the browser itself from the body.
        return UploadTarget(
            url=url,
            headers={"Content-Type": content_type, "x-amz-checksum-sha256": checksum_sha256},
        )

    async def presign_get(self, key: str) -> str:
        url: str = self._signer.generate_presigned_url(
            "get_object", Params={"Bucket": self._bucket, "Key": key}, ExpiresIn=self._expires
        )
        return url

    async def head(self, key: str) -> StoredObject | None:
        try:
            reply = await asyncio.to_thread(
                self._client.head_object, Bucket=self._bucket, Key=key, ChecksumMode="ENABLED"
            )
        except ClientError as error:
            status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
            if status == 404:
                return None
            raise StorageUnavailable(str(error)) from error
        except BotoCoreError as error:
            raise StorageUnavailable(str(error)) from error
        return StoredObject(
            size=int(reply.get("ContentLength", 0)),
            content_type=str(reply.get("ContentType", "")),
            checksum_sha256=reply.get("ChecksumSHA256"),
        )

    async def delete(self, key: str) -> None:
        try:
            await asyncio.to_thread(self._client.delete_object, Bucket=self._bucket, Key=key)
        except (ClientError, BotoCoreError) as error:
            raise StorageUnavailable(str(error)) from error

    async def delete_prefix(self, prefix: str) -> int:
        # One at a time: simple, and works on every S3-compatible store (batch deletes
        # need checksums some stores handle differently). Accounts hold few images.
        try:
            keys = await asyncio.to_thread(self._keys, prefix)
            for key in keys:
                await asyncio.to_thread(self._client.delete_object, Bucket=self._bucket, Key=key)
        except (ClientError, BotoCoreError) as error:
            raise StorageUnavailable(str(error)) from error
        return len(keys)

    def _keys(self, prefix: str) -> list[str]:
        keys: list[str] = []
        for page in self._client.get_paginator("list_objects_v2").paginate(
            Bucket=self._bucket, Prefix=prefix
        ):
            keys.extend(item["Key"] for item in page.get("Contents", []))
        return keys


@dataclass
class MemoryObjectStore:
    """Storage in memory for tests. `upload` plays the browser's PUT with the storage's own
    checks (the signed type, size and checksum); `down` makes every call fail."""

    objects: dict[str, tuple[bytes, str]] = field(default_factory=dict)
    signed: dict[str, tuple[UploadTarget, int]] = field(default_factory=dict)
    down: bool = False

    def _check(self) -> None:
        if self.down:
            raise StorageUnavailable("storage is down")

    async def presign_put(
        self, key: str, content_type: str, size: int, checksum_sha256: str
    ) -> UploadTarget:
        self._check()
        target = UploadTarget(
            url=f"memory://put/{key}",
            headers={"Content-Type": content_type, "x-amz-checksum-sha256": checksum_sha256},
        )
        self.signed[key] = (target, size)
        return target

    async def presign_get(self, key: str) -> str:
        self._check()
        return f"memory://get/{key}"

    async def head(self, key: str) -> StoredObject | None:
        self._check()
        stored = self.objects.get(key)
        if stored is None:
            return None
        data, content_type = stored
        checksum = base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")
        return StoredObject(size=len(data), content_type=content_type, checksum_sha256=checksum)

    async def delete(self, key: str) -> None:
        self._check()
        self.objects.pop(key, None)

    async def delete_prefix(self, prefix: str) -> int:
        self._check()
        keys = [key for key in self.objects if key.startswith(prefix)]
        for key in keys:
            del self.objects[key]
        return len(keys)

    def upload(self, url: str, data: bytes, headers: dict[str, str]) -> bool:
        """The browser's PUT: refused unless it matches what was signed."""
        key = url.removeprefix("memory://put/")
        signed = self.signed.get(key)
        if signed is None:
            return False
        target, size = signed
        if target.url != url or headers != target.headers or len(data) != size:
            return False
        checksum = base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")
        if checksum != headers["x-amz-checksum-sha256"]:
            return False
        self.objects[key] = (data, headers["Content-Type"])
        return True

    def put_raw(self, key: str, data: bytes, content_type: str) -> None:
        """Bytes stored without any check (storage that doesn't enforce the checksum)."""
        self.objects[key] = (data, content_type)
