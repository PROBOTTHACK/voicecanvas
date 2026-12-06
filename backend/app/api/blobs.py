"""Uploads and downloads of image bytes kept in the database (`storage_backend`
"database", app/storage/database_store.py): the URLs the images API hands out in place of
presigned S3 URLs.

The token in the path is the only credential, as with a presigned URL: the browser sends
no cookie. An upload must match what the token was signed for (type, SHA-256 header, size,
and bytes that hash to it), like S3 checks a presigned PUT; anything else is refused before
it is stored. Failures are a plain `{"detail": ...}`.
"""

import hmac
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Request, Response

from app.storage.database_store import DatabaseObjectStore, checksum_of
from app.storage.objects import StorageUnavailable

router = APIRouter(prefix="/blobs")

Token = Annotated[str, Path(max_length=2048)]

MESSAGES = {
    "denied": "This link has expired or isn't valid.",
    "mismatch": "The upload didn't match what was expected.",
    "not_found": "This image wasn't found.",
    "unavailable": "Images can't be stored right now. Try again in a moment.",
}


def _store(request: Request) -> DatabaseObjectStore:
    store = request.app.state.object_store
    if not isinstance(store, DatabaseObjectStore):
        # Only served when images are kept in the database.
        raise HTTPException(status_code=404, detail="Not found.")
    return store


@router.put("/{token}", status_code=204)
async def put_blob(token: Token, request: Request) -> Response:
    store = _store(request)
    grant = store.signer.verify(token, "put")
    if grant is None:
        raise HTTPException(status_code=403, detail=MESSAGES["denied"])
    content_type = request.headers.get("content-type", "")
    checksum = request.headers.get("x-amz-checksum-sha256", "")
    if content_type != grant.content_type or not hmac.compare_digest(
        checksum, grant.checksum_sha256
    ):
        raise HTTPException(status_code=400, detail=MESSAGES["mismatch"])
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > grant.size:
            raise HTTPException(status_code=400, detail=MESSAGES["mismatch"])
    data = bytes(body)
    if len(data) != grant.size or checksum_of(data) != grant.checksum_sha256:
        raise HTTPException(status_code=400, detail=MESSAGES["mismatch"])
    try:
        await store.put(grant.key, grant.content_type, data)
    except StorageUnavailable as error:
        raise HTTPException(status_code=503, detail=MESSAGES["unavailable"]) from error
    return Response(status_code=204)


@router.get("/{token}")
async def get_blob(token: Token, request: Request) -> Response:
    store = _store(request)
    grant = store.signer.verify(token, "get")
    if grant is None:
        raise HTTPException(status_code=403, detail=MESSAGES["denied"])
    try:
        found = await store.get(grant.key)
    except StorageUnavailable as error:
        raise HTTPException(status_code=503, detail=MESSAGES["unavailable"]) from error
    if found is None:
        raise HTTPException(status_code=404, detail=MESSAGES["not_found"])
    data, content_type = found
    return Response(
        content=data,
        media_type=content_type,
        headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"},
    )
