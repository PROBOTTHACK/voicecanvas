"""interpret(request) -> AgentResponse: ask the LLM, validate, retry once, never pass on
anything outside the allowlist."""

import json
import re
from dataclasses import dataclass
from typing import Any

from pydantic import ValidationError

from app.agent.prompt import SYSTEM_PROMPT, user_message
from app.agent.providers.base import ChatMessage, Completion, LLMProvider
from app.agent.schemas import (
    CREATE_OPERATIONS,
    MAX_OPERATIONS,
    AgentRequest,
    ClarificationResponse,
    ReadyResponse,
    UnsupportedResponse,
    agent_response_adapter,
    target_ids,
)

AgentResult = ReadyResponse | ClarificationResponse | UnsupportedResponse

REPHRASE_MESSAGE = "I couldn't turn that into a design change. Try rephrasing."
TOO_MANY_MESSAGE = f"That's too many changes at once (up to {MAX_OPERATIONS}). Try fewer at a time."
MAX_ATTEMPTS = 2


def _validation_summary(error: ValidationError) -> str:
    parts = []
    for issue in error.errors()[:3]:
        where = ".".join(str(part) for part in issue["loc"])
        parts.append(f"{where}: {issue['msg']}" if where else issue["msg"])
    return "; ".join(parts)


PLACEHOLDER = re.compile(r"^\$(\d+)$")


def unknown_ids(result: AgentResult, known: set[str]) -> list[str]:
    """Object IDs in the answer that aren't in the context (the model must never invent one).
    "$k" is allowed only in a later operation, when operation k creates an object."""
    if not isinstance(result, ReadyResponse):
        return []
    unknown: list[str] = []
    for index, op in enumerate(result.operations):
        for object_id in target_ids(op):
            match = PLACEHOLDER.match(object_id)
            if match:
                step = int(match.group(1))
                if not (
                    1 <= step <= index
                    and result.operations[step - 1].operation in CREATE_OPERATIONS
                ):
                    unknown.append(object_id)
            elif object_id not in known:
                unknown.append(object_id)
    return unknown


# The prompt calls "objectIds" / "objectId" "ids" / "id" for short, and models sometimes
# copy the short name. Only the name is fixed; validation is exactly as strict.
SHORT_NAMES = {"ids": "objectIds", "id": "objectId"}


def _full_parameter_names(data: dict[str, Any]) -> None:
    operations = data.get("operations")
    if not isinstance(operations, list):
        return
    for operation in operations:
        parameters = operation.get("parameters") if isinstance(operation, dict) else None
        if not isinstance(parameters, dict):
            continue
        for short, full in SHORT_NAMES.items():
            if short in parameters and full not in parameters:
                parameters[full] = parameters.pop(short)


def parse_reply(raw: str, known_ids: set[str] | None = None) -> AgentResult | str:
    """The validated response, or a short description of what was wrong (for the retry)."""
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return "the reply was not valid JSON"
    if not isinstance(data, dict):
        return "the reply must be one JSON object"
    _full_parameter_names(data)
    operations = data.get("operations")
    too_many = isinstance(operations, list) and len(operations) > MAX_OPERATIONS
    if data.get("status") == "ready" and too_many:
        return UnsupportedResponse(status="unsupported", message=TOO_MANY_MESSAGE)
    try:
        result = agent_response_adapter.validate_python(data)
    except ValidationError as error:
        return _validation_summary(error)
    missing = unknown_ids(result, known_ids or set())
    if missing:
        return (
            f'unknown object id {missing[0]!r}: use only ids from the context, or "$k" '
            "for the object created by an earlier operation k"
        )
    return result


@dataclass
class InterpretStats:
    """Filled in while interpreting (also when it times out part-way): for the request log."""

    attempts: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0

    def add(self, completion: Completion) -> None:
        self.attempts += 1
        self.prompt_tokens += completion.prompt_tokens or 0
        self.completion_tokens += completion.completion_tokens or 0


async def interpret(
    request: AgentRequest, provider: LLMProvider, stats: InterpretStats | None = None
) -> AgentResult:
    """Raises ProviderError when the provider itself fails (the API maps it to a message)."""
    stats = stats if stats is not None else InterpretStats()
    messages = [
        ChatMessage("system", SYSTEM_PROMPT),
        ChatMessage("user", user_message(request)),
    ]
    for _ in range(MAX_ATTEMPTS):
        completion = await provider.complete_json(messages)
        stats.add(completion)
        raw = completion.content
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
