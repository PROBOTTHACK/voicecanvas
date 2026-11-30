"""POST /api/agent/interpret: one utterance in, one AgentResponse out.

Every failure is a plain-language ``{"detail": ...}`` the voice bar can show as is.
Logs carry a request ID, status and timing, never the transcript.
"""

import asyncio
import logging
import time
import uuid

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from app.agent.providers.base import LLMProvider, ProviderError, ProviderErrorKind
from app.agent.schemas import AgentRequest
from app.agent.service import interpret
from app.api.rate_limit import RateLimiter
from app.config import Settings

logger = logging.getLogger("voicecanvas.agent")

router = APIRouter()

MESSAGES = {
    "too_large": "That command is too long.",
    "malformed": "The request was malformed.",
    "rate_limited_local": "Too many commands in a short time. Wait a moment and try again.",
    "not_configured": "The voice assistant isn't set up yet. "
    "Add an API key to backend/.env (see backend/README.md).",
    "timeout": "That took too long. Try again.",
}

PROVIDER_ERRORS: dict[ProviderErrorKind, tuple[int, str]] = {
    "timeout": (504, MESSAGES["timeout"]),
    "rate_limited": (
        429,
        "The voice assistant is busy (the free-tier limit was reached). "
        "Wait a moment and try again.",
    ),
    "auth": (
        502,
        "The voice assistant rejected the API key. Check VOICECANVAS_LLM_API_KEY in backend/.env.",
    ),
    "config": (
        502,
        "The voice assistant's model settings look wrong. "
        "Check VOICECANVAS_LLM_MODEL and VOICECANVAS_LLM_BASE_URL in backend/.env.",
    ),
    "unavailable": (502, "The voice assistant isn't responding right now. Try again in a moment."),
}


def _error(status: int, message: str, request_id: str) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content={"detail": message},
        headers={"X-Request-ID": request_id},
    )


@router.post("/agent/interpret")
async def interpret_endpoint(request: Request) -> JSONResponse:
    request_id = uuid.uuid4().hex[:12]
    started = time.perf_counter()
    settings: Settings = request.app.state.settings
    limiter: RateLimiter = request.app.state.rate_limiter
    provider: LLMProvider | None = request.app.state.provider

    def done(response: JSONResponse, outcome: str) -> JSONResponse:
        elapsed_ms = round((time.perf_counter() - started) * 1000)
        logger.info(
            "agent request %s: %s (%s) in %d ms",
            request_id,
            response.status_code,
            outcome,
            elapsed_ms,
        )
        return response

    client = request.client.host if request.client else "unknown"
    if not limiter.allow(client):
        return done(_error(429, MESSAGES["rate_limited_local"], request_id), "rate limited")

    body = await request.body()
    if len(body) > settings.max_request_bytes:
        return done(_error(413, MESSAGES["too_large"], request_id), "too large")
    try:
        agent_request = AgentRequest.model_validate_json(body)
    except ValidationError:
        return done(_error(422, MESSAGES["malformed"], request_id), "malformed")

    if provider is None:
        return done(_error(503, MESSAGES["not_configured"], request_id), "no provider")

    try:
        result = await asyncio.wait_for(
            interpret(agent_request, provider), timeout=settings.llm_timeout_seconds
        )
    except TimeoutError:
        return done(_error(504, MESSAGES["timeout"], request_id), "timeout")
    except ProviderError as error:
        status, message = PROVIDER_ERRORS[error.kind]
        logger.warning("agent request %s: provider error %s", request_id, error)
        return done(_error(status, message, request_id), f"provider {error.kind}")

    return done(
        JSONResponse(content=result.to_wire(), headers={"X-Request-ID": request_id}),
        result.status,
    )
