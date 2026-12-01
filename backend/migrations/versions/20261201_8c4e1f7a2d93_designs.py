"""designs

Revision ID: 8c4e1f7a2d93
Revises: 3b81b802662e
Create Date: 2026-12-01 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "8c4e1f7a2d93"
down_revision: str | Sequence[str] | None = "3b81b802662e"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "designs",
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("id", sa.String(length=200), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("width", sa.Double(), nullable=False),
        sa.Column("height", sa.Double(), nullable=False),
        sa.Column("project", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.String(length=100), nullable=False),
        sa.Column(
            "saved_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["users.id"], name=op.f("fk_designs_owner_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("owner_id", "id", name=op.f("pk_designs")),
    )
    op.create_index(
        "ix_designs_owner_id_updated_at",
        "designs",
        ["owner_id", sa.literal_column("updated_at DESC")],
        unique=False,
    )
    op.create_table(
        "design_thumbnails",
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("design_id", sa.String(length=200), nullable=False),
        sa.Column("content_type", sa.String(length=20), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["owner_id", "design_id"],
            ["designs.owner_id", "designs.id"],
            name=op.f("fk_design_thumbnails_owner_id_designs"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("owner_id", "design_id", name=op.f("pk_design_thumbnails")),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("design_thumbnails")
    op.drop_index("ix_designs_owner_id_updated_at", table_name="designs")
    op.drop_table("designs")
