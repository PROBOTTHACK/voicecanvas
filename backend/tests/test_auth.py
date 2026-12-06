"""P-2: accounts (real database through the P-1 harness)."""

import logging
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.auth.passwords import hash_password, needs_rehash, verify_password
from app.auth.sessions import COOKIE_NAME
from app.config import Settings
from app.main import create_app

OURS = {"Origin": "http://localhost:5173"}
PASSWORD = "correct horse battery"
# /me lists the sign-in methods set up besides passwords; none in these tests.
NO_PROVIDERS = {"google": False}


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def client(database_url: str, clock: Clock) -> Iterator[TestClient]:
    app = create_app(Settings(_env_file=None, database_url=database_url))
    app.state.clock = clock
    with TestClient(app, headers=OURS) as test_client:
        yield test_client


def email() -> str:
    import uuid

    return f"user-{uuid.uuid4().hex[:8]}@example.com"


def register(client: TestClient, address: str, password: str = PASSWORD) -> Any:
    return client.post("/api/auth/register", json={"email": address, "password": password})


def login(client: TestClient, address: str, password: str = PASSWORD) -> Any:
    return client.post("/api/auth/login", json={"email": address, "password": password})


def test_register_signs_in(client: TestClient) -> None:
    address = email()
    response = register(client, f"  {address.upper()} ")
    assert response.status_code == 201
    body = response.json()
    assert body["email"] == address
    assert set(body) == {"id", "email", "hasPassword"}
    assert body["hasPassword"] is True
    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json() == {"account": body, "providers": NO_PROVIDERS}


def test_cookie_flags(client: TestClient) -> None:
    header = register(client, email()).headers["set-cookie"]
    assert header.startswith(f"{COOKIE_NAME}=")
    lowered = header.lower()
    assert "httponly" in lowered and "samesite=lax" in lowered and "path=/api" in lowered
    assert "max-age=2592000" in lowered
    assert "secure" not in lowered  # local http development


def test_secure_cookie_in_production() -> None:
    assert Settings(_env_file=None, app_env="production").secure_cookies
    assert not Settings(_env_file=None).secure_cookies
    assert Settings(_env_file=None, cookie_secure=True).secure_cookies


def test_logout_and_login(client: TestClient) -> None:
    address = email()
    register(client, address)
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").json() == {"account": None, "providers": NO_PROVIDERS}
    assert login(client, address).status_code == 200
    assert client.get("/api/auth/me").json()["account"]["email"] == address


def test_logout_revokes_the_session_server_side(client: TestClient) -> None:
    register(client, email())
    token = client.cookies.get(COOKIE_NAME)
    client.post("/api/auth/logout")
    client.cookies.set(COOKIE_NAME, token or "", path="/api")
    assert client.get("/api/auth/me").json() == {"account": None, "providers": NO_PROVIDERS}


def test_duplicate_email(client: TestClient) -> None:
    address = email()
    register(client, address)
    response = register(client, address.upper())
    assert response.status_code == 409
    assert response.json() == {
        "detail": "An account with this email already exists. Sign in instead."
    }


@pytest.mark.parametrize(
    ("address", "password", "message"),
    [
        ("not-an-email", PASSWORD, "Enter a valid email address."),
        ("a@b", PASSWORD, "Enter a valid email address."),
        ("x@example.com", "short", "Use at least 8 characters for your password."),
        ("x@example.com", "p" * 201, "That password is too long (at most 200 characters)."),
    ],
)
def test_register_validation(client: TestClient, address: str, password: str, message: str) -> None:
    response = register(client, address, password)
    assert response.status_code == 422
    assert response.json() == {"detail": message}


def test_malformed_body_is_one_plain_sentence(client: TestClient) -> None:
    response = client.post("/api/auth/login", json={"email": "x@example.com"})
    assert response.status_code == 422
    assert response.json() == {"detail": "The request was malformed."}


def test_wrong_password_and_unknown_email_look_the_same(client: TestClient) -> None:
    address = email()
    register(client, address)
    client.post("/api/auth/logout")
    wrong = login(client, address, "not the password")
    unknown = login(client, email())
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json() == {"detail": "That email and password don't match."}


def test_session_expires(client: TestClient, clock: Clock) -> None:
    register(client, email())
    clock.now += timedelta(days=31)
    assert client.get("/api/auth/me").json() == {"account": None, "providers": NO_PROVIDERS}


def test_session_slides_while_in_use(client: TestClient, clock: Clock) -> None:
    register(client, email())
    for _ in range(3):
        clock.now += timedelta(days=20)
        response = client.get("/api/auth/me")
        assert response.json()["account"] is not None
        assert COOKIE_NAME in response.headers.get("set-cookie", "")  # refreshed


@pytest.mark.parametrize(
    "headers",
    [{"Origin": "https://evil.example.com"}, {"Origin": "null"}],
)
def test_foreign_origin_is_refused(database_url: str, headers: dict[str, str]) -> None:
    app = create_app(Settings(_env_file=None, database_url=database_url))
    with TestClient(app) as client:
        response = client.post(
            "/api/auth/register", json={"email": email(), "password": PASSWORD}, headers=headers
        )
    assert response.status_code == 403
    assert response.json() == {"detail": "This request didn't come from VoiceCanvas."}


def test_no_origin_needs_the_voicecanvas_header(database_url: str) -> None:
    app = create_app(Settings(_env_file=None, database_url=database_url))
    with TestClient(app) as client:
        body = {"email": email(), "password": PASSWORD}
        assert client.post("/api/auth/register", json=body).status_code == 403
        assert (
            client.post("/api/auth/register", json=body, headers={"X-VoiceCanvas": "1"}).status_code
            == 201
        )
        # Reading is always allowed.
        assert client.get("/api/auth/me").json()["account"] is not None


def test_wrong_passwords_are_limited_per_email(client: TestClient) -> None:
    address = email()
    register(client, address)
    client.post("/api/auth/logout")
    statuses = [login(client, address, "nope nope nope").status_code for _ in range(6)]
    assert statuses == [401] * 5 + [429]
    assert login(client, address).status_code == 429  # even the right password, for a while


def test_sign_ups_are_limited_per_ip(client: TestClient) -> None:
    statuses = [register(client, email()).status_code for _ in range(6)]
    assert statuses == [201] * 5 + [429]


def test_database_down_is_a_calm_503() -> None:
    settings = Settings(_env_file=None, database_url="postgresql+asyncpg://x:y@127.0.0.1:1/none")
    with TestClient(create_app(settings), headers=OURS) as client:
        response = client.post(
            "/api/auth/login", json={"email": "x@example.com", "password": PASSWORD}
        )
        assert response.status_code == 503
        assert "Accounts are unavailable right now" in response.json()["detail"]
        # The rest of the app still answers.
        assert client.get("/api/health").json()["status"] == "ok"


def test_passwords_never_leave_the_server(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    response = register(client, email())
    assert PASSWORD not in response.text and "argon2" not in response.text
    assert PASSWORD not in caplog.text


def test_password_hashing() -> None:
    stored = hash_password(PASSWORD)
    assert stored.startswith("$argon2id$")
    assert verify_password(stored, PASSWORD)
    assert not verify_password(stored, "something else")
    assert not verify_password(None, PASSWORD)
    assert not verify_password("not a hash", PASSWORD)
    assert not needs_rehash(stored)


def test_signed_out_is_not_an_error(client: TestClient) -> None:
    response = client.get("/api/auth/me")
    assert response.status_code == 200
    assert response.json() == {"account": None, "providers": NO_PROVIDERS}
    client.cookies.set(COOKIE_NAME, "made-up-token", path="/api")
    assert client.get("/api/auth/me").json() == {"account": None, "providers": NO_PROVIDERS}
