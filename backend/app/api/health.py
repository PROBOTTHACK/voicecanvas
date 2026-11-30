from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel

from app.db.engine import database_ok

SERVICE_NAME = "voicecanvas-backend"
SERVICE_VERSION = "0.1.0"

router = APIRouter()


class HealthResponse(BaseModel):
    # The service itself is up; the database is reported separately (voice works without it).
    status: Literal["ok"]
    service: str
    version: str
    database: Literal["ok", "unavailable"]


@router.get("/health")
async def health(request: Request) -> HealthResponse:
    database = "ok" if await database_ok(request.app.state.engine) else "unavailable"
    return HealthResponse(
        status="ok", service=SERVICE_NAME, version=SERVICE_VERSION, database=database
    )
