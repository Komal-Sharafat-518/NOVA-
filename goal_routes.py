from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from datetime import datetime, date

from database import get_db
from goal import Goal

router = APIRouter(prefix="/goals")


# =========================
# CREATE GOAL
# =========================
@router.post("")
def create_goal(goal: Goal, db: Session = Depends(get_db)):
    now = datetime.now().isoformat()

    goal.created_at = now
    goal.last_updated = now

    db.add(goal)
    db.commit()
    db.refresh(goal)

    return {"message": "Goal created", "id": goal.id}


# =========================
# GET ALL GOALS
# =========================
@router.get("")
def get_goals(db: Session = Depends(get_db)):
    goals = db.query(Goal).all()

    result = []

    for g in goals:
        progress = (
            round((g.current_value / g.target_value) * 100, 1)
            if g.target_value and g.target_value > 0
            else 0
        )

        progress = min(progress, 100.0)

        nudge = None

        if g.status == "active":
            if g.last_updated:
                days_since = (date.today() - date.fromisoformat(g.last_updated[:10])).days
                if days_since >= 3:
                    nudge = f"You haven't updated this goal in {days_since} days. Time to make progress!"

            if progress == 0:
                nudge = "You haven't started this goal yet. Take the first step today."
            elif progress >= 100:
                nudge = "Goal completed! Consider setting a new challenge."

        result.append({
            "id": g.id,
            "title": g.title,
            "description": g.description,
            "category": g.category,
            "goal_type": g.goal_type,
            "target_value": g.target_value,
            "current_value": g.current_value,
            "unit": g.unit,
            "progress": progress,
            "deadline": g.deadline,
            "status": g.status,
            "created_at": g.created_at,
            "last_updated": g.last_updated,
            "nudge": nudge
        })

    return result


# =========================
# UPDATE PROGRESS
# =========================
@router.patch("/{goal_id}/progress")
def update_progress(goal_id: int, current_value: float, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id).first()

    if not goal:
        return {"error": "Goal not found"}

    goal.current_value = current_value
    goal.last_updated = datetime.now().isoformat()

    if goal.current_value >= goal.target_value:
        goal.status = "completed"

    db.commit()

    return {"message": "Progress updated"}


# =========================
# UPDATE STATUS
# =========================
@router.patch("/{goal_id}/status")
def update_goal_status(goal_id: int, status: str, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id).first()

    if not goal:
        return {"error": "Goal not found"}

    goal.status = status
    db.commit()

    return {"message": "Status updated"}


# =========================
# DELETE GOAL
# =========================
@router.delete("/{goal_id}")
def delete_goal(goal_id: int, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id).first()

    if not goal:
        return {"error": "Goal not found"}

    db.delete(goal)
    db.commit()

    return {"message": "Goal deleted"}