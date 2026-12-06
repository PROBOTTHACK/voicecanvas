"""The configured image storage: S3-compatible storage, or the database."""

import logging
import secrets

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.storage.database_store import DatabaseObjectStore, TokenSigner
from app.storage.objects import ObjectStore, S3ObjectStore

logger = logging.getLogger("voicecanvas")


def store_from_settings(
    settings: Settings, session_factory: async_sessionmaker[AsyncSession]
) -> ObjectStore:
    if settings.storage_backend == "s3":
        return S3ObjectStore(settings)
    secret = settings.secret_key.get_secret_value().strip() if settings.secret_key else ""
    if not secret:
        # Links then only work until this process restarts; they last minutes anyway.
        logger.warning("VOICECANVAS_SECRET_KEY is not set; using a random key for image links")
        secret = secrets.token_urlsafe(32)
    return DatabaseObjectStore(
        session_factory, TokenSigner(secret.encode("utf-8")), settings.image_url_seconds
    )
