"""Security headers on every response in production, for hosting with no proxy in front
that adds them (Render). They match the Caddyfile's; behind Caddy, Caddy's win."""

from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response

from app.config import Settings


def security_headers(settings: Settings) -> dict[str, str]:
    # Images come from this app, or from the storage host when it has its own.
    storage = f" {settings.storage_public_url}" if settings.storage_public_url else ""
    policy = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        f"img-src 'self' data: blob:{storage}; connect-src 'self'{storage}; "
        "font-src 'self' data:; object-src 'none'; base-uri 'self'; "
        "frame-ancestors 'none'; form-action 'self'"
    )
    return {
        "Strict-Transport-Security": "max-age=31536000",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
        "Content-Security-Policy": policy,
    }


def add_security_headers(app: FastAPI, settings: Settings) -> None:
    headers = security_headers(settings)

    @app.middleware("http")
    async def _headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        for name, value in headers.items():
            response.headers.setdefault(name, value)
        return response
