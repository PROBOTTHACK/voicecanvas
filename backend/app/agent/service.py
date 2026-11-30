"""interpret(request) -> AgentResponse: ask the LLM, validate, retry once, never pass on
anything outside the allowlist."""

import json

from pydantic import ValidationError

from app.agent.prompt import SYSTEM_PROMPT, user_message
from app.agent.providers.base import ChatMessage, LLMProvider
from app.agent.schemas import (
    AgentRequest,
    ClarificationResponse,
    ReadyResponse,
    UnsupportedResponse,
    agent_response_adapter,
    target_ids,
)

AgentResult = ReadyResponse | ClarificationResponse | UnsupportedResponse

REPHRASE_MESSAGE = "I couldn't turn that into a design change. Try rephrasing."
ONE_AT_A_TIME_MESSAGE = "One change at a time for now. Try asking for each thing separately."
MAX_ATTEMPTS = 2


def _validation_summary(error: ValidationError) -> str:
    parts = []
    for issue in error.errors()[:3]:
        where = ".".join(str(part) for part in issue["loc"])
        parts.append(f"{where}: {issue['msg']}" if where else issue["msg"])
    return "; ".join(parts)


def unknown_ids(result: AgentResult, known: set[str]) -> list[str]:
    """Object IDs in the answer that aren't in the context (the model must never invent one)."""
    if isinstance(result, ReadyResponse):
        ids = [i for op in result.operations for i in target_ids(op)]
        return [i for i in ids if i not in known]
    return []


def parse_reply(raw: str, known_ids: set[str] | None = None) -> AgentResult | str:
    """The validated response, or a short description of what was wrong (for the retry)."""
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return "the reply was not valid JSON"
    if not isinstance(data, dict):
        return "the reply must be one JSON object"
    operations = data.get("operations")
    if data.get("status") == "ready" and isinstance(operations, list) and len(operations) > 1:
        return UnsupportedResponse(status="unsupported", message=ONE_AT_A_TIME_MESSAGE)
    try:
        result = agent_response_adapter.validate_python(data)
    except ValidationError as error:
        return _validation_summary(error)
    missing = unknown_ids(result, known_ids or set())
    if missing:
        return f"unknown object id {missing[0]!r}: use only ids from the context"
    return result


async def interpret(request: AgentRequest, provider: LLMProvider) -> AgentResult:
    """Raises ProviderError when the provider itself fails (the API maps it to a message)."""
    messages = [
        ChatMessage("system", SYSTEM_PROMPT),
        ChatMessage("user", user_message(request)),
    ]
    for _ in range(MAX_ATTEMPTS):
        raw = await provider.complete_json(messages)
        result = parse_reply(raw, request.object_ids())
        if not isinstance(result, str):
            return result
        messages = [
            *messages,
            ChatMessage("assistant", raw),
            ChatMessage(
                "user",
                f"That reply was invalid ({result}). Answer again with one JSON object "
                "that follows the rules exactly.",
            ),
        ]
    return UnsupportedResponse(status="unsupported", message=REPHRASE_MESSAGE)
