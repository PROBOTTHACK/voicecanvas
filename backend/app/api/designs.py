"""Designs kept in an account (P-3): list, open, save, delete, and a thumbnail each.

Every query is filtered by the signed-in owner; someone else's design answers 404 (not
403), so its existence isn't revealed. Saves are revisioned: a save without `If-Match`
creates (201, or 409 when the id is taken), a save with `If-Match: "<revision>"` updates
only when that is still the stored revision (otherwise 409 with the current one), so two
tabs can't silently overwrite each other. The project object is stored as-is after an
envelope check (app/designs/envelope.py); the browser validates content when it opens it.
A packed design (version 4, P-5) is accepted only when every image it refers to was
uploaded to the account first (app/api/images.py).

Every failure is a plain `{"detail": ...}`. When the database is down these answer 503
and the rest of the app (drafts in the browser, voice) keeps working.
"""

import json
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import ColumnElement, Text, cast, delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import current_user
from app.api.errors import database_errors
from app.api.images import stored_hashes
from app.api.rate_limit import RateLimiter
from app.auth.guard import require_same_origin
from app.config import Settings
from app.db.engine import session as db_session
from app.db.models import Design, DesignThumbnail, User
from app.designs.envelope import (
    MAX_ID_LENGTH,
    DesignSummary,
    EnvelopeError,
    check_project,
    parse_save_body,
)

router = APIRouter(prefix="/designs", dependencies=[Depends(require_same_origin)])

MESSAGES = {
    "unavailable": (
        "Saved designs are unavailable right now. Your designs are still saved in this browser."
    ),
    "not_found": "This design wasn't found.",
    "exists": "A design with this id is already saved.",
    "conflict": "This design was changed somewhere else.",
    "malformed": "The request was malformed.",
    "too_many_writes": "Too many saves in a short time. Wait a moment and try again.",
    "thumbnail_type": "The thumbnail must be a PNG or JPEG image.",
    "images_missing": "Some of this design's images haven't been uploaded yet.",
}

THUMBNAIL_SIGNATURES = {
    "image/png": b"\x89PNG\r\n\x1a\n",
    "image/jpeg": b"\xff\xd8\xff",
}

DesignId = Annotated[str, Path(min_length=1, max_length=MAX_ID_LENGTH)]
Db = Annotated[AsyncSession, Depends(db_session)]


async def _owner_id(user: Annotated[User, Depends(current_user)]) -> uuid.UUID:
    # Only the id is used afterwards: a rollback expires loaded objects, and reading an
    # expired attribute would need a lazy load, which async sessions can't do.
    return user.id


Owner = Annotated[uuid.UUID, Depends(_owner_id)]


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def _size_text(limit: int) -> str:
    if limit >= 1024 * 1024:
        return f"{limit / (1024 * 1024):g} MB"
    if limit >= 1024:
        return f"{limit / 1024:g} KB"
    return f"{limit} bytes"


def _etag(revision: int) -> dict[str, str]:
    return {"ETag": f'"{revision}"'}


def _expected_revision(value: str) -> int:
    """`If-Match: "<revision>"` -> the revision (strong ETags only)."""
    tag = value.strip()
    if len(tag) < 3 or tag[0] != '"' or tag[-1] != '"' or not tag[1:-1].isdigit():
        raise HTTPException(status_code=422, detail=MESSAGES["malformed"])
    return int(tag[1:-1])


def _number(value: float) -> float | int:
    return int(value) if value.is_integer() else value


def _summary(
    design_id: str, summary: DesignSummary, revision: int, has_thumbnail: bool
) -> dict[str, Any]:
    return {
        "id": design_id,
        "name": summary.name,
        "width": _number(summary.width),
        "height": _number(summary.height),
        "updatedAt": summary.updated_at,
        "revision": revision,
        "hasThumbnail": has_thumbnail,
    }


def _mine(owner: uuid.UUID, design_id: str) -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    return Design.owner_id == owner, Design.id == design_id


def _has_thumbnail() -> ColumnElement[bool]:
    return exists().where(
        DesignThumbnail.owner_id == Design.owner_id, DesignThumbnail.design_id == Design.id
    )


SUMMARY_COLUMNS = (
    Design.id,
    Design.name,
    Design.width,
    Design.height,
    Design.updated_at,
    Design.revision,
)


async def _current_revision(db: AsyncSession, owner: uuid.UUID, design_id: str) -> int | None:
    return await db.scalar(select(Design.revision).where(*_mine(owner, design_id)))


def _allow_write(request: Request, owner: uuid.UUID) -> None:
    limiter: RateLimiter = request.app.state.design_write_limiter
    if not limiter.allow(str(owner)):
        raise HTTPException(status_code=429, detail=MESSAGES["too_many_writes"])


async def _read_limited(request: Request, limit: int, too_large: str) -> bytes:
    """The body, refused with 413 as soon as it is known to be over `limit` bytes."""
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > limit:
        raise HTTPException(status_code=413, detail=too_large)
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > limit:
            raise HTTPException(status_code=413, detail=too_large)
    return bytes(body)


@router.get("")
async def list_designs(owner: Owner, db: Db) -> Response:
    """The owner's designs, newest `updatedAt` first (summaries only, no content)."""
    async with database_errors(MESSAGES["unavailable"]):
        rows = await db.execute(
            select(*SUMMARY_COLUMNS, _has_thumbnail().label("has_thumbnail"))
            .where(Design.owner_id == owner)
            .order_by(Design.updated_at.desc(), Design.saved_at.desc())
        )
        designs = [
            _summary(
                design_id,
                DesignSummary(name=name, width=width, height=height, updated_at=updated_at),
                revision,
                has_thumbnail,
            )
            for design_id, name, width, height, updated_at, revision, has_thumbnail in rows
        ]
    return JSONResponse({"designs": designs})


@router.get("/{design_id}")
async def get_design(design_id: DesignId, owner: Owner, db: Db) -> Response:
    """`{summary, project}` with the revision as ETag. The project is sent as stored,
    without parsing it on the way out."""
    async with database_errors(MESSAGES["unavailable"]):
        row = (
            await db.execute(
                select(
                    *SUMMARY_COLUMNS,
                    _has_thumbnail().label("has_thumbnail"),
                    cast(Design.project, Text).label("project"),
                ).where(*_mine(owner, design_id))
            )
        ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
    _id, name, width, height, updated_at, revision, has_thumbnail, project_text = row
    summary = _summary(
        design_id,
        DesignSummary(name=name, width=width, height=height, updated_at=updated_at),
        revision,
        has_thumbnail,
    )
    content = f'{{"summary":{json.dumps(summary)},"project":{project_text}}}'
    return Response(content, media_type="application/json", headers=_etag(revision))


@router.put("/{design_id}")
async def save_design(design_id: DesignId, request: Request, owner: Owner, db: Db) -> Response:
    """Create (no `If-Match`) or update (`If-Match: "<revision>"`); body `{"project": ...}`."""
    settings = _settings(request)
    if_match = request.headers.get("if-match")
    expected = None if if_match is None else _expected_revision(if_match)
    _allow_write(request, owner)
    too_large = f"This design is too large to save (limit {_size_text(settings.max_design_bytes)})."
    body = await _read_limited(request, settings.max_design_bytes, too_large)
    try:
        project = parse_save_body(body)
        summary = check_project(project, design_id)
    except EnvelopeError as error:
        raise HTTPException(status_code=422, detail=error.message) from None

    async with database_errors(MESSAGES["unavailable"]):
        # A packed design (P-5) may refer only to images already in the account.
        if summary.images and await stored_hashes(db, owner, set(summary.images)) != summary.images:
            raise HTTPException(status_code=422, detail=MESSAGES["images_missing"])
        if expected is None:
            return await _create(db, owner, design_id, project, summary, len(body), settings)
        return await _update(db, owner, design_id, project, summary, len(body), expected)


async def _create(
    db: AsyncSession,
    owner: uuid.UUID,
    design_id: str,
    project: dict[str, Any],
    summary: DesignSummary,
    size: int,
    settings: Settings,
) -> Response:
    current = await _current_revision(db, owner, design_id)
    if current is not None:
        return _taken(current)
    count = await db.scalar(
        select(func.count()).select_from(Design).where(Design.owner_id == owner)
    )
    if (count or 0) >= settings.max_designs:
        raise HTTPException(
            status_code=403,
            detail=f"You've reached the limit of {settings.max_designs} designs. "
            "Delete some to save new ones.",
        )
    db.add(
        Design(
            owner_id=owner,
            id=design_id,
            name=summary.name,
            width=summary.width,
            height=summary.height,
            project=project,
            size_bytes=size,
            revision=1,
            updated_at=summary.updated_at,
        )
    )
    try:
        await db.commit()
    except IntegrityError:
        # Created at the same moment by another request.
        await db.rollback()
        current = await _current_revision(db, owner, design_id)
        if current is None:
            raise
        return _taken(current)
    return JSONResponse(
        {"summary": _summary(design_id, summary, 1, False)}, status_code=201, headers=_etag(1)
    )


def _taken(current: int) -> Response:
    return JSONResponse(
        {"detail": MESSAGES["exists"], "revision": current},
        status_code=409,
        headers=_etag(current),
    )


async def _update(
    db: AsyncSession,
    owner: uuid.UUID,
    design_id: str,
    project: dict[str, Any],
    summary: DesignSummary,
    size: int,
    expected: int,
) -> Response:
    # One conditional statement: two saves of the same revision can't both win.
    revision = (
        await db.execute(
            update(Design)
            .where(*_mine(owner, design_id), Design.revision == expected)
            .values(
                name=summary.name,
                width=summary.width,
                height=summary.height,
                project=project,
                size_bytes=size,
                updated_at=summary.updated_at,
                saved_at=func.now(),
                revision=Design.revision + 1,
            )
            .returning(Design.revision)
            .execution_options(synchronize_session=False)
        )
    ).scalar_one_or_none()
    if revision is None:
        await db.rollback()
        current = await _current_revision(db, owner, design_id)
        if current is None:
            raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
        return JSONResponse(
            {"detail": MESSAGES["conflict"], "revision": current},
            status_code=409,
            headers=_etag(current),
        )
    await db.commit()
    has_thumbnail = bool(
        await db.scalar(
            select(
                exists().where(
                    DesignThumbnail.owner_id == owner, DesignThumbnail.design_id == design_id
                )
            )
        )
    )
    return JSONResponse(
        {"summary": _summary(design_id, summary, revision, has_thumbnail)},
        headers=_etag(revision),
    )


@router.delete("/{design_id}", status_code=204)
async def delete_design(design_id: DesignId, request: Request, owner: Owner, db: Db) -> Response:
    """Deletes the design and its thumbnail."""
    _allow_write(request, owner)
    async with database_errors(MESSAGES["unavailable"]):
        deleted = (
            await db.execute(
                delete(Design)
                .where(*_mine(owner, design_id))
                .returning(Design.id)
                .execution_options(synchronize_session=False)
            )
        ).scalar_one_or_none()
        if deleted is None:
            raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
        await db.commit()
    return Response(status_code=204)


@router.put("/{design_id}/thumbnail", status_code=204)
async def put_thumbnail(design_id: DesignId, request: Request, owner: Owner, db: Db) -> Response:
    """The raw image (PNG or JPEG) as the body; replaces any previous thumbnail."""
    settings = _settings(request)
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    signature = THUMBNAIL_SIGNATURES.get(content_type)
    if signature is None:
        raise HTTPException(status_code=415, detail=MESSAGES["thumbnail_type"])
    _allow_write(request, owner)
    too_large = f"This thumbnail is too large (limit {_size_text(settings.max_thumbnail_bytes)})."
    data = await _read_limited(request, settings.max_thumbnail_bytes, too_large)
    if not data.startswith(signature):
        raise HTTPException(status_code=422, detail=MESSAGES["thumbnail_type"])

    async with database_errors(MESSAGES["unavailable"]):
        if await _current_revision(db, owner, design_id) is None:
            raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
        statement = insert(DesignThumbnail).values(
            owner_id=owner, design_id=design_id, content_type=content_type, data=data
        )
        statement = statement.on_conflict_do_update(
            index_elements=[DesignThumbnail.owner_id, DesignThumbnail.design_id],
            set_={
                "content_type": statement.excluded.content_type,
                "data": statement.excluded.data,
                "updated_at": func.now(),
            },
        )
        try:
            await db.execute(statement)
            await db.commit()
        except IntegrityError:
            # The design was deleted in the meantime.
            await db.rollback()
            raise HTTPException(status_code=404, detail=MESSAGES["not_found"]) from None
    return Response(status_code=204)


@router.get("/{design_id}/thumbnail")
async def get_thumbnail(design_id: DesignId, owner: Owner, db: Db) -> Response:
    async with database_errors(MESSAGES["unavailable"]):
        row = (
            await db.execute(
                select(DesignThumbnail.content_type, DesignThumbnail.data).where(
                    DesignThumbnail.owner_id == owner, DesignThumbnail.design_id == design_id
                )
            )
        ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
    content_type, data = row
    return Response(data, media_type=content_type, headers={"Cache-Control": "private, no-cache"})
