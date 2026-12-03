from datetime import date, datetime, timezone

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from app.models import DailyLogModel, TaskModel
from app.schemas import (
    DailySummaryMetrics,
    GenerationSource,
    TaskCarryoverResponse,
    TaskCreate,
    TaskPriority,
    TaskStatus,
    TaskUpdate,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _to_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def create_task(db: Session, payload: TaskCreate) -> TaskModel:
    """Create and persist a new task record."""
    now = _utcnow()
    completed_at = now if payload.status == "done" else None
    task = TaskModel(
        title=payload.title,
        notes=payload.notes,
        status=payload.status,
        priority=payload.priority,
        tags=payload.tags,
        estimated_minutes=payload.estimated_minutes,
        due_at=_to_utc(payload.due_at),
        work_date=payload.work_date,
        completed_at=completed_at,
        created_at=now,
        updated_at=now,
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    return task


def list_tasks(
    db: Session,
    *,
    work_date: date | None = None,
    status: TaskStatus | None = None,
    priority: TaskPriority | None = None,
) -> list[TaskModel]:
    """List tasks filtered by optional criteria, sorted by priority and created_at DESC."""
    priority_rank = case(
        {"high": 0, "medium": 1, "low": 2},
        value=TaskModel.priority,
        else_=3,
    )
    stmt = select(TaskModel)
    if work_date is not None:
        stmt = stmt.where(TaskModel.work_date == work_date)
    if status is not None:
        stmt = stmt.where(TaskModel.status == status)
    if priority is not None:
        stmt = stmt.where(TaskModel.priority == priority)

    stmt = stmt.order_by(priority_rank.asc(), TaskModel.created_at.desc())
    return list(db.scalars(stmt).all())


def get_task(db: Session, task_id: str) -> TaskModel | None:
    """Fetch a single task by ID."""
    return db.get(TaskModel, task_id)


def update_task(db: Session, task: TaskModel, payload: TaskUpdate) -> TaskModel:
    """Apply partial updates and maintain completed_at transitions."""
    updates = payload.model_dump(exclude_unset=True)
    now = _utcnow()

    for field, value in updates.items():
        if field == "due_at":
            setattr(task, field, _to_utc(value))
        else:
            setattr(task, field, value)

    if "status" in updates:
        if updates["status"] == "done":
            if task.completed_at is None:
                task.completed_at = now
        else:
            task.completed_at = None

    task.updated_at = now
    db.add(task)
    db.commit()
    db.refresh(task)
    return task


def delete_task(db: Session, task: TaskModel) -> None:
    """Delete a task record."""
    db.delete(task)
    db.commit()


def carryover_tasks(db: Session, *, from_date: date, to_date: date) -> TaskCarryoverResponse:
    """Move all incomplete tasks from from_date to to_date."""
    if from_date == to_date:
        return TaskCarryoverResponse(moved_count=0, task_ids=[])

    stmt = select(TaskModel).where(
        TaskModel.work_date == from_date,
        TaskModel.status != "done",
    )
    tasks = list(db.scalars(stmt).all())
    now = _utcnow()
    moved_ids: list[str] = []
    for task in tasks:
        task.work_date = to_date
        task.updated_at = now
        moved_ids.append(task.id)

    if moved_ids:
        db.commit()

    return TaskCarryoverResponse(moved_count=len(moved_ids), task_ids=moved_ids)


def compute_daily_metrics(tasks: list[TaskModel]) -> DailySummaryMetrics:
    """Compute completion metrics for a set of tasks on a single work_date."""
    total = len(tasks)
    completed = [task for task in tasks if task.status == "done"]
    completed_count = len(completed)
    completion_rate = round(completed_count / total, 4) if total > 0 else 0.0
    total_minutes_done = sum(task.estimated_minutes or 0 for task in completed)
    return DailySummaryMetrics(
        total_tasks=total,
        completed_tasks=completed_count,
        completion_rate=completion_rate,
        total_estimated_minutes_done=total_minutes_done,
    )


def upsert_daily_log(
    db: Session,
    *,
    work_date: date,
    summary_markdown: str,
    highlights: list[str],
    blockers_or_carryover: list[str],
    tomorrow_priorities: list[str],
    generation_source: GenerationSource,
) -> DailyLogModel:
    """Insert or update the daily_logs row for a work_date."""
    now = _utcnow()
    existing = db.scalar(select(DailyLogModel).where(DailyLogModel.work_date == work_date))
    if existing is None:
        record = DailyLogModel(
            work_date=work_date,
            summary_markdown=summary_markdown,
            highlights=highlights,
            blockers_or_carryover=blockers_or_carryover,
            tomorrow_priorities=tomorrow_priorities,
            generation_source=generation_source,
            updated_at=now,
        )
        db.add(record)
    else:
        record = existing
        record.summary_markdown = summary_markdown
        record.highlights = highlights
        record.blockers_or_carryover = blockers_or_carryover
        record.tomorrow_priorities = tomorrow_priorities
        record.generation_source = generation_source
        record.updated_at = now
        db.add(record)

    db.commit()
    db.refresh(record)
    return record


def get_daily_log(db: Session, work_date: date) -> DailyLogModel | None:
    """Fetch persisted daily log for a work_date."""
    return db.scalar(select(DailyLogModel).where(DailyLogModel.work_date == work_date))
