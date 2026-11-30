"""Every table, imported by Alembic's env so autogenerate sees them. Empty until P-2 (users,
sessions) and P-3 (designs) add their models here."""

from app.db.base import Base

__all__ = ["Base"]
