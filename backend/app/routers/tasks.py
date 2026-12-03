from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app import crud
from app.database import get_db
from app.schemas import (
    TaskCarryoverRequest,
    TaskCarryoverResponse,
    TaskCreate,
    TaskPriority,
    TaskRead,
    TaskStatus,
    TaskUpdate,
)

router = APIRouter(prefix="/tasks", tags=["tasks"])


@router.post("", response_model=TaskRead, status_code=status.HTTP_201_CREATED)
def create_task_endpoint(payload: TaskCreate, db: Session = Depends(get_db)) -> TaskRead:
    task = crud.create_task(db, payload)
    return TaskRead.model_validate(task)


@router.get("", response_model=list[TaskRead])
def list_tasks_endpoint(
    work_date: date | None = Query(default=None),
    task_status: TaskStatus | None = Query(default=None, alias="status"),
    priority: TaskPriority | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[TaskRead]:
    tasks = crud.list_tasks(
        db,
        work_date=work_date,
        status=task_status,
        priority=priority,
    )
    return [TaskRead.model_validate(task) for task in tasks]


@router.post("/carryover", response_model=TaskCarryoverResponse)
def carryover_tasks_endpoint(
    payload: TaskCarryoverRequest,
    db: Session = Depends(get_db),
) -> TaskCarryoverResponse:
    return crud.carryover_tasks(db, from_date=payload.from_date, to_date=payload.to_date)


@router.patch("/{task_id}", response_model=TaskRead)
def update_task_endpoint(
    task_id: str,
    payload: TaskUpdate,
    db: Session = Depends(get_db),
) -> TaskRead:
    task = crud.get_task(db, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    updated = crud.update_task(db, task, payload)
    return TaskRead.model_validate(updated)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task_endpoint(task_id: str, db: Session = Depends(get_db)) -> Response:
    task = crud.get_task(db, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    crud.delete_task(db, task)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
