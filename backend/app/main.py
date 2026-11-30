"""FastAPI application factory. Run in dev with ``uv run fastapi dev app/main.py``."""

import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import health
from app.config import Settings, get_settings

logger = logging.getLogger("voicecanvas")


def create_app(settings: Settings) -> FastAPI:
    app = FastAPI(title="VoiceCanvas backend", version=health.SERVICE_VERSION)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        # Log the details server-side; the client only ever gets a plain message.
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "Something went wrong on the server. Please try again."},
        )

    app.include_router(health.router, prefix="/api")
    return app


app = create_app(get_settings())
