"""Serves the built frontend (frontend/dist) in production, so the app and its API share
one origin: cookies, the same-origin guard and Google's redirect need nothing else.

- `/assets/*` are content-hashed by Vite: cached for a year.
- Other files at the top of dist (favicon) are served as they are.
- Anything else that isn't the API gets `index.html` (the app routes with the address's
  hash, so every page is the same document); it is never cached, so a new release shows up
  on the next load.
- `/api/...` that no router matched stays a plain JSON 404.
"""

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, Response

YEAR = "public, max-age=31536000, immutable"


def serve_frontend(app: FastAPI, dist: Path) -> None:
    root = dist.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"No built frontend at {root} (run `npm run build` in frontend/).")

    @app.get("/{path:path}", include_in_schema=False)
    async def frontend(path: str) -> Response:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        if path:
            candidate = (root / path).resolve()
            if candidate.is_file() and root in candidate.parents:
                cache = YEAR if candidate.parent == root / "assets" else "public, max-age=3600"
                return FileResponse(candidate, headers={"Cache-Control": cache})
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
