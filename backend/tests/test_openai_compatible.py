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
    assert reply == '{"status": "unsupported", "message": "x"}'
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
