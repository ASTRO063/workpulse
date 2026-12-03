from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app import crud
from app.database import get_db
from app.schemas import (
    DailySummaryRequest,
    DailySummaryResponse,
    GenerationSource,
    ParseTaskRequest,
    ParseTaskResponse,
    TaskCreate,
    TaskRead,
)
from app.slm_service import SLMClient, get_slm_client

router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/parse-task", response_model=ParseTaskResponse)
async def parse_task_endpoint(
    payload: ParseTaskRequest,
    db: Session = Depends(get_db),
    slm_client: SLMClient = Depends(get_slm_client),
) -> ParseTaskResponse:
    drafts, source = await slm_client.parse_tasks(
        raw_text=payload.raw_text,
        reference_date=payload.reference_date,
        timezone_name=payload.timezone,
    )

    saved_tasks: list[TaskRead] = []
    if payload.auto_save:
        for draft in drafts:
            created = crud.create_task(
                db,
                TaskCreate(
                    title=draft.title,
                    notes=draft.notes,
                    priority=draft.priority,
                    tags=draft.tags,
                    estimated_minutes=draft.estimated_minutes,
                    due_at=draft.due_at,
                    work_date=draft.work_date,
                ),
            )
            saved_tasks.append(TaskRead.model_validate(created))

    return ParseTaskResponse(
        source=source,
        tasks=drafts,
        saved_tasks=saved_tasks,
    )


@router.post("/daily-summary", response_model=DailySummaryResponse)
async def daily_summary_endpoint(
    payload: DailySummaryRequest,
    db: Session = Depends(get_db),
    slm_client: SLMClient = Depends(get_slm_client),
) -> DailySummaryResponse:
    tasks = crud.list_tasks(db, work_date=payload.work_date)
    metrics = crud.compute_daily_metrics(tasks)

    summary_payload, source = await slm_client.generate_daily_summary(
        work_date=payload.work_date,
        tasks=tasks,
        metrics=metrics,
    )

    record = crud.upsert_daily_log(
        db,
        work_date=payload.work_date,
        summary_markdown=summary_payload.summary_markdown,
        highlights=summary_payload.highlights,
        blockers_or_carryover=summary_payload.blockers_or_carryover,
        tomorrow_priorities=summary_payload.tomorrow_priorities,
        generation_source=source,
    )

    source_typed: GenerationSource = "slm" if record.generation_source == "slm" else "fallback"
    return DailySummaryResponse(
        id=record.id,
        work_date=record.work_date,
        metrics=metrics,
        summary_markdown=record.summary_markdown,
        highlights=record.highlights,
        blockers_or_carryover=record.blockers_or_carryover,
        tomorrow_priorities=record.tomorrow_priorities,
        generation_source=source_typed,
        updated_at=record.updated_at,
    )


@router.get("/daily-summary/{work_date}", response_model=DailySummaryResponse)
def get_daily_summary_endpoint(
    work_date: date,
    db: Session = Depends(get_db),
) -> DailySummaryResponse:
    record = crud.get_daily_log(db, work_date)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Daily summary not found")

    tasks = crud.list_tasks(db, work_date=work_date)
    metrics = crud.compute_daily_metrics(tasks)
    source_typed: GenerationSource = "slm" if record.generation_source == "slm" else "fallback"
    return DailySummaryResponse(
        id=record.id,
        work_date=record.work_date,
        metrics=metrics,
        summary_markdown=record.summary_markdown,
        highlights=record.highlights,
        blockers_or_carryover=record.blockers_or_carryover,
        tomorrow_priorities=record.tomorrow_priorities,
        generation_source=source_typed,
        updated_at=record.updated_at,
    )
