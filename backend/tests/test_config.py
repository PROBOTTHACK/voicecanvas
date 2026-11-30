import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_defaults() -> None:
    settings = Settings(_env_file=None)
    assert settings.app_env == "development"
    assert settings.cors_origins == ["http://localhost:5173"]
    assert settings.max_request_bytes > 0


def test_env_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VOICECANVAS_APP_ENV", "test")
    monkeypatch.setenv("VOICECANVAS_CORS_ORIGINS", '["https://app.example.com"]')
    settings = Settings(_env_file=None)
    assert settings.app_env == "test"
    assert settings.cors_origins == ["https://app.example.com"]


def preflight(client: TestClient, origin: str) -> dict[str, str]:
    response = client.options(
        "/api/health",
        headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
    )
    return dict(response.headers)


def test_cors_allows_configured_origin() -> None:
    client = TestClient(create_app(Settings(_env_file=None)))
    headers = preflight(client, "http://localhost:5173")
    assert headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_cors_rejects_other_origin() -> None:
    client = TestClient(create_app(Settings(_env_file=None)))
    headers = preflight(client, "https://evil.example.com")
    assert "access-control-allow-origin" not in headers
