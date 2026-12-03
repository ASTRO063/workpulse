from datetime import date, datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

TaskStatus = Literal["todo", "in_progress", "done"]
TaskPriority = Literal["low", "medium", "high"]
GenerationSource = Literal["slm", "fallback"]


def _normalize_tags(tags: list[str] | None) -> list[str]:
    if not tags:
        return []
    seen: set[str] = set()
    normalized: list[str] = []
    for raw in tags:
        cleaned = raw.strip().lower()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            normalized.append(cleaned)
    return normalized


def _ensure_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class TaskBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=240)
    notes: str | None = None
    priority: TaskPriority = "medium"
    tags: list[str] = Field(default_factory=list)
    estimated_minutes: int | None = Field(default=None, ge=5, le=480)
    due_at: datetime | None = None
    work_date: date

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("title must not be blank")
        return cleaned

    @field_validator("tags")
    @classmethod
    def validate_tags(cls, value: list[str]) -> list[str]:
        return _normalize_tags(value)


class TaskCreate(TaskBase):
    status: TaskStatus = "todo"


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    notes: str | None = None
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    tags: list[str] | None = None
    estimated_minutes: int | None = Field(default=None, ge=5, le=480)
    due_at: datetime | None = None
    work_date: date | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("title must not be blank")
        return cleaned

    @field_validator("tags")
    @classmethod
    def validate_tags(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _normalize_tags(value)


class TaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    notes: str | None
    status: TaskStatus
    priority: TaskPriority
    tags: list[str]
    estimated_minutes: int | None
    due_at: datetime | None
    work_date: date
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @field_validator("due_at", "completed_at", "created_at", "updated_at", mode="after")
    @classmethod
    def normalize_utc(cls, value: datetime | None) -> datetime | None:
        return _ensure_utc(value)


class TaskCarryoverRequest(BaseModel):
    from_date: date
    to_date: date


class TaskCarryoverResponse(BaseModel):
    moved_count: int
    task_ids: list[str]


class ParseTaskRequest(BaseModel):
    raw_text: str = Field(..., min_length=1)
    reference_date: date
    timezone: str = "UTC"
    auto_save: bool = False

    @field_validator("raw_text")
    @classmethod
    def validate_raw_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("raw_text must not be blank")
        return cleaned


class ParsedTaskDraft(TaskBase):
    pass


class SLMParseTasksPayload(BaseModel):
    tasks: list[ParsedTaskDraft] = Field(..., min_length=1)


class ParseTaskResponse(BaseModel):
    source: GenerationSource
    tasks: list[ParsedTaskDraft]
    saved_tasks: list[TaskRead] = Field(default_factory=list)


class DailySummaryRequest(BaseModel):
    work_date: date


class DailySummaryMetrics(BaseModel):
    total_tasks: int
    completed_tasks: int
    completion_rate: float
    total_estimated_minutes_done: int


class SLMDailySummaryPayload(BaseModel):
    summary_markdown: str = Field(..., min_length=1)
    highlights: list[str] = Field(default_factory=list)
    blockers_or_carryover: list[str] = Field(default_factory=list)
    tomorrow_priorities: list[str] = Field(default_factory=list)


class DailySummaryResponse(BaseModel):
    id: str | None = None
    work_date: date
    metrics: DailySummaryMetrics
    summary_markdown: str
    highlights: list[str]
    blockers_or_carryover: list[str]
    tomorrow_priorities: list[str]
    generation_source: GenerationSource
    updated_at: datetime | None = None

    @field_validator("updated_at", mode="after")
    @classmethod
    def normalize_updated_at(cls, value: datetime | None) -> datetime | None:
        return _ensure_utc(value)
