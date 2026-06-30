from datetime import datetime

def analyze_task(task):
    deadline = datetime.fromisoformat(task[3])
    now = datetime.now()

    diff = (deadline - now).total_seconds()

    if task[5] == "completed":
        return "completed"

    if diff < 0:
        return "overdue"
    elif diff < 3600:
        return "urgent"       # less than 1 hour
    elif diff < 86400:
        return "high"         # less than 24 hours
    else:
        return "normal"