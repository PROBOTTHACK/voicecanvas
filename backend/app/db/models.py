"""Every table, imported by Alembic's env so autogenerate sees them."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    CHAR,
    DateTime,
    Double,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    String,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

__all__ = [
    "Base",
    "Design",
    "DesignThumbnail",
    "Image",
    "ImageBlob",
    "OAuthIdentity",
    "User",
    "UserSession",
]


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    # Trimmed and lower-cased before it gets here (app/api/auth.py).
    email: Mapped[str] = mapped_column(String(254), unique=True)
    # Argon2id (app/auth/passwords.py); never leaves the server. None for an account made
    # with Google that never set a password.
    password_hash: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserSession(Base):
    """A signed-in browser. Only the SHA-256 of the cookie's token is stored."""

    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Design(Base):
    """A design kept in an account: the whole `.vcanvas` project object, stored as-is.

    Keyed by (owner, document id), so two accounts can hold the same document id. The
    summary columns are copied from `project.document` on every write (app/designs/).
    `revision` starts at 1 and goes up by one per update (the ETag).
    """

    __tablename__ = "designs"

    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # The document's own id (any non-empty string up to 200, as the browser accepts).
    id: Mapped[str] = mapped_column(String(200), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    width: Mapped[float] = mapped_column(Double)
    height: Mapped[float] = mapped_column(Double)
    project: Mapped[dict[str, Any]] = mapped_column(JSONB)
    size_bytes: Mapped[int] = mapped_column(Integer)
    revision: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # The document's `updatedAt`, verbatim (the browser writes ISO 8601 UTC, so text order
    # is time order).
    updated_at: Mapped[str] = mapped_column(String(100))
    saved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


Index("ix_designs_owner_id_updated_at", Design.owner_id, Design.updated_at.desc())


class DesignThumbnail(Base):
    """A design's preview image, apart from the design so listings never load images."""

    __tablename__ = "design_thumbnails"
    __table_args__ = (
        ForeignKeyConstraint(
            ["owner_id", "design_id"],
            ["designs.owner_id", "designs.id"],
            ondelete="CASCADE",
        ),
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    design_id: Mapped[str] = mapped_column(String(200), primary_key=True)
    content_type: Mapped[str] = mapped_column(String(20))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Image(Base):
    """An uploaded image in an account (P-5), filed by the SHA-256 of its bytes.

    The bytes live in object storage under `images/<owner_id>/<hash>`
    (app/storage/objects.py). A row is written only after the upload was checked, so a
    design may refer to the image only once it is here (app/designs/envelope.py).
    """

    __tablename__ = "images"

    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # Lower-case hex.
    hash: Mapped[str] = mapped_column(CHAR(64), primary_key=True)
    mime: Mapped[str] = mapped_column(String(20))
    size_bytes: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ImageBlob(Base):
    """An image's bytes kept in PostgreSQL, when `storage_backend` is "database" (free
    hosting with no object storage; app/storage/database_store.py). `key` is the storage
    key (`images/<owner_id>/<hash>`), so it mirrors an S3 object."""

    __tablename__ = "image_blobs"

    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    content_type: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)
    # Base64 of the SHA-256 digest, as S3 reports checksums.
    checksum_sha256: Mapped[str] = mapped_column(String(44))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OAuthIdentity(Base):
    """An outside account that signs in to a user (P-6: Google). `subject` is the
    provider's stable id for the person (Google's `sub`), never the email."""

    __tablename__ = "oauth_identities"

    provider: Mapped[str] = mapped_column(String(20), primary_key=True)
    subject: Mapped[str] = mapped_column(String(255), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
