"""Service settings, read from the environment (prefix ``VOICECANVAS_``) and ``.env``."""

from functools import lru_cache
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b"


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
    # Upper bound for a request body (bytes).
    max_request_bytes: int = 64_000

    # PostgreSQL (docker compose up -d db; port 5433 so it never clashes with a local 5432).
    database_url: str = "postgresql+asyncpg://voicecanvas:voicecanvas@localhost:5433/voicecanvas"

    # Accounts: sessions last this many days, extended while in use. Cookies are `Secure`
    # in production unless set explicitly (local http development needs them plain).
    session_days: int = 30
    cookie_secure: bool | None = None

    # Sign in with Google (optional): an OAuth client of type "Web application" in Google
    # Cloud Console, with `<public_url>/api/auth/google/callback` as an authorized redirect
    # URI. `public_url` is the address people open the app at (the Vite server in
    # development), so the callback sets the session cookie on the app's own origin.
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    public_url: str = "http://localhost:5173"

    @property
    def google_enabled(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    # Designs kept in an account (P-3): how many per account, the largest save request
    # (the browser's MAX_PROJECT_FILE_SIZE), the largest thumbnail, and saves/deletes per
    # account per minute.
    max_designs: int = 200
    max_design_bytes: int = 50 * 1024 * 1024
    max_thumbnail_bytes: int = 512 * 1024
    design_writes_per_minute: int = 120

    # Uploaded images (P-5), kept once per account by SHA-256 in S3-compatible storage:
    # `docker compose up -d storage` in development, Cloudflare R2 in production (region
    # "auto"). `storage_public_url` is the address browsers use for presigned URLs, when it
    # differs from the one the server uses. The largest image matches the editor's
    # MAX_IMAGE_FILE_SIZE.
    storage_endpoint_url: str = "http://localhost:9000"
    storage_public_url: str | None = None
    storage_bucket: str = "voicecanvas"
    storage_access_key: str = "voicecanvas"
    storage_secret_key: SecretStr = SecretStr("voicecanvas-dev-secret")
    storage_region: str = "us-east-1"
    storage_timeout_seconds: float = 10.0
    max_image_bytes: int = 10 * 1024 * 1024
    # All of one account's images together (P-6); unused ones are cleaned up daily.
    max_account_image_bytes: int = 500 * 1024 * 1024
    image_url_seconds: int = 300

    @property
    def secure_cookies(self) -> bool:
        if self.cookie_secure is not None:
            return self.cookie_secure
        return self.app_env == "production"

    # The LLM: any OpenAI-compatible chat-completions API (Groq by default; Gemini and
    # OpenRouter work by changing the base URL and model). "fake" answers without a key.
    llm_provider: Literal["openai_compatible", "fake"] = "openai_compatible"
    llm_base_url: str = GROQ_BASE_URL
    llm_model: str = GROQ_DEFAULT_MODEL
    llm_api_key: SecretStr | None = None
    # Ask the provider for a JSON object (`response_format: json_object`). Turn off only
    # for a provider that rejects the field; the reply is validated either way.
    llm_json_mode: bool = True
    llm_timeout_seconds: float = 15.0

    # Agent requests per client IP per minute, and for everyone per UTC day (protects the
    # free-tier quota).
    rate_limit_per_minute: int = 20
    daily_request_budget: int = 1000

    # Production: the built frontend (`npm run build` -> frontend/dist), served by this app
    # so the app and /api share one origin. Unset in development (Vite serves it).
    frontend_dist: str | None = None

    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    # Local debugging only: also log what was said. Never on in shared environments.
    log_transcripts: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
