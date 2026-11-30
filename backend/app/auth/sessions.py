"""Cookie sessions: a random token in an httpOnly cookie, its SHA-256 in the database."""

import hashlib
import secrets
from datetime import datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import User, UserSession

COOKIE_NAME = "vc_session"
# A session seen again after this long is extended (sliding expiry).
SLIDE_AFTER = timedelta(days=1)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create_session(db: AsyncSession, user: User, days: int, now: datetime) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        UserSession(
            user_id=user.id,
            token_hash=token_hash(token),
            created_at=now,
            expires_at=now + timedelta(days=days),
            last_seen_at=now,
        )
    )
    await db.commit()
    return token


async def resolve_session(
    db: AsyncSession, token: str, days: int, now: datetime
) -> tuple[User, bool] | None:
    """The signed-in user and whether the session was just extended; None when the token
    is unknown or expired (an expired session is deleted)."""
    row = (
        await db.execute(
            select(UserSession, User)
            .join(User, User.id == UserSession.user_id)
            .where(UserSession.token_hash == token_hash(token))
        )
    ).first()
    if row is None:
        return None
    session, user = row
    if session.expires_at <= now:
        await db.delete(session)
        await db.commit()
        return None
    extended = now - session.last_seen_at >= SLIDE_AFTER
    if extended:
        session.last_seen_at = now
        session.expires_at = now + timedelta(days=days)
        await db.commit()
    return user, extended


async def revoke_session(db: AsyncSession, token: str) -> None:
    await db.execute(delete(UserSession).where(UserSession.token_hash == token_hash(token)))
    await db.commit()
