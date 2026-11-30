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


class LLMProvider(Protocol):
    async def complete_json(self, messages: Sequence[ChatMessage]) -> str:
        """Returns the model's reply text, which should be one JSON object."""
        ...
