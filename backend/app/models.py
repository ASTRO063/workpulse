from datetime import date, datetime, timezone
import uuid

from sqlalchemy import Date, DateTime, Integer, JSON, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

JSONB_VARIANT = JSONB().with_variant(JSON(), "sqlite")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TaskModel(Base):
    """PostgreSQL tasks table."""

    __tablename__ = "tasks"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="todo", server_default="todo")
    priority: Mapped[str] = mapped_column(String(20), nullable=False, default="medium", server_default="medium")
    tags: Mapped[list[str]] = mapped_column(JSONB_VARIANT, nullable=False, default=list, server_default="[]")
    estimated_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    work_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        onupdate=_utcnow,
        server_default=func.now(),
    )


class DailyLogModel(Base):
    """PostgreSQL daily_logs table."""

    __tablename__ = "daily_logs"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )
    work_date: Mapped[date] = mapped_column(Date, nullable=False, unique=True)
    summary_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    highlights: Mapped[list[str]] = mapped_column(JSONB_VARIANT, nullable=False, default=list, server_default="[]")
    blockers_or_carryover: Mapped[list[str]] = mapped_column(
        JSONB_VARIANT, nullable=False, default=list, server_default="[]"
    )
    tomorrow_priorities: Mapped[list[str]] = mapped_column(
        JSONB_VARIANT, nullable=False, default=list, server_default="[]"
    )
    generation_source: Mapped[str] = mapped_column(String(20), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        onupdate=_utcnow,
        server_default=func.now(),
    )
