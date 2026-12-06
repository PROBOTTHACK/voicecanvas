"""Sign in with Google (P-6): `/api/auth/google/start` and `/api/auth/google/callback`.

Both are full-page navigations, not fetches: start redirects to Google, Google redirects
back to the callback, and the callback redirects to the app. What start needs to check on
the way back (state, nonce, PKCE verifier, where to return) travels in a short-lived
httpOnly cookie scoped to these two paths.

A Google account is found by its stable subject id. The first time, it is linked to the
account with the same (Google-verified) email, or a new account without a password is
made. Then the normal session cookie is set, exactly as after a password sign-in.

Failures never show a stack trace: the app opens with `?signin=cancelled|failed|unavailable`
and says what happened in a plain sentence.
"""

import base64
import json
import logging
import re
import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import now_of, set_session_cookie
from app.api.rate_limit import RateLimiter
from app.auth.google import GoogleOAuth, GoogleSignInError, GoogleUser, PendingSignIn
from app.auth.sessions import create_session
from app.config import Settings
from app.db.engine import session as db_session
from app.db.models import OAuthIdentity, User

logger = logging.getLogger("voicecanvas.auth")

router = APIRouter(prefix="/auth/google")

PENDING_COOKIE = "vc_oauth"
PENDING_PATH = "/api/auth/google"
PENDING_SECONDS = 600
# Where to return in the app: a hash route, e.g. "#/design/<id>".
RETURN_SHAPE = re.compile(r"#/[A-Za-z0-9/_\-.~%]{0,300}")
PROVIDER = "google"


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def _redirect_uri(settings: Settings) -> str:
    return f"{settings.public_url.rstrip('/')}/api/auth/google/callback"


def _to_app(settings: Settings, route: str = "#/", outcome: str | None = None) -> RedirectResponse:
    query = f"?signin={outcome}" if outcome else ""
    response = RedirectResponse(
        f"{settings.public_url.rstrip('/')}/{query}{route}", status_code=302
    )
    response.delete_cookie(PENDING_COOKIE, path=PENDING_PATH, httponly=True, samesite="lax")
    return response


def _encode(pending: PendingSignIn, route: str) -> str:
    raw = json.dumps(
        {"s": pending.state, "n": pending.nonce, "v": pending.verifier, "r": route}
    ).encode()
    return base64.urlsafe_b64encode(raw).decode("ascii")


def _decode(value: str | None) -> tuple[PendingSignIn, str] | None:
    if not value:
        return None
    try:
        data = json.loads(base64.urlsafe_b64decode(value.encode("ascii")))
        pending = PendingSignIn(state=str(data["s"]), nonce=str(data["n"]), verifier=str(data["v"]))
        route = str(data["r"])
    except (ValueError, KeyError, TypeError):
        return None
    return pending, route if RETURN_SHAPE.fullmatch(route) else "#/"


@router.get("/start")
async def start(
    request: Request, return_to: Annotated[str, Query(alias="return")] = "#/"
) -> RedirectResponse:
    settings = _settings(request)
    google: GoogleOAuth | None = request.app.state.google
    if google is None:
        return _to_app(settings, outcome="unavailable")
    limiter: RateLimiter = request.app.state.login_limiter
    if not limiter.allow(request.client.host if request.client else "unknown"):
        return _to_app(settings, outcome="failed")
    route = return_to if RETURN_SHAPE.fullmatch(return_to) else "#/"
    pending = PendingSignIn.new()
    response = RedirectResponse(google.authorize_url(pending, _redirect_uri(settings)), 302)
    response.set_cookie(
        PENDING_COOKIE,
        _encode(pending, route),
        max_age=PENDING_SECONDS,
        httponly=True,
        samesite="lax",
        secure=settings.secure_cookies,
        path=PENDING_PATH,
    )
    return response


@router.get("/callback")
async def callback(
    request: Request,
    db: Annotated[AsyncSession, Depends(db_session)],
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    settings = _settings(request)
    google: GoogleOAuth | None = request.app.state.google
    remembered = _decode(request.cookies.get(PENDING_COOKIE))
    route = remembered[1] if remembered else "#/"
    if google is None:
        return _to_app(settings, route, "unavailable")
    if error is not None:
        # "access_denied" when the person cancels on Google's page.
        return _to_app(settings, route, "cancelled" if error == "access_denied" else "failed")
    if remembered is None or not code or not state:
        return _to_app(settings, route, "failed")
    pending = remembered[0]
    if not secrets.compare_digest(state, pending.state):
        return _to_app(settings, route, "failed")
    try:
        person = await google.sign_in(code, pending, _redirect_uri(settings))
    except GoogleSignInError as failure:
        logger.warning("google sign-in refused: %s", failure.reason)
        return _to_app(settings, route, "failed")
    try:
        user = await _account_for(db, person)
        token = await create_session(db, user, settings.session_days, now_of(request))
    except (SQLAlchemyError, OSError, TimeoutError):
        logger.exception("google sign-in: database unavailable")
        return _to_app(settings, route, "unavailable")
    response = _to_app(settings, route)
    set_session_cookie(response, token, settings)
    return response


async def _account_for(db: AsyncSession, person: GoogleUser) -> User:
    """The account this Google identity signs in to; linked or created the first time."""
    for _attempt in range(2):
        identity = await db.scalar(
            select(OAuthIdentity).where(
                OAuthIdentity.provider == PROVIDER, OAuthIdentity.subject == person.subject
            )
        )
        if identity is not None:
            user = await db.get(User, identity.user_id)
            if user is not None:
                return user
        user = await db.scalar(select(User).where(User.email == person.email))
        if user is None:
            user = User(email=person.email, password_hash=None)
            db.add(user)
            await db.flush()
        db.add(OAuthIdentity(provider=PROVIDER, subject=person.subject, user_id=user.id))
        try:
            await db.commit()
        except IntegrityError:
            # Signed in twice at the same moment: the other request linked it; read it back.
            await db.rollback()
            continue
        return user
    raise SQLAlchemyError("could not link the Google account")
