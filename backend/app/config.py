"""Service settings, read from the environment (prefix ``VOICECANVAS_``) and ``.env``."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="VOICECANVAS_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    # Origins allowed to call the API from a browser. In dev the Vite server proxies
    # /api, so this only matters when the frontend calls the backend directly.
    cors_origins: list[str] = ["http://localhost:5173"]
    # Upper bound for a request body; enforced by the agent endpoint (V-3).
    max_request_bytes: int = 64_000


@lru_cache
def get_settings() -> Settings:
    return Settings()
