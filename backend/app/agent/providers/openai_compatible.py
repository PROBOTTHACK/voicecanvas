"""Any OpenAI-compatible chat-completions API: Groq, Gemini (OpenAI compatibility),
OpenRouter, a local server... Plain httpx, no SDK."""

import asyncio
from collections.abc import Sequence
from typing import Any

import httpx

from app.agent.providers.base import ChatMessage, Completion, ProviderError


def _token_count(usage: Any, key: str) -> int | None:
    value = usage.get(key) if isinstance(usage, dict) else None
    return value if isinstance(value, int) and value >= 0 else None


class OpenAICompatibleProvider:
    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str,
        timeout_seconds: float,
        json_mode: bool = True,
        transport: httpx.AsyncBaseTransport | None = None,
        retry_delay_seconds: float = 0.5,
    ) -> None:
        self._url = base_url.rstrip("/") + "/chat/completions"
        self._model = model
        self._api_key = api_key
        self._timeout = timeout_seconds
        self._json_mode = json_mode
        self._transport = transport
        self._retry_delay = retry_delay_seconds

    async def complete_json(self, messages: Sequence[ChatMessage]) -> Completion:
        """One call; a transient failure (server error, dropped connection) is retried once.
        Auth, configuration and rate-limit errors are never retried."""
        try:
            return await self._call(messages)
        except ProviderError as error:
            if error.kind != "unavailable":
                raise
        await asyncio.sleep(self._retry_delay)
        return await self._call(messages)

    async def _call(self, messages: Sequence[ChatMessage]) -> Completion:
        body: dict[str, object] = {
            "model": self._model,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
            "temperature": 0,
        }
        if self._json_mode:
            body["response_format"] = {"type": "json_object"}
        headers = {"Authorization": f"Bearer {self._api_key}"}

        try:
            async with httpx.AsyncClient(
                timeout=self._timeout, transport=self._transport
            ) as client:
                response = await client.post(self._url, json=body, headers=headers)
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", str(exc)) from exc
        except httpx.HTTPError as exc:
            raise ProviderError("unavailable", str(exc)) from exc

        status = response.status_code
        if status in (401, 403):
            raise ProviderError("auth", f"HTTP {status}")
        if status == 429:
            raise ProviderError("rate_limited", "HTTP 429")
        if status in (400, 404, 422):
            raise ProviderError("config", f"HTTP {status}: {response.text[:300]}")
        if status >= 400:
            raise ProviderError("unavailable", f"HTTP {status}")

        try:
            data = response.json()
            content = data["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise ProviderError("unavailable", "unexpected response shape") from exc
        if not isinstance(content, str) or not content.strip():
            raise ProviderError("unavailable", "empty reply")
        usage = data.get("usage") if isinstance(data, dict) else None
        return Completion(
            content,
            prompt_tokens=_token_count(usage, "prompt_tokens"),
            completion_tokens=_token_count(usage, "completion_tokens"),
        )
