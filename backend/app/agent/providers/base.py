"""The LLM behind a swappable interface (no vendor lock-in)."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

Role = Literal["system", "user", "assistant"]
ProviderErrorKind = Literal["timeout", "rate_limited", "auth", "config", "unavailable"]


@dataclass(frozen=True)
class ChatMessage:
    role: Role
    content: str


class ProviderError(Exception):
    """A provider call failed. ``kind`` picks the user-facing message; ``detail`` is for logs."""

    def __init__(self, kind: ProviderErrorKind, detail: str = "") -> None:
        super().__init__(f"{kind}: {detail}" if detail else kind)
        self.kind: ProviderErrorKind = kind
        self.detail = detail


@dataclass(frozen=True)
class Completion:
    """The model's reply text (should be one JSON object) and token usage when reported."""

    content: str
    prompt_tokens: int | None = None
    completion_tokens: int | None = None


class LLMProvider(Protocol):
    async def complete_json(self, messages: Sequence[ChatMessage]) -> Completion: ...
