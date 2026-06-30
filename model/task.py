from pydantic import BaseModel

class Task(BaseModel):
    title: str
    description: str
    deadline: str
    priority: str = "medium"
    status: str = "pending"