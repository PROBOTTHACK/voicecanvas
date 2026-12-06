"""Image bytes kept in PostgreSQL, behind the same interface as S3 storage
(app/storage/objects.py), for free hosting with no object storage (Render + Neon).

The browser's flow doesn't change: it gets an upload URL, PUTs the bytes with the signed
headers, confirms, and downloads through a redirect. Here the URLs point at this app
(`/api/blobs/<token>`, app/api/blobs.py). A token is signed with HMAC-SHA256 and says what
it allows: upload exactly one key with one type, size and SHA-256, or download one key,
until it expires. Uploads therefore get the same checks S3 makes, and nobody can read or
write a key without a token the server handed out to its owner.
"""

import base64
import binascii
import hashlib
import hmac
import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import ColumnElement, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import ImageBlob
from app.storage.objects import StorageUnavailable, StoredObject, UploadTarget

BLOBS_PATH = "/api/blobs/"


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


@dataclass(frozen=True)
class Grant:
    """What a token allows. For a download only `key` matters."""

    action: Literal["put", "get"]
    key: str
    expires: int
    content_type: str = ""
    size: int = 0
    checksum_sha256: str = ""


class TokenSigner:
    def __init__(self, secret: bytes, clock: Callable[[], float] = time.time) -> None:
        self._secret = secret
        self._clock = clock

    def _mac(self, payload: str) -> str:
        return _b64(hmac.new(self._secret, payload.encode("ascii"), hashlib.sha256).digest())

    def sign(self, grant: Grant) -> str:
        payload = _b64(
            json.dumps(
                {
                    "a": grant.action,
                    "k": grant.key,
                    "e": grant.expires,
                    "t": grant.content_type,
                    "s": grant.size,
                    "c": grant.checksum_sha256,
                },
                separators=(",", ":"),
            ).encode("utf-8")
        )
        return f"{payload}.{self._mac(payload)}"

    def verify(self, token: str, action: Literal["put", "get"]) -> Grant | None:
        """The grant, or None when the token is forged, malformed, expired or for another
        action."""
        payload, _, mac = token.partition(".")
        if not payload or not hmac.compare_digest(mac, self._mac(payload)):
            return None
        try:
            fields = json.loads(_unb64(payload))
            grant = Grant(
                action=fields["a"],
                key=str(fields["k"]),
                expires=int(fields["e"]),
                content_type=str(fields["t"]),
                size=int(fields["s"]),
                checksum_sha256=str(fields["c"]),
            )
        except (ValueError, KeyError, TypeError, binascii.Error):
            return None
        if grant.action != action or grant.expires < self._clock():
            return None
        return grant

    def expiry(self, seconds: int) -> int:
        return int(self._clock()) + seconds


def checksum_of(data: bytes) -> str:
    return base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


class DatabaseObjectStore:
    """`ObjectStore` on the `image_blobs` table."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        signer: TokenSigner,
        url_seconds: int,
    ) -> None:
        self._sessions = session_factory
        self._signer = signer
        self._seconds = url_seconds

    @property
    def signer(self) -> TokenSigner:
        return self._signer

    async def presign_put(
        self, key: str, content_type: str, size: int, checksum_sha256: str
    ) -> UploadTarget:
        expires = self._signer.expiry(self._seconds)
        grant = Grant("put", key, expires, content_type, size, checksum_sha256)
        return UploadTarget(
            url=BLOBS_PATH + self._signer.sign(grant),
            headers={"Content-Type": content_type, "x-amz-checksum-sha256": checksum_sha256},
        )

    async def presign_get(self, key: str) -> str:
        return BLOBS_PATH + self._signer.sign(Grant("get", key, self._signer.expiry(self._seconds)))

    async def put(self, key: str, content_type: str, data: bytes) -> None:
        values = {
            "key": key,
            "content_type": content_type,
            "size": len(data),
            "checksum_sha256": checksum_of(data),
            "data": data,
        }
        statement = insert(ImageBlob).values(**values)
        statement = statement.on_conflict_do_update(
            index_elements=[ImageBlob.key],
            set_={name: statement.excluded[name] for name in values if name != "key"},
        )
        try:
            async with self._sessions() as db:
                await db.execute(statement)
                await db.commit()
        except (SQLAlchemyError, OSError) as error:
            raise StorageUnavailable(str(error)) from error

    async def get(self, key: str) -> tuple[bytes, str] | None:
        try:
            async with self._sessions() as db:
                row = (
                    await db.execute(
                        select(ImageBlob.data, ImageBlob.content_type).where(ImageBlob.key == key)
                    )
                ).first()
        except (SQLAlchemyError, OSError) as error:
            raise StorageUnavailable(str(error)) from error
        return None if row is None else (bytes(row[0]), str(row[1]))

    async def head(self, key: str) -> StoredObject | None:
        try:
            async with self._sessions() as db:
                row = (
                    await db.execute(
                        select(
                            ImageBlob.size, ImageBlob.content_type, ImageBlob.checksum_sha256
                        ).where(ImageBlob.key == key)
                    )
                ).first()
        except (SQLAlchemyError, OSError) as error:
            raise StorageUnavailable(str(error)) from error
        if row is None:
            return None
        return StoredObject(size=row[0], content_type=row[1], checksum_sha256=row[2])

    async def delete(self, key: str) -> None:
        await self._delete(ImageBlob.key == key)

    async def delete_prefix(self, prefix: str) -> int:
        return await self._delete(ImageBlob.key.startswith(prefix, autoescape=True))

    async def _delete(self, condition: ColumnElement[bool]) -> int:
        try:
            async with self._sessions() as db:
                result = await db.execute(delete(ImageBlob).where(condition))
                await db.commit()
        except (SQLAlchemyError, OSError) as error:
            raise StorageUnavailable(str(error)) from error
        return int(getattr(result, "rowcount", 0) or 0)
