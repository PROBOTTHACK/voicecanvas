"""Sign in with Google: OpenID Connect, Authorization Code flow with PKCE.

The browser only ever sees our own session cookie. This module builds Google's consent
URL, exchanges the code for tokens (server to server), and verifies the ID token:
signature against Google's published keys, audience (our client id), issuer, expiry and
the nonce we sent. It returns who signed in, or raises GoogleSignInError.

The HTTP transport is injectable, so tests run against a fake Google.
"""

import base64
import hashlib
import secrets
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
KEYS_SECONDS = 3600


class GoogleSignInError(Exception):
    """Sign-in with Google failed; `reason` is for logs, never shown to people."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class GoogleUser:
    subject: str
    email: str


@dataclass(frozen=True)
class PendingSignIn:
    """What the start step remembers (in a short-lived cookie) for the callback."""

    state: str
    nonce: str
    verifier: str

    @staticmethod
    def new() -> "PendingSignIn":
        return PendingSignIn(
            state=secrets.token_urlsafe(32),
            nonce=secrets.token_urlsafe(32),
            verifier=secrets.token_urlsafe(64),
        )

    @property
    def challenge(self) -> str:
        digest = hashlib.sha256(self.verifier.encode("ascii")).digest()
        return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


class GoogleOAuth:
    def __init__(
        self,
        client_id: str,
        client_secret: str,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout_seconds: float = 10.0,
    ) -> None:
        self.client_id = client_id
        self._secret = client_secret
        self._transport = transport
        self._timeout = timeout_seconds
        self._keys: dict[str, Any] = {}
        self._keys_at = 0.0

    def authorize_url(self, pending: PendingSignIn, redirect_uri: str) -> str:
        query = {
            "client_id": self.client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email",
            "state": pending.state,
            "nonce": pending.nonce,
            "code_challenge": pending.challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
        return f"{AUTHORIZE_URL}?{urlencode(query)}"

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=self._transport, timeout=self._timeout)

    async def _signing_keys(self, refresh: bool = False) -> dict[str, Any]:
        if refresh or not self._keys or time.monotonic() - self._keys_at > KEYS_SECONDS:
            async with self._client() as client:
                reply = await client.get(JWKS_URL)
            if reply.status_code != 200:
                raise GoogleSignInError(f"keys: HTTP {reply.status_code}")
            self._keys = {key["kid"]: key for key in reply.json().get("keys", []) if "kid" in key}
            self._keys_at = time.monotonic()
        return self._keys

    async def sign_in(self, code: str, pending: PendingSignIn, redirect_uri: str) -> GoogleUser:
        """Exchanges the code and verifies the ID token."""
        try:
            async with self._client() as client:
                reply = await client.post(
                    TOKEN_URL,
                    data={
                        "code": code,
                        "client_id": self.client_id,
                        "client_secret": self._secret,
                        "redirect_uri": redirect_uri,
                        "grant_type": "authorization_code",
                        "code_verifier": pending.verifier,
                    },
                )
        except httpx.HTTPError as error:
            raise GoogleSignInError(f"token exchange: {type(error).__name__}") from error
        if reply.status_code != 200:
            raise GoogleSignInError(f"token exchange: HTTP {reply.status_code}")
        id_token = reply.json().get("id_token")
        if not isinstance(id_token, str):
            raise GoogleSignInError("no id_token")
        claims = await self._verify(id_token)
        if claims.get("nonce") != pending.nonce:
            raise GoogleSignInError("nonce mismatch")
        if claims.get("email_verified") is not True:
            raise GoogleSignInError("email not verified")
        email = claims.get("email")
        subject = claims.get("sub")
        if not isinstance(email, str) or not isinstance(subject, str) or not subject:
            raise GoogleSignInError("missing email or subject")
        return GoogleUser(subject=subject, email=email.strip().lower())

    async def _verify(self, id_token: str) -> dict[str, Any]:
        try:
            kid = jwt.get_unverified_header(id_token).get("kid")
        except jwt.PyJWTError as error:
            raise GoogleSignInError("unreadable id_token") from error
        try:
            keys = await self._signing_keys()
            if kid not in keys:
                keys = await self._signing_keys(refresh=True)
        except httpx.HTTPError as error:
            raise GoogleSignInError(f"keys: {type(error).__name__}") from error
        if kid not in keys:
            raise GoogleSignInError("unknown signing key")
        try:
            claims: dict[str, Any] = jwt.decode(
                id_token,
                key=jwt.PyJWK(keys[kid]).key,
                algorithms=["RS256"],
                audience=self.client_id,
                issuer=ISSUERS,
                options={"require": ["exp", "iat", "iss", "aud", "sub"]},
                leeway=30,
            )
        except jwt.PyJWTError as error:
            raise GoogleSignInError(f"invalid id_token: {type(error).__name__}") from error
        return claims
