"""Deletes uploaded images no design of their owner refers to any more (rows and stored
files). With images in the database (Render), the app runs it once at every start. On a
server, run it daily:

    docker compose --env-file .env.prod -f docker-compose.prod.yml run --rm app \
        python -m app.maintenance.gc_images

Images younger than `grace` (24 hours) are kept: the browser uploads a design's images
just before the design itself, so a brand-new image may not be referred to yet. An image
deleted by mistake would simply be uploaded again by the next save of a design using it
(the sync engine always asks which images the account lacks).
"""

import asyncio
import logging
import sys
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.db.engine import create_engine
from app.db.models import Image
from app.storage.factory import store_from_settings
from app.storage.objects import ObjectStore, StorageUnavailable, image_key

logger = logging.getLogger("voicecanvas.gc")
GRACE = timedelta(hours=24)

# Every asset's image reference in every packed (version 4) design.
REFERENCES = text(
    """
    SELECT d.owner_id, a.value ->> 'image'
    FROM designs AS d
    CROSS JOIN LATERAL jsonb_each(d.project -> 'document' -> 'assets') AS a
    WHERE d.project ->> 'version' = '4'
      AND jsonb_typeof(d.project -> 'document' -> 'assets') = 'object'
    """
)


async def referenced_images(db: AsyncSession) -> set[tuple[uuid.UUID, str]]:
    """(owner, hash) for every image a packed design refers to."""
    rows = await db.execute(REFERENCES)
    found: set[tuple[uuid.UUID, str]] = set()
    for owner, ref in rows:
        if isinstance(ref, str) and ref.startswith("sha256:"):
            found.add((owner, ref.removeprefix("sha256:")))
    return found


async def collect_garbage(
    db: AsyncSession, store: ObjectStore, now: datetime, grace: timedelta = GRACE
) -> int:
    """Deletes unreferenced images older than `grace`; how many were deleted."""
    used = await referenced_images(db)
    candidates = (
        await db.execute(select(Image.owner_id, Image.hash).where(Image.created_at < now - grace))
    ).all()
    removed = 0
    for owner, image_hash in candidates:
        if (owner, image_hash) in used:
            continue
        # The stored file first: if storage fails, the row stays and the next run retries.
        await store.delete(image_key(owner, image_hash))
        await db.execute(delete(Image).where(Image.owner_id == owner, Image.hash == image_hash))
        await db.commit()
        removed += 1
    return removed


async def main() -> int:
    settings = get_settings()
    logging.basicConfig(level=settings.log_level, format="%(asctime)s %(name)s %(message)s")
    engine = create_engine(settings)
    try:
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions() as db:
            removed = await collect_garbage(
                db, store_from_settings(settings, sessions), datetime.now(UTC)
            )
    except StorageUnavailable as error:
        logger.error("image storage unavailable: %s", error)
        return 1
    finally:
        await engine.dispose()
    logger.info("removed %d unused images", removed)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
