import asyncio
import json
import logging
from collections.abc import Iterator, Sequence
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.agent.providers.base import ChatMessage, Completion, ProviderError, ProviderErrorKind
from app.agent.providers.fake import FakeProvider
from app.api.rate_limit import DailyBudget, RateLimiter
from app.config import Settings
from app.main import create_app, provider_from_settings

BODY = {
    "transcript": "Make the background black",
    "context": {"canvas": {"width": 1080, "height": 1080, "background": "#FFFFFF"}},
}
BACKGROUND = json.dumps(
    {
        "status": "ready",
        "operations": [
            {"operation": "document.set_background", "parameters": {"color": "#000000"}}
        ],
    }
)


def client(provider: Any = None, **settings: Any) -> TestClient:
    return TestClient(create_app(Settings(_env_file=None, **settings), provider=provider))


def post(c: TestClient, body: Any = BODY) -> Any:
    return c.post("/api/agent/interpret", json=body)


def test_ready() -> None:
    response = post(client(FakeProvider([BACKGROUND])))
    assert response.status_code == 200
    assert response.json() == json.loads(BACKGROUND)
    assert response.headers["x-request-id"]


def test_no_key_is_503_with_setup_help() -> None:
    response = post(client(llm_api_key=None))
    assert response.status_code == 503
    assert "Add an API key to backend/.env" in response.json()["detail"]


def test_fake_provider_setting_works_without_a_key() -> None:
    response = post(client(llm_provider="fake"))
    assert response.status_code == 200
    assert response.json()["status"] == "unsupported"


def test_malformed_body_is_a_plain_422() -> None:
    c = client(FakeProvider([BACKGROUND]))
    for body in [{"transcript": "hi"}, {**BODY, "transcript": ""}, {**BODY, "extra": 1}]:
        response = post(c, body)
        assert response.status_code == 422
        assert response.json() == {"detail": "The request was malformed."}
    response = c.post(
        "/api/agent/interpret", content=b"{not json", headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 422


def test_too_large_is_413() -> None:
    response = post(client(FakeProvider([BACKGROUND]), max_request_bytes=100))
    assert response.status_code == 413
    assert response.json() == {"detail": "That command is too long."}


def test_rate_limit_is_429() -> None:
    c = client(FakeProvider([BACKGROUND]), rate_limit_per_minute=2)
    assert [post(c).status_code for _ in range(3)] == [200, 200, 429]


@pytest.mark.parametrize(
    ("kind", "status", "text"),
    [
        ("timeout", 504, "took too long"),
        ("rate_limited", 429, "free-tier limit"),
        ("auth", 502, "rejected the API key"),
        ("config", 502, "model settings look wrong"),
        ("unavailable", 502, "isn't responding"),
    ],
)
def test_provider_errors_are_plain_messages(
    kind: ProviderErrorKind, status: int, text: str
) -> None:
    response = post(client(FakeProvider([ProviderError(kind, "secret internals")])))
    assert response.status_code == status
    assert text in response.json()["detail"]
    assert "secret internals" not in response.text


class SlowProvider:
    async def complete_json(self, messages: Sequence[ChatMessage]) -> Completion:
        await asyncio.sleep(5)
        return Completion(BACKGROUND)


def test_overall_timeout_is_504() -> None:
    response = post(client(SlowProvider(), llm_timeout_seconds=0.05))
    assert response.status_code == 504
    assert response.json() == {"detail": "That took too long. Try again."}


def test_provider_from_settings() -> None:
    assert provider_from_settings(Settings(_env_file=None, llm_api_key=None)) is None
    assert provider_from_settings(Settings(_env_file=None, llm_api_key=SecretStr("  "))) is None
    assert provider_from_settings(Settings(_env_file=None, llm_api_key=SecretStr("k"))) is not None
    assert isinstance(
        provider_from_settings(Settings(_env_file=None, llm_provider="fake")), FakeProvider
    )


def test_rate_limiter_window() -> None:
    now = [0.0]
    limiter = RateLimiter(2, window_seconds=60, clock=lambda: now[0])
    assert [limiter.allow("a"), limiter.allow("a"), limiter.allow("a")] == [True, True, False]
    assert limiter.allow("b")
    now[0] = 60.0
    assert limiter.allow("a")


def test_daily_budget_is_429() -> None:
    c = client(FakeProvider([BACKGROUND]), daily_request_budget=2)
    responses = [post(c) for _ in range(3)]
    assert [r.status_code for r in responses] == [200, 200, 429]
    assert responses[2].json() == {
        "detail": "The voice assistant's daily limit was reached. Try again tomorrow."
    }


def test_daily_budget_resets_each_utc_day() -> None:
    day = [date(2026, 11, 30)]
    budget = DailyBudget(1, today=lambda: day[0])
    assert [budget.allow(), budget.allow()] == [True, False]
    day[0] = date(2026, 12, 1)
    assert budget.allow()


class TokenProvider:
    async def complete_json(self, messages: Sequence[ChatMessage]) -> Completion:
        return Completion(BACKGROUND, prompt_tokens=1500, completion_tokens=40)


def log_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.name == "voicecanvas.agent"]


@pytest.fixture
def agent_logs(caplog: pytest.LogCaptureFixture) -> Iterator[pytest.LogCaptureFixture]:
    # Our logger doesn't propagate (it has its own handler); let caplog see it here.
    logger = logging.getLogger("voicecanvas")
    logger.addHandler(caplog.handler)
    caplog.set_level(logging.INFO, logger="voicecanvas")
    yield caplog
    logger.removeHandler(caplog.handler)


def test_one_structured_log_line_per_request_without_the_transcript(
    agent_logs: pytest.LogCaptureFixture,
) -> None:
    response = post(client(TokenProvider()))
    (line,) = log_lines(agent_logs)
    request_id = response.headers["x-request-id"]
    assert line.startswith(f"agent_request request_id={request_id} status=200 outcome=ready ms=")
    assert "attempts=1 prompt_tokens=1500 completion_tokens=40 ops=document.set_background" in line
    assert "transcript" not in line
    assert "background black" not in line


def test_transcript_is_logged_only_when_opted_in(agent_logs: pytest.LogCaptureFixture) -> None:
    post(client(TokenProvider(), log_transcripts=True))
    (line,) = log_lines(agent_logs)
    assert 'transcript="Make the background black"' in line


def test_failures_are_logged_with_their_outcome(agent_logs: pytest.LogCaptureFixture) -> None:
    post(client(FakeProvider([ProviderError("auth", "HTTP 401")])))
    lines = log_lines(agent_logs)
    assert any("agent_provider_error" in line and "kind=auth" in line for line in lines)
    assert any("status=502 outcome=provider_auth" in line for line in lines)
