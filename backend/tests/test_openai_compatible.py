import asyncio
import json

import httpx
import pytest

from app.agent.providers.base import ChatMessage, ProviderError, ProviderErrorKind
from app.agent.providers.openai_compatible import OpenAICompatibleProvider

MESSAGES = [ChatMessage("system", "rules"), ChatMessage("user", "make a circle")]


def provider(handler: httpx.MockTransport, json_mode: bool = True) -> OpenAICompatibleProvider:
    return OpenAICompatibleProvider(
        base_url="https://llm.example.com/v1/",
        model="some/model",
        api_key="secret-key",
        timeout_seconds=5,
        json_mode=json_mode,
        transport=handler,
        retry_delay_seconds=0,
    )


def completion(content: object) -> httpx.Response:
    return httpx.Response(
        200, json={"choices": [{"message": {"role": "assistant", "content": content}}]}
    )


def test_request_shape_and_reply() -> None:
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return completion('{"status": "unsupported", "message": "x"}')

    reply = asyncio.run(provider(httpx.MockTransport(handle)).complete_json(MESSAGES))
    assert reply.content == '{"status": "unsupported", "message": "x"}'
    assert reply.prompt_tokens is None and reply.completion_tokens is None
    (request,) = seen
    assert str(request.url) == "https://llm.example.com/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer secret-key"
    body = json.loads(request.content)
    assert body == {
        "model": "some/model",
        "messages": [
            {"role": "system", "content": "rules"},
            {"role": "user", "content": "make a circle"},
        ],
        "temperature": 0,
        "response_format": {"type": "json_object"},
    }


def test_json_mode_can_be_turned_off() -> None:
    bodies: list[dict[str, object]] = []

    def handle(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return completion("{}")

    asyncio.run(provider(httpx.MockTransport(handle), json_mode=False).complete_json(MESSAGES))
    assert "response_format" not in bodies[0]


@pytest.mark.parametrize(
    ("response", "kind"),
    [
        (httpx.Response(401), "auth"),
        (httpx.Response(403), "auth"),
        (httpx.Response(429), "rate_limited"),
        (httpx.Response(400, text="model not found"), "config"),
        (httpx.Response(404), "config"),
        (httpx.Response(500), "unavailable"),
        (httpx.Response(503), "unavailable"),
        (httpx.Response(200, text="not json"), "unavailable"),
        (httpx.Response(200, json={"choices": []}), "unavailable"),
        (completion(None), "unavailable"),
        (completion("   "), "unavailable"),
    ],
)
def test_error_mapping(response: httpx.Response, kind: ProviderErrorKind) -> None:
    with pytest.raises(ProviderError) as info:
        asyncio.run(provider(httpx.MockTransport(lambda _: response)).complete_json(MESSAGES))
    assert info.value.kind == kind


@pytest.mark.parametrize(
    ("exc", "kind"),
    [
        (httpx.ReadTimeout("slow"), "timeout"),
        (httpx.ConnectError("down"), "unavailable"),
    ],
)
def test_transport_errors(exc: Exception, kind: ProviderErrorKind) -> None:
    def handle(_: httpx.Request) -> httpx.Response:
        raise exc

    with pytest.raises(ProviderError) as info:
        asyncio.run(provider(httpx.MockTransport(handle)).complete_json(MESSAGES))
    assert info.value.kind == kind


def test_usage_is_read_when_reported() -> None:
    def handle(_: httpx.Request) -> httpx.Response:
        body = {
            "choices": [{"message": {"content": "{}"}}],
            "usage": {"prompt_tokens": 1200, "completion_tokens": 35, "total_tokens": 1235},
        }
        return httpx.Response(200, json=body)

    reply = asyncio.run(provider(httpx.MockTransport(handle)).complete_json(MESSAGES))
    assert (reply.prompt_tokens, reply.completion_tokens) == (1200, 35)


def test_a_transient_failure_is_retried_once() -> None:
    calls: list[int] = []

    def flaky(_: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(503) if len(calls) == 1 else completion("{}")

    assert asyncio.run(provider(httpx.MockTransport(flaky)).complete_json(MESSAGES)).content == "{}"
    assert len(calls) == 2


@pytest.mark.parametrize(
    ("status", "kind"), [(401, "auth"), (429, "rate_limited"), (400, "config")]
)
def test_other_failures_are_not_retried(status: int, kind: ProviderErrorKind) -> None:
    calls: list[int] = []

    def failing(_: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(status)

    with pytest.raises(ProviderError) as info:
        asyncio.run(provider(httpx.MockTransport(failing)).complete_json(MESSAGES))
    assert info.value.kind == kind
    assert len(calls) == 1


def test_still_failing_after_the_retry() -> None:
    calls: list[int] = []

    def down(_: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(502)

    with pytest.raises(ProviderError):
        asyncio.run(provider(httpx.MockTransport(down)).complete_json(MESSAGES))
    assert len(calls) == 2
