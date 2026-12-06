"""Sign in with Google against a fake Google (real RSA keys, real JWT checks; real database)."""

import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.auth.google import JWKS_URL, TOKEN_URL, GoogleOAuth
from app.auth.sessions import COOKIE_NAME
from app.config import Settings
from app.main import create_app
from tests.test_designs import OURS, PASSWORD

CLIENT_ID = "voicecanvas-test.apps.googleusercontent.com"
APP = "http://localhost:5173"


class FakeGoogle:
    """Google's token and key endpoints. `claims` changes what the next ID token says."""

    def __init__(self) -> None:
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.kid = "test-key"
        self.claims: dict[str, Any] = {}
        self.nonce = ""
        self.sign_with: Any = None
        self.token_status = 200
        self.exchanges: list[dict[str, str]] = []

    def jwks(self) -> dict[str, Any]:
        public = jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key(), as_dict=True)
        return {"keys": [{**public, "kid": self.kid, "alg": "RS256", "use": "sig"}]}

    def id_token(self) -> str:
        now = int(time.time())
        claims = {
            "iss": "https://accounts.google.com",
            "aud": CLIENT_ID,
            "sub": "google-123",
            "email": "kim@example.com",
            "email_verified": True,
            "nonce": self.nonce,
            "iat": now,
            "exp": now + 600,
            **self.claims,
        }
        claims = {key: value for key, value in claims.items() if value is not None}
        return jwt.encode(
            claims, self.sign_with or self.key, algorithm="RS256", headers={"kid": self.kid}
        )

    def handler(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == JWKS_URL:
            return httpx.Response(200, json=self.jwks())
        if url == TOKEN_URL:
            form = {key: values[0] for key, values in parse_qs(request.content.decode()).items()}
            self.exchanges.append(form)
            if self.token_status != 200:
                return httpx.Response(self.token_status, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"id_token": self.id_token(), "token_type": "Bearer"})
        return httpx.Response(404)


@contextmanager
def app_with_google(database_url: str, **overrides: Any) -> Iterator[tuple[TestClient, FakeGoogle]]:
    fake = FakeGoogle()
    google = GoogleOAuth(CLIENT_ID, "secret", transport=httpx.MockTransport(fake.handler))
    settings = Settings(_env_file=None, database_url=database_url, public_url=APP, **overrides)
    app = create_app(settings, google=google)
    with TestClient(app, headers=OURS, follow_redirects=False) as client:
        yield client, fake


@pytest.fixture
def google_client(database_url: str) -> Iterator[tuple[TestClient, FakeGoogle]]:
    with app_with_google(database_url) as pair:
        yield pair


def sign_in(
    client: TestClient, fake: FakeGoogle, return_to: str | None = None, **query: str
) -> Any:
    """The whole round trip: start, (Google), callback. Returns the callback's redirect."""
    params = {"return": return_to} if return_to is not None else {}
    started = client.get("/api/auth/google/start", params=params)
    assert started.status_code == 302
    sent = parse_qs(urlparse(started.headers["location"]).query)
    fake.nonce = sent["nonce"][0]
    callback = {"code": "the-code", "state": sent["state"][0], **query}
    return client.get("/api/auth/google/callback", params=callback)


def me(client: TestClient) -> Any:
    return client.get("/api/auth/me").json()


def test_start_redirects_to_google_with_pkce(google_client: tuple[TestClient, FakeGoogle]) -> None:
    client, _fake = google_client
    started = client.get("/api/auth/google/start")
    location = urlparse(started.headers["location"])
    query = parse_qs(location.query)
    assert location.netloc == "accounts.google.com"
    assert query["client_id"] == [CLIENT_ID]
    assert query["redirect_uri"] == [f"{APP}/api/auth/google/callback"]
    assert query["code_challenge_method"] == ["S256"]
    assert query["scope"] == ["openid email"]
    cookie = started.headers["set-cookie"]
    assert "vc_oauth=" in cookie and "HttpOnly" in cookie and "Path=/api/auth/google" in cookie


def test_first_sign_in_creates_an_account_and_a_session(
    google_client: tuple[TestClient, FakeGoogle],
) -> None:
    client, fake = google_client
    done = sign_in(client, fake)
    assert done.status_code == 302
    assert done.headers["location"] == f"{APP}/#/"
    assert client.cookies.get(COOKIE_NAME)
    assert me(client)["account"]["email"] == "kim@example.com"
    assert me(client)["providers"] == {"google": True}
    # The code went with the PKCE verifier and our redirect address.
    exchange = fake.exchanges[0]
    assert exchange["code"] == "the-code" and exchange["code_verifier"]
    assert exchange["redirect_uri"] == f"{APP}/api/auth/google/callback"
    # A Google-only account has no password to sign in with.
    client.post("/api/auth/logout")
    refused = client.post(
        "/api/auth/login", json={"email": "kim@example.com", "password": PASSWORD}
    )
    assert refused.status_code == 401


def test_links_the_account_with_the_same_email_and_finds_it_by_subject_later(
    google_client: tuple[TestClient, FakeGoogle],
) -> None:
    client, fake = google_client
    address = f"lee-{uuid.uuid4().hex[:6]}@example.com"
    registered = client.post("/api/auth/register", json={"email": address, "password": PASSWORD})
    account_id = registered.json()["id"]
    client.post("/api/auth/logout")

    fake.claims = {"email": address.upper(), "sub": "google-lee"}
    sign_in(client, fake)
    assert me(client)["account"]["id"] == account_id
    client.post("/api/auth/logout")

    # Their Google email changed later: still the same account, found by subject.
    fake.claims = {"email": "new-address@example.com", "sub": "google-lee"}
    sign_in(client, fake)
    assert me(client)["account"]["id"] == account_id
    client.post("/api/auth/logout")
    # The password still works too.
    assert (
        client.post("/api/auth/login", json={"email": address, "password": PASSWORD}).status_code
        == 200
    )


def test_returns_to_where_the_person_was(google_client: tuple[TestClient, FakeGoogle]) -> None:
    client, fake = google_client
    fake.claims = {"sub": "google-ret", "email": "ret@example.com"}
    assert (
        sign_in(client, fake, "#/design/abc-123").headers["location"] == f"{APP}/#/design/abc-123"
    )
    client.post("/api/auth/logout")
    # Anything that isn't a route of the app goes Home.
    assert sign_in(client, fake, "https://evil.example/").headers["location"] == f"{APP}/#/"


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": "someone-else.apps.googleusercontent.com"},
        {"iss": "https://evil.example"},
        {"exp": int(time.time()) - 3600, "iat": int(time.time()) - 7200},
        {"email_verified": False},
        {"email_verified": None},
        {"nonce": "replayed-nonce"},
        {"sub": None},
    ],
)
def test_bad_id_tokens_are_refused(database_url: str, claims: dict[str, Any]) -> None:
    with app_with_google(database_url) as (client, fake):
        fake.claims = claims
        started = client.get("/api/auth/google/start")
        sent = parse_qs(urlparse(started.headers["location"]).query)
        fake.nonce = sent["nonce"][0]
        done = client.get(
            "/api/auth/google/callback", params={"code": "c", "state": sent["state"][0]}
        )
        assert done.headers["location"] == f"{APP}/?signin=failed#/"
        assert not client.cookies.get(COOKIE_NAME)


def test_a_token_signed_by_another_key_is_refused(
    google_client: tuple[TestClient, FakeGoogle],
) -> None:
    client, fake = google_client
    fake.sign_with = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    assert sign_in(client, fake).headers["location"] == f"{APP}/?signin=failed#/"
    assert me(client)["account"] is None


def test_wrong_state_missing_cookie_and_failed_exchange(
    google_client: tuple[TestClient, FakeGoogle],
) -> None:
    client, fake = google_client
    client.get("/api/auth/google/start")
    forged = client.get("/api/auth/google/callback", params={"code": "c", "state": "forged"})
    assert forged.headers["location"] == f"{APP}/?signin=failed#/"

    client.cookies.clear()
    no_cookie = client.get("/api/auth/google/callback", params={"code": "c", "state": "x"})
    assert no_cookie.headers["location"] == f"{APP}/?signin=failed#/"

    fake.token_status = 400
    assert sign_in(client, fake).headers["location"] == f"{APP}/?signin=failed#/"
    assert me(client)["account"] is None


def test_cancelled_on_googles_page(google_client: tuple[TestClient, FakeGoogle]) -> None:
    client, fake = google_client
    client.get("/api/auth/google/start", params={"return": "#/design/x"})
    done = client.get("/api/auth/google/callback", params={"error": "access_denied"})
    assert done.headers["location"] == f"{APP}/?signin=cancelled#/design/x"
    assert fake.exchanges == []


def test_not_set_up(database_url: str) -> None:
    settings = Settings(_env_file=None, database_url=database_url, public_url=APP)
    with TestClient(create_app(settings), headers=OURS, follow_redirects=False) as client:
        assert client.get("/api/auth/me").json() == {
            "account": None,
            "providers": {"google": False},
        }
        started = client.get("/api/auth/google/start")
        assert started.headers["location"] == f"{APP}/?signin=unavailable#/"
