# =========================
# DAILY BRIEF — 
# =========================
from datetime import datetime
from sqlalchemy.orm import Session


def get_daily_brief_data(db: Session, TaskModel) -> dict:
    """Pull today's relevant task data from SQLite."""
    now = datetime.now()
    today_str = now.date().isoformat()

    all_tasks = db.query(TaskModel).all()

    pending = [t for t in all_tasks if t.status != "completed"]
    completed_today = [
        t for t in all_tasks
        if t.status == "completed" and t.created_at and t.created_at[:10] == today_str
    ]
    overdue = [
        t for t in pending
        if t.deadline and t.deadline[:10] < today_str
    ]
    due_today = [
        t for t in pending
        if t.deadline and t.deadline[:10] == today_str
    ]

    # Top 3 by priority then deadline
    priority_order = {"high": 0, "medium": 1, "low": 2}
    top_tasks = sorted(
        pending,
        key=lambda t: (
            priority_order.get(t.priority, 1),
            t.deadline or "9999"
        )
    )[:3]

    return {
        "date": now.strftime("%A, %B %d"),
        "time": now.strftime("%H:%M"),
        "top_tasks": [
            {
                "title": t.title,
                "priority": t.priority,
                "deadline": t.deadline,
            }
            for t in top_tasks
        ],
        "stats": {
            "total_pending": len(pending),
            "overdue": len(overdue),
            "due_today": len(due_today),
            "completed_today": len(completed_today),
        },
    }


def build_brief_prompt(data: dict) -> str:

    tasks_text = "\n".join(
        f"- {t['title']} [{t['priority']} priority]"
        for t in data["top_tasks"]
    ) or "No pending tasks."

    stats = data["stats"]

    return f"""
You are Nova, an elegant AI productivity assistant.

Generate a JSON response only.

The tone should feel:
- modern
- calm
- premium
- motivating
- concise

User data:

Date: {data["date"]}
Time: {data["time"]}

Top Tasks:
{tasks_text}

Stats:
- Pending: {stats["total_pending"]}
- Due Today: {stats["due_today"]}
- Overdue: {stats["overdue"]}
- Completed Today: {stats["completed_today"]}

Return ONLY valid JSON in this exact structure:

{{
  "greeting": "Good morning, Komal ✦",
  "subtext": "Here's your personalized plan for today",
  "insight": "You have 2 important tasks today...",
  "quote": "Small progress is still progress.",
  "focus_message": "Start with the highest impact task while your focus is strongest.",
  "weather": {{
      "temp": "32°",
      "city": "Lahore",
      "icon": "☀️"
  }}
}}

Rules:
- insight should be 2-3 sentences max
- quote should be short and inspiring
- focus_message should be one concise productivity suggestion
- no markdown
- no explanation
- output raw JSON only
"""