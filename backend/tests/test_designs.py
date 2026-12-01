"""P-3: designs kept in an account (real database through the P-1 harness)."""

import asyncio
import copy
import json
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import asyncpg
import pytest
from fastapi.testclient import TestClient

from app.auth.sessions import COOKIE_NAME
from app.config import Settings
from app.designs.envelope import EnvelopeError, check_project, parse_save_body
from app.main import create_app
from tests.conftest import _asyncpg_dsn

OURS = {"Origin": "http://localhost:5173"}
PASSWORD = "correct horse battery"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32


def project(
    design_id: str, name: str = "Poster", updated_at: str = "2026-12-01T12:00:00.000Z"
) -> dict[str, Any]:
    return {
        "format": "voicecanvas",
        "version": 3,
        "savedAt": "2026-12-01T12:00:00.000Z",
        "document": {
            "id": design_id,
            "name": name,
            "width": 1080,
            "height": 1080,
            "background": "#FFFFFF",
            "objects": [],
            "assets": {},
            "createdAt": "2026-12-01T11:00:00.000Z",
            "updatedAt": updated_at,
        },
    }


def new_id() -> str:
    return str(uuid.uuid4())


def sign_up(client: TestClient) -> str:
    """Registers a new account and signs the client in as it; its session token."""
    address = f"user-{uuid.uuid4().hex[:8]}@example.com"
    response = client.post("/api/auth/register", json={"email": address, "password": PASSWORD})
    assert response.status_code == 201
    token = client.cookies.get(COOKIE_NAME)
    assert token
    return token


def use(client: TestClient, token: str | None) -> None:
    """Switches the client to another account (None: signed out). One client per app,
    because each TestClient runs its own event loop and the engine's pool can't be shared
    across loops."""
    client.cookies.clear()
    if token is not None:
        client.cookies.set(COOKIE_NAME, token, path="/api")


@contextmanager
def signed_in(database_url: str, **overrides: Any) -> Iterator[TestClient]:
    settings = Settings(_env_file=None, database_url=database_url, **overrides)
    with TestClient(create_app(settings), headers=OURS) as client:
        sign_up(client)
        yield client


@pytest.fixture
def client(database_url: str) -> Iterator[TestClient]:
    with signed_in(database_url) as test_client:
        yield test_client


def create(client: TestClient, design_id: str, body: dict[str, Any] | None = None) -> Any:
    return client.put(f"/api/designs/{design_id}", json={"project": body or project(design_id)})


def update(
    client: TestClient, design_id: str, revision: int, body: dict[str, Any] | None = None
) -> Any:
    return client.put(
        f"/api/designs/{design_id}",
        json={"project": body or project(design_id)},
        headers={"If-Match": f'"{revision}"'},
    )


# --- Flows ---------------------------------------------------------------------------


def test_create_get_update_delete(client: TestClient) -> None:
    design_id = new_id()
    created = create(client, design_id)
    assert created.status_code == 201
    assert created.headers["etag"] == '"1"'
    assert created.json() == {
        "summary": {
            "id": design_id,
            "name": "Poster",
            "width": 1080,
            "height": 1080,
            "updatedAt": "2026-12-01T12:00:00.000Z",
            "revision": 1,
            "hasThumbnail": False,
        }
    }

    got = client.get(f"/api/designs/{design_id}")
    assert got.status_code == 200
    assert got.headers["etag"] == '"1"'
    assert got.json()["project"] == project(design_id)
    assert got.json()["summary"]["revision"] == 1

    renamed = project(design_id, name="Poster v2", updated_at="2026-12-01T13:00:00.000Z")
    updated = update(client, design_id, 1, renamed)
    assert updated.status_code == 200
    assert updated.headers["etag"] == '"2"'
    assert updated.json()["summary"]["name"] == "Poster v2"
    assert client.get(f"/api/designs/{design_id}").json()["project"] == renamed

    assert client.delete(f"/api/designs/{design_id}").status_code == 204
    assert client.get(f"/api/designs/{design_id}").status_code == 404
    assert client.delete(f"/api/designs/{design_id}").status_code == 404


def test_list_is_newest_first_and_summaries_only(client: TestClient) -> None:
    older, newer = new_id(), new_id()
    create(client, older, project(older, "Older", "2026-11-01T00:00:00.000Z"))
    create(client, newer, project(newer, "Newer", "2026-12-01T00:00:00.000Z"))
    designs = client.get("/api/designs").json()["designs"]
    assert [design["name"] for design in designs] == ["Newer", "Older"]
    assert set(designs[0]) == {
        "id",
        "name",
        "width",
        "height",
        "updatedAt",
        "revision",
        "hasThumbnail",
    }


def test_fractional_page_size_round_trips(client: TestClient) -> None:
    design_id = new_id()
    body = project(design_id)
    body["document"]["width"] = 793.7
    assert create(client, design_id, body).json()["summary"]["width"] == 793.7


def test_stale_revision_is_a_conflict_and_changes_nothing(client: TestClient) -> None:
    design_id = new_id()
    create(client, design_id)
    assert update(client, design_id, 1, project(design_id, "Tab A")).status_code == 200
    stale = update(client, design_id, 1, project(design_id, "Tab B"))
    assert stale.status_code == 409
    assert stale.json() == {"detail": "This design was changed somewhere else.", "revision": 2}
    assert stale.headers["etag"] == '"2"'
    assert client.get(f"/api/designs/{design_id}").json()["summary"]["name"] == "Tab A"


def test_create_on_a_taken_id_is_a_conflict(client: TestClient) -> None:
    design_id = new_id()
    create(client, design_id)
    again = create(client, design_id, project(design_id, "Other"))
    assert again.status_code == 409
    assert again.json()["revision"] == 1
    assert client.get(f"/api/designs/{design_id}").json()["summary"]["name"] == "Poster"


def test_update_of_a_missing_design_is_404(client: TestClient) -> None:
    assert update(client, new_id(), 1).status_code == 404


def test_malformed_if_match(client: TestClient) -> None:
    design_id = new_id()
    create(client, design_id)
    for value in ["1", 'W/"1"', '"one"', '""', "*"]:
        response = client.put(
            f"/api/designs/{design_id}",
            json={"project": project(design_id)},
            headers={"If-Match": value},
        )
        assert response.status_code == 422, value


# --- Owner scoping -------------------------------------------------------------------


def test_other_accounts_see_nothing(client: TestClient) -> None:
    owner = client.cookies.get(COOKIE_NAME)
    design_id = new_id()
    create(client, design_id)
    client.put(
        f"/api/designs/{design_id}/thumbnail", content=PNG, headers={"Content-Type": "image/png"}
    )
    sign_up(client)  # now someone else
    assert client.get(f"/api/designs/{design_id}").status_code == 404
    assert client.get(f"/api/designs/{design_id}/thumbnail").status_code == 404
    assert update(client, design_id, 1).status_code == 404
    assert client.delete(f"/api/designs/{design_id}").status_code == 404
    response = client.put(
        f"/api/designs/{design_id}/thumbnail", content=PNG, headers={"Content-Type": "image/png"}
    )
    assert response.status_code == 404
    assert client.get("/api/designs").json() == {"designs": []}
    # The same document id is independent in another account.
    assert create(client, design_id, project(design_id, "Mine")).status_code == 201
    assert client.get(f"/api/designs/{design_id}").json()["summary"]["name"] == "Mine"
    use(client, owner)
    assert client.get(f"/api/designs/{design_id}").json()["summary"]["name"] == "Poster"
    assert client.get(f"/api/designs/{design_id}/thumbnail").status_code == 200


# --- Envelope and size ---------------------------------------------------------------


def _without(body: dict[str, Any], *path: str) -> dict[str, Any]:
    changed = copy.deepcopy(body)
    target = changed
    for key in path[:-1]:
        target = target[key]
    del target[path[-1]]
    return changed


def _with(body: dict[str, Any], value: Any, *path: str) -> dict[str, Any]:
    changed = copy.deepcopy(body)
    target = changed
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    return changed


def test_envelope_rejections(client: TestClient) -> None:
    design_id = new_id()
    good = project(design_id)
    cases: list[tuple[dict[str, Any], str]] = [
        (_with(good, "photoshop", "format"), "This isn't a VoiceCanvas design."),
        (_with(good, 4, "version"), "newer version"),
        (_with(good, True, "version"), "This isn't a VoiceCanvas design."),
        (_without(good, "document"), "This isn't a VoiceCanvas design."),
        (_without(good, "savedAt"), "This isn't a VoiceCanvas design."),
        (_with(good, new_id(), "document", "id"), "doesn't match the address"),
        (_with(good, "x" * 101, "document", "name"), "at most 100 characters"),
        (_with(good, "", "document", "name"), "at most 100 characters"),
        (_with(good, 0, "document", "width"), "width and height"),
        (_with(good, 10_001, "document", "height"), "width and height"),
        (_with(good, "1080", "document", "width"), "width and height"),
        (_with(good, 5, "document", "updatedAt"), "This isn't a VoiceCanvas design."),
        (_with(good, ["a\x00b"], "document", "objects"), "can't be saved"),
    ]
    for body, message in cases:
        response = create(client, design_id, body)
        assert response.status_code == 422, message
        assert message in response.json()["detail"]
    assert client.get("/api/designs").json() == {"designs": []}


def test_malformed_bodies(client: TestClient) -> None:
    design_id = new_id()
    url = f"/api/designs/{design_id}"
    headers = {"Content-Type": "application/json"}
    for raw in [b"not json", b"[]", b'{"project": 1, "extra": 2}', b'{"project": NaN}']:
        response = client.put(url, content=raw, headers=headers)
        assert response.status_code == 422
        assert response.json()["detail"] in {
            "The request was malformed.",
            "This isn't a VoiceCanvas design.",
        }


def test_oversized_body_is_refused_before_parsing(database_url: str) -> None:
    with signed_in(database_url, max_design_bytes=2_048) as client:
        design_id = new_id()
        body = project(design_id)
        body["document"]["objects"] = [{"pad": "x" * 3_000}]
        response = create(client, design_id, body)
        assert response.status_code == 413
        assert response.json()["detail"] == "This design is too large to save (limit 2 KB)."
        # Not JSON at all, and still refused as too large rather than malformed.
        raw = client.put(f"/api/designs/{design_id}", content=b"{" * 3_000)
        assert raw.status_code == 413
        assert create(client, design_id).status_code == 201


def test_envelope_module_directly() -> None:
    with pytest.raises(EnvelopeError):
        parse_save_body(b'{"project": {"a": Infinity}}')
    deep = b'{"project": ' + b"[" * 100_000 + b"]" * 100_000 + b"}"
    with pytest.raises(EnvelopeError):
        parse_save_body(deep)
    summary = check_project(project("a"), "a")
    assert (summary.name, summary.width, summary.updated_at) == (
        "Poster",
        1080.0,
        "2026-12-01T12:00:00.000Z",
    )
    with pytest.raises(EnvelopeError, match="can't be saved"):
        check_project(_with(project("a"), "\ud800", "document", "name"), "a")


# --- Thumbnails ----------------------------------------------------------------------


def test_thumbnail_round_trip_and_replace(client: TestClient) -> None:
    design_id = new_id()
    create(client, design_id)
    url = f"/api/designs/{design_id}/thumbnail"
    assert client.get(url).status_code == 404
    assert client.put(url, content=PNG, headers={"Content-Type": "image/png"}).status_code == 204
    got = client.get(url)
    assert got.status_code == 200
    assert got.content == PNG
    assert got.headers["content-type"] == "image/png"
    assert got.headers["cache-control"] == "private, no-cache"
    assert client.get("/api/designs").json()["designs"][0]["hasThumbnail"] is True
    assert client.get(f"/api/designs/{design_id}").json()["summary"]["hasThumbnail"] is True

    assert client.put(url, content=JPEG, headers={"Content-Type": "image/jpeg"}).status_code == 204
    assert client.get(url).content == JPEG
    assert update(client, design_id, 1).json()["summary"]["hasThumbnail"] is True


def test_thumbnail_refusals(database_url: str) -> None:
    with signed_in(database_url, max_thumbnail_bytes=64) as client:
        design_id = new_id()
        create(client, design_id)
        url = f"/api/designs/{design_id}/thumbnail"
        wrong_type = client.put(url, content=PNG, headers={"Content-Type": "image/gif"})
        assert wrong_type.status_code == 415
        fake = client.put(
            url, content=b"GIF89a" + b"\x00" * 10, headers={"Content-Type": "image/png"}
        )
        assert fake.status_code == 422
        assert fake.json()["detail"] == "The thumbnail must be a PNG or JPEG image."
        big = client.put(url, content=PNG + b"\x00" * 64, headers={"Content-Type": "image/png"})
        assert big.status_code == 413
        assert "too large" in big.json()["detail"]
        missing = client.put(
            f"/api/designs/{new_id()}/thumbnail", content=PNG, headers={"Content-Type": "image/png"}
        )
        assert missing.status_code == 404
        assert client.get(url).status_code == 404


def test_deleting_a_design_removes_its_thumbnail(client: TestClient) -> None:
    design_id = new_id()
    create(client, design_id)
    url = f"/api/designs/{design_id}/thumbnail"
    client.put(url, content=PNG, headers={"Content-Type": "image/png"})
    client.delete(f"/api/designs/{design_id}")
    create(client, design_id)
    assert client.get(url).status_code == 404


# --- Guards --------------------------------------------------------------------------


def test_signed_out_is_401(client: TestClient) -> None:
    use(client, None)
    design_id = new_id()
    assert client.get("/api/designs").status_code == 401
    assert client.get(f"/api/designs/{design_id}").status_code == 401
    assert create(client, design_id).status_code == 401
    assert client.delete(f"/api/designs/{design_id}").status_code == 401
    assert client.get(f"/api/designs/{design_id}/thumbnail").status_code == 401


def test_foreign_origin_is_403(client: TestClient) -> None:
    design_id = new_id()
    response = client.put(
        f"/api/designs/{design_id}",
        json={"project": project(design_id)},
        headers={"Origin": "https://evil.example"},
    )
    assert response.status_code == 403
    assert client.get("/api/designs").json() == {"designs": []}


def test_design_cap(database_url: str) -> None:
    with signed_in(database_url, max_designs=2) as client:
        first, second = new_id(), new_id()
        assert create(client, first).status_code == 201
        assert create(client, second).status_code == 201
        third = create(client, new_id())
        assert third.status_code == 403
        assert third.json()["detail"] == (
            "You've reached the limit of 2 designs. Delete some to save new ones."
        )
        assert update(client, first, 1).status_code == 200  # updates still work
        client.delete(f"/api/designs/{second}")
        assert create(client, new_id()).status_code == 201


def test_writes_are_rate_limited_per_account(database_url: str) -> None:
    with signed_in(database_url, design_writes_per_minute=3) as client:
        statuses = [create(client, new_id()).status_code for _ in range(4)]
        assert statuses == [201, 201, 201, 429]
        assert "Too many saves" in create(client, new_id()).json()["detail"]
        assert client.get("/api/designs").status_code == 200  # reads aren't limited
        sign_up(client)
        assert create(client, new_id()).status_code == 201  # per account


def test_database_down_is_a_calm_503() -> None:
    settings = Settings(_env_file=None, database_url="postgresql+asyncpg://x:y@127.0.0.1:1/none")
    with TestClient(create_app(settings), headers=OURS) as client:
        client.cookies.set(COOKIE_NAME, "some-token", path="/api")
        response = client.get("/api/designs")
        assert response.status_code == 503
        assert "unavailable right now" in response.json()["detail"]
        assert client.get("/api/health").json()["status"] == "ok"


def test_deleting_an_account_deletes_its_designs(database_url: str, client: TestClient) -> None:
    design_id = new_id()
    create(client, design_id)
    client.put(
        f"/api/designs/{design_id}/thumbnail", content=PNG, headers={"Content-Type": "image/png"}
    )
    account_id = client.get("/api/auth/me").json()["account"]["id"]

    async def counts() -> tuple[int, int]:
        connection = await asyncpg.connect(_asyncpg_dsn(database_url))
        try:
            await connection.execute("DELETE FROM users WHERE id = $1", uuid.UUID(account_id))
            designs = await connection.fetchval(
                "SELECT count(*) FROM designs WHERE owner_id = $1", uuid.UUID(account_id)
            )
            thumbnails = await connection.fetchval(
                "SELECT count(*) FROM design_thumbnails WHERE owner_id = $1",
                uuid.UUID(account_id),
            )
            return int(designs), int(thumbnails)
        finally:
            await connection.close()

    assert asyncio.run(counts()) == (0, 0)


def test_stored_project_is_the_sent_object(database_url: str, client: TestClient) -> None:
    design_id = new_id()
    body = project(design_id)
    body["document"]["objects"] = [{"text": "Hello — 世界 😀", "nested": {"k": [1, 2.5, None]}}]
    create(client, design_id, body)
    assert client.get(f"/api/designs/{design_id}").json()["project"] == json.loads(json.dumps(body))
