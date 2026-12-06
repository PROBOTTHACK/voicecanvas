"""FastAPI application factory. Run in dev with ``uv run fastapi dev app/main.py``."""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.agent.providers.base import LLMProvider
from app.agent.providers.fake import FakeProvider
from app.agent.providers.openai_compatible import OpenAICompatibleProvider
from app.api import agent, auth, blobs, designs, google_auth, health, images
from app.api.rate_limit import DailyBudget, FailureCounter, RateLimiter
from app.auth.google import GoogleOAuth
from app.config import Settings, get_settings
from app.db.engine import create_engine
from app.frontend import serve_frontend
from app.logging_setup import configure_logging
from app.maintenance.gc_images import collect_garbage
from app.security_headers import add_security_headers
from app.storage.factory import store_from_settings
from app.storage.objects import ObjectStore

logger = logging.getLogger("voicecanvas")


def provider_from_settings(settings: Settings) -> LLMProvider | None:
    """The configured LLM, or None when it needs a key that isn't set (the agent endpoint
    then answers 503 with setup instructions)."""
    if settings.llm_provider == "fake":
        return FakeProvider()
    if settings.llm_api_key is None or not settings.llm_api_key.get_secret_value().strip():
        return None
    return OpenAICompatibleProvider(
        base_url=settings.llm_base_url,
        model=settings.llm_model,
        api_key=settings.llm_api_key.get_secret_value().strip(),
        timeout_seconds=settings.llm_timeout_seconds,
        json_mode=settings.llm_json_mode,
    )


def google_from_settings(settings: Settings) -> GoogleOAuth | None:
    if not settings.google_enabled or settings.google_client_secret is None:
        return None
    return GoogleOAuth(
        settings.google_client_id or "", settings.google_client_secret.get_secret_value()
    )


async def _clean_up_images(app: FastAPI) -> None:
    try:
        async with app.state.session_factory() as db:
            removed = await collect_garbage(db, app.state.object_store, datetime.now(UTC))
        logger.info("removed %d unused images", removed)
    except Exception:  # noqa: BLE001 - a failed cleanup must never stop the app; next start retries
        logger.exception("cleaning up unused images failed")


def create_app(
    settings: Settings,
    provider: LLMProvider | None = None,
    engine: AsyncEngine | None = None,
    object_store: ObjectStore | None = None,
    google: GoogleOAuth | None = None,
) -> FastAPI:
    """``provider``, ``engine``, ``object_store`` and ``google`` override the configured ones
    (tests)."""
    configure_logging(settings)
    db_engine = engine if engine is not None else create_engine(settings)

    production = settings.app_env == "production"
    background: set[asyncio.Task[None]] = set()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Hosting with no cron (Render's free plan): clean up unused images once per start.
        if production and settings.storage_backend == "database":
            task = asyncio.create_task(_clean_up_images(app))
            background.add(task)
            task.add_done_callback(background.discard)
        yield
        for task in background:
            task.cancel()
        await db_engine.dispose()

    app = FastAPI(
        title="VoiceCanvas backend",
        version=health.SERVICE_VERSION,
        lifespan=lifespan,
        # The API's interactive docs are for development only.
        docs_url=None if production else "/docs",
        redoc_url=None if production else "/redoc",
        openapi_url=None if production else "/openapi.json",
    )
    app.state.settings = settings
    app.state.engine = db_engine
    app.state.session_factory = async_sessionmaker(db_engine, expire_on_commit=False)
    app.state.provider = provider if provider is not None else provider_from_settings(settings)
    app.state.rate_limiter = RateLimiter(settings.rate_limit_per_minute)
    app.state.daily_budget = DailyBudget(settings.daily_request_budget)
    # Accounts: sign-in per IP, wrong passwords per email, sign-ups per IP.
    app.state.login_limiter = RateLimiter(10, 60)
    app.state.login_failures = FailureCounter(5, 15 * 60)
    app.state.register_limiter = RateLimiter(5, 60 * 60)
    # Designs: saves and deletes per account.
    app.state.design_write_limiter = RateLimiter(settings.design_writes_per_minute, 60)
    # Images (P-5): object storage (no connection until first used), uploads per account.
    app.state.object_store = (
        object_store
        if object_store is not None
        else store_from_settings(settings, app.state.session_factory)
    )
    app.state.image_write_limiter = RateLimiter(settings.design_writes_per_minute, 60)
    # Sign in with Google, when it is set up.
    app.state.google = google if google is not None else google_from_settings(settings)

    if production:
        add_security_headers(app, settings)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Content-Type", "X-VoiceCanvas", "If-Match"],
        expose_headers=["ETag"],
        allow_credentials=True,
    )

    @app.exception_handler(RequestValidationError)
    async def malformed(_request: Request, _exc: RequestValidationError) -> JSONResponse:
        # Pydantic's list of issues is for developers; clients get one plain sentence.
        return JSONResponse(status_code=422, content={"detail": "The request was malformed."})

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        # Log the details server-side; the client only ever gets a plain message.
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "Something went wrong on the server. Please try again."},
        )

    app.include_router(health.router, prefix="/api")
    app.include_router(agent.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(google_auth.router, prefix="/api")
    app.include_router(designs.router, prefix="/api")
    app.include_router(images.router, prefix="/api")
    app.include_router(blobs.router, prefix="/api")
    if settings.frontend_dist:
        serve_frontend(app, Path(settings.frontend_dist))
    return app


app = create_app(get_settings())
