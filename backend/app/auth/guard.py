"""Cross-site request protection for cookie-authenticated routes.

A state-changing request must come from one of our origins: its `Origin` header is in
`cors_origins` or is the server's own origin. A request without `Origin` (not a browser
form or fetch from another site) must carry `X-VoiceCanvas: 1`, which a cross-site form
can't add. `SameSite=Lax` cookies are the second layer.
"""

from fastapi import HTTPException, Request

from app.config import Settings

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
FOREIGN_MESSAGE = "This request didn't come from VoiceCanvas."


def require_same_origin(request: Request) -> None:
    if request.method not in UNSAFE_METHODS:
        return
    settings: Settings = request.app.state.settings
    origin = request.headers.get("origin")
    if origin is not None:
        own = f"{request.url.scheme}://{request.headers.get('host', '')}"
        if origin != own and origin not in settings.cors_origins:
            raise HTTPException(status_code=403, detail=FOREIGN_MESSAGE)
        return
    if request.headers.get("x-voicecanvas") != "1":
        raise HTTPException(status_code=403, detail=FOREIGN_MESSAGE)
