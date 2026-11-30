"""Deterministic provider for tests and for running without an API key."""

import json
from collections.abc import Sequence

from app.agent.providers.base import ChatMessage, Completion, ProviderError

NO_KEY_REPLY = json.dumps(
    {
        "status": "unsupported",
        "message": "The fake assistant is on, so nothing was changed. "
        "Set an API key in backend/.env to use a real model.",
    }
)


class FakeProvider:
    """Plays scripted replies in order (a ProviderError entry is raised); then repeats the
    last one. Records every call's messages."""

    def __init__(self, replies: Sequence[str | ProviderError] = (NO_KEY_REPLY,)) -> None:
        if not replies:
            raise ValueError("FakeProvider needs at least one reply")
        self._replies = list(replies)
        self.calls: list[list[ChatMessage]] = []

    async def complete_json(self, messages: Sequence[ChatMessage]) -> Completion:
        self.calls.append(list(messages))
        index = min(len(self.calls) - 1, len(self._replies) - 1)
        reply = self._replies[index]
        if isinstance(reply, ProviderError):
            raise reply
        return Completion(reply)
