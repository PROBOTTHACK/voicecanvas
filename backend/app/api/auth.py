"""Accounts: register, sign in, sign out, who am I (email + password, cookie sessions).

Every failure is a plain `{"detail": ...}`. When the database is down these answer 503
and the rest of the app (drafts in the browser, voice) keeps working.
"""

import re
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, StringConstraints
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.rate_limit import FailureCounter, RateLimiter
from app.auth.guard import require_same_origin
from app.auth.passwords import hash_password, needs_rehash, verify_password
from app.auth.sessions import COOKIE_NAME, create_session, resolve_session, revoke_session
from app.config import Settings
from app.db.engine import session as db_session
from app.db.models import User

router = APIRouter(prefix="/auth", dependencies=[Depends(require_same_origin)])

MESSAGES = {
    "unavailable": (
        "Accounts are unavailable right now. Your designs are still saved in this browser."
    ),
    "email": "Enter a valid email address.",
    "password_short": "Use at least 8 characters for your password.",
    "password_long": "That password is too long (at most 200 characters).",
    "taken": "An account with this email already exists. Sign in instead.",
    "mismatch": "That email and password don't match.",
    "too_many": "Too many attempts. Wait a few minutes and try again.",
    "signed_out": "You're not signed in.",
}

EMAIL_SHAPE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MIN_PASSWORD = 8
MAX_PASSWORD = 200


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: Annotated[str, StringConstraints(max_length=320)]
    password: Annotated[str, StringConstraints(max_length=1000)]


class AccountOut(BaseModel):
    id: uuid.UUID
    email: str


def _now(request: Request) -> datetime:
    clock: Callable[[], datetime] = getattr(request.app.state, "clock", lambda: datetime.now(UTC))
    return clock()


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def normalized_email(raw: str) -> str:
    email = raw.strip().lower()
    if len(email) > 254 or not EMAIL_SHAPE.match(email):
        raise HTTPException(status_code=422, detail=MESSAGES["email"])
    return email


@asynccontextmanager
async def database_errors() -> AsyncIterator[None]:
    """Any database failure (down, timeout) becomes a calm 503."""
    try:
        yield
    except HTTPException:
        raise
    except (SQLAlchemyError, OSError, TimeoutError) as error:
        raise HTTPException(status_code=503, detail=MESSAGES["unavailable"]) from error


async def guarded[T](work: Awaitable[T]) -> T:
    async with database_errors():
        return await work


def _set_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=settings.session_days * 86_400,
        httponly=True,
        samesite="lax",
        secure=settings.secure_cookies,
        path="/api",
    )


def _clear_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE_NAME, path="/api", httponly=True, samesite="lax")


@router.post("/register", status_code=201)
async def register(
    credentials: Credentials,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(db_session)],
) -> AccountOut:
    limiter: RateLimiter = request.app.state.register_limiter
    if not limiter.allow(_client(request)):
        raise HTTPException(status_code=429, detail=MESSAGES["too_many"])
    email = normalized_email(credentials.email)
    if len(credentials.password) < MIN_PASSWORD:
        raise HTTPException(status_code=422, detail=MESSAGES["password_short"])
    if len(credentials.password) > MAX_PASSWORD:
        raise HTTPException(status_code=422, detail=MESSAGES["password_long"])
    settings = _settings(request)
    async with database_errors():
        user = User(email=email, password_hash=hash_password(credentials.password))
        db.add(user)
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            raise HTTPException(status_code=409, detail=MESSAGES["taken"]) from None
        token = await create_session(db, user, settings.session_days, _now(request))
    _set_cookie(response, token, settings)
    return AccountOut(id=user.id, email=user.email)


@router.post("/login")
async def login(
    credentials: Credentials,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(db_session)],
) -> AccountOut:
    ip_limiter: RateLimiter = request.app.state.login_limiter
    failures: FailureCounter = request.app.state.login_failures
    email = credentials.email.strip().lower()
    if not ip_limiter.allow(_client(request)) or failures.blocked(email):
        raise HTTPException(status_code=429, detail=MESSAGES["too_many"])
    settings = _settings(request)
    async with database_errors():
        user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        # Unknown emails are checked against a dummy hash: same answer, same time.
        if user is None or not verify_password(user.password_hash, credentials.password):
            if user is None:
                verify_password(None, credentials.password)
            failures.record(email)
            raise HTTPException(status_code=401, detail=MESSAGES["mismatch"])
        failures.clear(email)
        if needs_rehash(user.password_hash):
            user.password_hash = hash_password(credentials.password)
            await db.commit()
        token = await create_session(db, user, settings.session_days, _now(request))
    _set_cookie(response, token, settings)
    return AccountOut(id=user.id, email=user.email)


@router.post("/logout", status_code=204)
async def logout(
    request: Request, response: Response, db: Annotated[AsyncSession, Depends(db_session)]
) -> None:
    token = request.cookies.get(COOKIE_NAME)
    if token:
        await guarded(revoke_session(db, token))
    _clear_cookie(response)


async def current_user(
    request: Request, response: Response, db: Annotated[AsyncSession, Depends(db_session)]
) -> User:
    """The signed-in user (401 otherwise); extends a sliding session and its cookie."""
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail=MESSAGES["signed_out"])
    settings = _settings(request)
    found = await guarded(resolve_session(db, token, settings.session_days, _now(request)))
    if found is None:
        _clear_cookie(response)
        raise HTTPException(status_code=401, detail=MESSAGES["signed_out"])
    user, extended = found
    if extended:
        _set_cookie(response, token, settings)
    return user


class MeOut(BaseModel):
    account: AccountOut | None


@router.get("/me")
async def me(
    request: Request, response: Response, db: Annotated[AsyncSession, Depends(db_session)]
) -> MeOut:
    """Who is signed in; `{"account": null}` when nobody is. Signed out isn't an error here,
    so browsers don't log a failed request on every visit. Routes that need an account use
    `current_user` and answer 401."""
    if not request.cookies.get(COOKIE_NAME):
        return MeOut(account=None)
    try:
        user = await current_user(request, response, db)
    except HTTPException as error:
        if error.status_code == 401:
            return MeOut(account=None)
        raise
    return MeOut(account=AccountOut(id=user.id, email=user.email))
