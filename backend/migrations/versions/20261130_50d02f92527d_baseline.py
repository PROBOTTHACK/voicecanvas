"""baseline: the starting point of the schema (no tables yet).

Users and sessions arrive in P-2, designs in P-3 (docs/PERSISTENCE_PLAN.md).

Revision ID: 50d02f92527d
Revises:
Create Date: 2026-11-30 21:58:04.779080

"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "50d02f92527d"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
