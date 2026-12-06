# VoiceCanvas: one image with the built frontend and the backend that serves it.
# Builds natively on arm64 (Oracle Ampere) and amd64.
#   Render: render.yaml (docs/DEPLOY_RENDER.md)
#   A server: docker compose -f docker-compose.prod.yml up -d --build (docs/DEPLOY_ORACLE.md)

# --- 1. The frontend (Vite build) --------------------------------------------------------
FROM node:24-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Type-checking and tests run before release (npm run build, npm test); the image only bundles.
RUN npx vite build

# --- 2. The backend --------------------------------------------------------------------------
FROM python:3.13-slim AS app
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONUNBUFFERED=1 \
    VOICECANVAS_FRONTEND_DIST=/app/frontend-dist
RUN useradd --system --uid 10001 voicecanvas
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
COPY --from=frontend /build/frontend/dist /app/frontend-dist
# The app only reads its files: they stay owned by root, and it runs as an unprivileged user.
USER voicecanvas
ENV PATH="/app/backend/.venv/bin:$PATH"
EXPOSE 8000
# Migrations first (Render's free plan has no separate step; with Compose, `migrate` has
# already run them and this is a no-op), then the app on $PORT (Render sets it; 8000
# otherwise). A proxy in front (Caddy, Render) terminates HTTPS and forwards the client's
# address.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips '*'"]
