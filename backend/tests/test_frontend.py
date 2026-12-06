"""Production serving of the built frontend, and the API docs switched off in production."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def dist(tmp_path: Path) -> Path:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>VoiceCanvas</title>", "utf-8")
    (tmp_path / "assets" / "index-abc123.js").write_text("console.log(1)", "utf-8")
    (tmp_path / "favicon.svg").write_text("<svg/>", "utf-8")
    (tmp_path.parent / "secret.txt").write_text("not for you", "utf-8")
    return tmp_path


def client_for(dist: Path, **overrides: object) -> TestClient:
    settings = Settings(_env_file=None, frontend_dist=str(dist), **overrides)  # type: ignore[arg-type]
    return TestClient(create_app(settings))


def test_serves_the_app_its_assets_and_falls_back_to_index(dist: Path) -> None:
    with client_for(dist) as client:
        home = client.get("/")
        assert home.status_code == 200 and "VoiceCanvas" in home.text
        assert home.headers["cache-control"] == "no-cache"
        asset = client.get("/assets/index-abc123.js")
        assert asset.text == "console.log(1)"
        assert "immutable" in asset.headers["cache-control"]
        assert client.get("/favicon.svg").text == "<svg/>"
        # Any other address is the app (it routes with the hash).
        assert "VoiceCanvas" in client.get("/some/where").text


def test_the_api_is_untouched_and_files_outside_dist_stay_out(dist: Path) -> None:
    with client_for(dist) as client:
        assert client.get("/api/health").json()["status"] == "ok"
        missing = client.get("/api/nope")
        assert missing.status_code == 404 and missing.json() == {"detail": "Not Found"}
        sneaky = client.get("/..%2Fsecret.txt")
        assert "not for you" not in sneaky.text


def test_docs_only_in_development(dist: Path) -> None:
    with client_for(dist) as client:
        assert client.get("/openapi.json").status_code == 200
    with client_for(dist, app_env="production") as client:
        assert client.get("/docs").headers["content-type"].startswith("text/html")
        assert "VoiceCanvas" in client.get("/docs").text  # just the app, no API docs
        assert "openapi" not in client.get("/openapi.json").text


def test_a_missing_build_is_a_clear_startup_error(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="npm run build"):
        create_app(Settings(_env_file=None, frontend_dist=str(tmp_path / "nothing")))
