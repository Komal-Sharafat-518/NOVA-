from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from datetime import datetime

from database import get_db
from models import Task
from schemas import TaskCreate

router = APIRouter(prefix="/tasks", tags=["Tasks"])

# =========================
# CREATE TASK
# ========================
@router.post("")
def create_task(task: TaskCreate, db: Session = Depends(get_db)):

    # -------------------------
    # VALIDATION
    # -------------------------
    if not task.title or task.title.strip() == "":
        raise HTTPException(status_code=400, detail="Title cannot be empty")

    # -------------------------
    # DEFAULTS
    # -------------------------
    priority = task.priority or "medium"
    status = task.status or "pending"

    # -------------------------
    # DEADLINE HANDLING
    # -------------------------
    deadline_dt = None

    if task.deadline:
        try:
            deadline_dt = datetime.fromisoformat(task.deadline)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail="Invalid deadline format"
            )

        if deadline_dt < datetime.now():
            raise HTTPException(
                status_code=400,
                detail="Deadline cannot be in the past"
            )

    # -------------------------
    # CREATE TASK OBJECT
    # -------------------------
    new_task = Task(
        title=task.title.strip(),
        description=task.description or "",
        deadline=deadline_dt,          # ✅ MUST be datetime object
        priority=priority,
        status=status,
        created_at=datetime.now()      # ✅ MUST be datetime object
    )

    # -------------------------
    # SAVE
    # -------------------------
    db.add(new_task)
    db.commit()
    db.refresh(new_task)

    return new_task

# =========================
# GET ALL TASKS
# =========================
@router.get("")
def get_tasks(db: Session = Depends(get_db)):
    tasks = db.query(Task).all()
    return tasks


# =========================
# COMPLETE TASK (SAFE VERSION)
# =========================
@router.patch("/{task_id}/complete")
def complete_task(task_id: int, db: Session = Depends(get_db)):

    task = db.query(Task).filter(Task.id == task_id).first()

    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    if task.status == "completed":
        return {
            "message": "Task already completed",
            "task_id": task_id,
            "status": task.status
        }

    task.status = "completed"
    task.updated_at = datetime.now().isoformat()  # safe if column exists

    db.commit()
    db.refresh(task)

    return {
        "message": "Task marked as completed",
        "task_id": task_id,
        "status": task.status
    }