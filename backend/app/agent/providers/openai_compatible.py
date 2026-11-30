"""Any OpenAI-compatible chat-completions API: Groq, Gemini (OpenAI compatibility),
OpenRouter, a local server... Plain httpx, no SDK."""

from collections.abc import Sequence

import httpx

from app.agent.providers.base import ChatMessage, ProviderError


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
    ) -> None:
        self._url = base_url.rstrip("/") + "/chat/completions"
        self._model = model
        self._api_key = api_key
        self._timeout = timeout_seconds
        self._json_mode = json_mode
        self._transport = transport

    async def complete_json(self, messages: Sequence[ChatMessage]) -> str:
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
            content = response.json()["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise ProviderError("unavailable", "unexpected response shape") from exc
        if not isinstance(content, str) or not content.strip():
            raise ProviderError("unavailable", "empty reply")
        return content
