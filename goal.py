from pydantic import BaseModel

class Goal(BaseModel):
    title: str
    description: str = ""
    category: str = "personal"
    goal_type: str = "long_term"
    target_value: float = 100.0
    current_value: float = 0.0
    unit: str = "%"
    deadline: str = ""
    status: str = "active"