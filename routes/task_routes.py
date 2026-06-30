from fastapi import APIRouter
from database import cursor, conn
from datetime import datetime
from task import Task
from task_intelligence import analyze_task

router = APIRouter()


# CREATE TASK
@router.post("/tasks")
def create_task(task: Task):
    cursor.execute("""
        INSERT INTO tasks (title, description, deadline, priority, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (
        task.title,
        task.description,
        task.deadline,
        task.priority,
        task.status,
        datetime.now().isoformat()
    ))
    conn.commit()
    return {"message": "Task created"}


# GET ALL TASKS — with urgency analysis
@router.get("/tasks")
def get_tasks():
    cursor.execute("SELECT * FROM tasks")
    rows = cursor.fetchall()

    result = []
    for task in rows:
        urgency = analyze_task(task)
        result.append({
            "id": task[0],
            "title": task[1],
            "description": task[2],
            "deadline": task[3],
            "priority": task[4],
            "status": task[5],
            "created_at": task[6],
            "urgency": urgency
        })

    return result


# UPDATE TASK STATUS
@router.patch("/tasks/{task_id}/status")
def update_status(task_id: int, status: str):
    cursor.execute(
        "UPDATE tasks SET status = ? WHERE id = ?",
        (status, task_id)
    )
    conn.commit()
    return {"message": "Status updated"}


# DELETE TASK
@router.delete("/tasks/{task_id}")
def delete_task(task_id: int):
    cursor.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    conn.commit()
    return {"message": "Task deleted"}