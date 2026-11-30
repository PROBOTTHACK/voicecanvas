from fastapi import APIRouter
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

# No database here, so the result doesn't depend on whether PostgreSQL is running
# (tests/test_db.py covers "ok").
NO_DATABASE = "postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none"


def make_client() -> TestClient:
    return TestClient(create_app(Settings(_env_file=None, database_url=NO_DATABASE)))


def test_health_returns_ok() -> None:
    response = make_client().get("/api/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "voicecanvas-backend",
        "version": "0.1.0",
        "database": "unavailable",
    }


def test_unknown_route_is_json_404() -> None:
    response = make_client().get("/api/nope")
    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}


def test_unexpected_error_hides_internals() -> None:
    app = create_app(Settings(_env_file=None))
    boom = APIRouter()

    @boom.get("/boom")
    def explode() -> None:
        raise RuntimeError("secret internal detail")

    app.include_router(boom, prefix="/api")
    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/api/boom")
    assert response.status_code == 500
    assert response.json() == {"detail": "Something went wrong on the server. Please try again."}
    assert "secret" not in response.text
