from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

SERVICE_NAME = "voicecanvas-backend"
SERVICE_VERSION = "0.1.0"

router = APIRouter()


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    version: str


@router.get("/health")
def health() -> HealthResponse:
    return HealthResponse(status="ok", service=SERVICE_NAME, version=SERVICE_VERSION)
