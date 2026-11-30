import asyncio
import json

import pytest

from app.agent.prompt import SYSTEM_PROMPT
from app.agent.providers.base import ProviderError
from app.agent.providers.fake import FakeProvider
from app.agent.schemas import AgentRequest, ReadyResponse, UnsupportedResponse
from app.agent.service import ONE_AT_A_TIME_MESSAGE, REPHRASE_MESSAGE, AgentResult, interpret

REQUEST = AgentRequest.model_validate(
    {
        "transcript": "Create a red rectangle with width 350 and height 400 pixels",
        "context": {"canvas": {"width": 1080, "height": 1080, "background": "#FFFFFF"}},
    }
)
RECTANGLE = json.dumps(
    {
        "status": "ready",
        "operations": [
            {
                "operation": "shape.create",
                "parameters": {
                    "shape": "rectangle",
                    "width": 350,
                    "height": 400,
                    "fill": "#FF0000",
                },
            }
        ],
    }
)


def run(provider: FakeProvider) -> AgentResult:
    return asyncio.run(interpret(REQUEST, provider))


def test_ready_reply_is_returned() -> None:
    provider = FakeProvider([RECTANGLE])
    result = run(provider)
    assert isinstance(result, ReadyResponse)
    assert result.to_wire()["operations"][0]["parameters"]["fill"] == "#FF0000"
    assert len(provider.calls) == 1


def test_prompt_shape() -> None:
    provider = FakeProvider([RECTANGLE])
    run(provider)
    system, user = provider.calls[0]
    assert system.role == "system" and system.content == SYSTEM_PROMPT
    assert user.role == "user"
    assert "1080 x 1080" in user.content
    assert "<command>Create a red rectangle" in user.content


def test_unsupported_reply_is_returned() -> None:
    reply = json.dumps({"status": "unsupported", "message": "Not yet."})
    result = run(FakeProvider([reply]))
    assert result == UnsupportedResponse(status="unsupported", message="Not yet.")


@pytest.mark.parametrize(
    "bad",
    [
        "not json",
        "[1, 2]",
        json.dumps({"status": "ready", "operations": [{"operation": "object.delete"}]}),
        json.dumps({"status": "ready", "operations": [{"operation": "eval", "parameters": {}}]}),
    ],
)
def test_invalid_then_valid_retries_once_with_the_error(bad: str) -> None:
    provider = FakeProvider([bad, RECTANGLE])
    result = run(provider)
    assert isinstance(result, ReadyResponse)
    assert len(provider.calls) == 2
    retry = provider.calls[1]
    assert [m.role for m in retry] == ["system", "user", "assistant", "user"]
    assert retry[2].content == bad
    assert "invalid" in retry[3].content


def test_invalid_twice_becomes_unsupported() -> None:
    provider = FakeProvider(["nope", '{"status": "ready", "operations": []}'])
    result = run(provider)
    assert result == UnsupportedResponse(status="unsupported", message=REPHRASE_MESSAGE)
    assert len(provider.calls) == 2


def test_several_operations_are_refused_without_retry() -> None:
    op = {"operation": "document.set_background", "parameters": {"color": "#000000"}}
    provider = FakeProvider([json.dumps({"status": "ready", "operations": [op, op]})])
    result = run(provider)
    assert result == UnsupportedResponse(status="unsupported", message=ONE_AT_A_TIME_MESSAGE)
    assert len(provider.calls) == 1


def test_provider_errors_propagate() -> None:
    with pytest.raises(ProviderError) as info:
        run(FakeProvider([ProviderError("rate_limited")]))
    assert info.value.kind == "rate_limited"
