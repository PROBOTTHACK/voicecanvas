"""Shared error handling for routes that use the database."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import HTTPException
from sqlalchemy.exc import SQLAlchemyError


@asynccontextmanager
async def database_errors(message: str) -> AsyncIterator[None]:
    """Any database failure (down, timeout) becomes a calm 503 with `message`."""
    try:
        yield
    except HTTPException:
        raise
    except (SQLAlchemyError, OSError, TimeoutError) as error:
        raise HTTPException(status_code=503, detail=message) from error
