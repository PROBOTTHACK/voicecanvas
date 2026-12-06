"""Uploaded images kept in an account (P-5), each stored once by the SHA-256 of its bytes.

The bytes never pass through this server. To upload, the browser asks which of a design's
images the account lacks (`/missing`), asks for a presigned upload URL for each
(`/{hash}/upload`), PUTs the bytes straight to object storage, then confirms
(`/{hash}/confirm`). The URL is signed for the type, the size and the SHA-256, so storage
refuses bytes that don't match the hash. Confirm reads the object back and records it only
when everything matches. To download, `GET /{hash}` redirects to a short-lived presigned
URL.

Everything is scoped to the signed-in owner: objects live under `images/<owner_id>/`, and
someone else's image answers 404. Failures are a plain `{"detail": ...}`; a database or
storage outage is a calm 503.
"""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import current_user
from app.api.errors import database_errors
from app.api.rate_limit import RateLimiter
from app.auth.guard import require_same_origin
from app.config import Settings
from app.db.engine import session as db_session
from app.db.models import Image, User
from app.storage.objects import ObjectStore, StorageUnavailable, checksum_of_hex, image_key

router = APIRouter(prefix="/images", dependencies=[Depends(require_same_origin)])

HASH_PATTERN = r"^[0-9a-f]{64}$"
MAX_HASHES = 500
# The editor's IMAGE_MIME_TYPES (frontend/src/types/document.ts).
ImageMime = Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
IMAGE_MIMES = frozenset({"image/png", "image/jpeg", "image/webp", "image/gif"})

MESSAGES = {
    "unavailable": (
        "Images can't be saved to your account right now. They're still saved in this browser."
    ),
    "not_found": "This image wasn't found.",
    "not_uploaded": "The image wasn't uploaded.",
    "mismatch": "The uploaded image didn't match. Try again.",
    "too_many_writes": "Too many uploads in a short time. Wait a moment and try again.",
}

ImageHash = Annotated[str, Path(pattern=HASH_PATTERN)]
Db = Annotated[AsyncSession, Depends(db_session)]
HexHash = Annotated[str, StringConstraints(pattern=HASH_PATTERN)]


class MissingBody(BaseModel):
    hashes: list[HexHash] = Field(max_length=MAX_HASHES)


class UploadBody(BaseModel):
    mime: ImageMime
    size: int = Field(ge=0)


async def _owner_id(user: Annotated[User, Depends(current_user)]) -> uuid.UUID:
    return user.id


Owner = Annotated[uuid.UUID, Depends(_owner_id)]


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def _store(request: Request) -> ObjectStore:
    store: ObjectStore = request.app.state.object_store
    return store


@asynccontextmanager
async def _unavailable() -> AsyncIterator[None]:
    """A database or storage failure becomes a calm 503."""
    try:
        async with database_errors(MESSAGES["unavailable"]):
            yield
    except StorageUnavailable as error:
        raise HTTPException(status_code=503, detail=MESSAGES["unavailable"]) from error


def _allow_write(request: Request, owner: uuid.UUID) -> None:
    limiter: RateLimiter = request.app.state.image_write_limiter
    if not limiter.allow(str(owner)):
        raise HTTPException(status_code=429, detail=MESSAGES["too_many_writes"])


async def _has(db: AsyncSession, owner: uuid.UUID, image_hash: str) -> bool:
    found = await db.scalar(
        select(Image.hash).where(Image.owner_id == owner, Image.hash == image_hash)
    )
    return found is not None


async def stored_hashes(db: AsyncSession, owner: uuid.UUID, hashes: set[str]) -> set[str]:
    """Which of `hashes` the owner has (uploaded and confirmed)."""
    if not hashes:
        return set()
    rows = await db.scalars(
        select(Image.hash).where(Image.owner_id == owner, Image.hash.in_(hashes))
    )
    return set(rows)


@router.post("/missing")
async def missing(body: MissingBody, owner: Owner, db: Db) -> Response:
    """`{missing}`: the given hashes the account doesn't have yet, in the order given."""
    wanted = list(dict.fromkeys(body.hashes))
    async with _unavailable():
        have = await stored_hashes(db, owner, set(wanted))
    return JSONResponse({"missing": [hex_hash for hex_hash in wanted if hex_hash not in have]})


@router.post("/{image_hash}/upload")
async def upload(
    image_hash: ImageHash, body: UploadBody, request: Request, owner: Owner, db: Db
) -> Response:
    """`{exists: true}` when the account has it already, else `{exists: false, url, headers}`:
    PUT the bytes to `url` with exactly `headers`."""
    settings = _settings(request)
    if body.size > settings.max_image_bytes:
        limit = settings.max_image_bytes / (1024 * 1024)
        too_large = f"This image is too large (limit {limit:g} MB)."
        raise HTTPException(status_code=413, detail=too_large)
    _allow_write(request, owner)
    async with _unavailable():
        if await _has(db, owner, image_hash):
            return JSONResponse({"exists": True})
        used = await db.scalar(
            select(func.coalesce(func.sum(Image.size_bytes), 0)).where(Image.owner_id == owner)
        )
        if (used or 0) + body.size > settings.max_account_image_bytes:
            limit = settings.max_account_image_bytes / (1024 * 1024)
            full = (
                f"Your account's image storage is full ({limit:g} MB). "
                "Delete designs with images you no longer need."
            )
            raise HTTPException(status_code=413, detail=full)
        target = await _store(request).presign_put(
            image_key(owner, image_hash), body.mime, body.size, checksum_of_hex(image_hash)
        )
    return JSONResponse({"exists": False, "url": target.url, "headers": target.headers})


@router.post("/{image_hash}/confirm", status_code=204)
async def confirm(image_hash: ImageHash, request: Request, owner: Owner, db: Db) -> Response:
    """Records an uploaded image once storage holds exactly these bytes."""
    settings = _settings(request)
    store = _store(request)
    key = image_key(owner, image_hash)
    async with _unavailable():
        if await _has(db, owner, image_hash):
            return Response(status_code=204)
        stored = await store.head(key)
        if stored is None:
            raise HTTPException(status_code=422, detail=MESSAGES["not_uploaded"])
        mime = stored.content_type.split(";")[0].strip().lower()
        if (
            stored.checksum_sha256 != checksum_of_hex(image_hash)
            or stored.size > settings.max_image_bytes
            or mime not in IMAGE_MIMES
        ):
            await store.delete(key)
            raise HTTPException(status_code=422, detail=MESSAGES["mismatch"])
        statement = (
            insert(Image)
            .values(owner_id=owner, hash=image_hash, mime=mime, size_bytes=stored.size)
            .on_conflict_do_nothing(index_elements=[Image.owner_id, Image.hash])
        )
        await db.execute(statement)
        await db.commit()
    return Response(status_code=204)


@router.get("/{image_hash}")
async def download(image_hash: ImageHash, request: Request, owner: Owner, db: Db) -> Response:
    """302 to a short-lived presigned URL for the bytes."""
    async with _unavailable():
        if not await _has(db, owner, image_hash):
            raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
        url = await _store(request).presign_get(image_key(owner, image_hash))
    return RedirectResponse(url, status_code=302, headers={"Cache-Control": "no-store"})
