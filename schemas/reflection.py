from pydantic import BaseModel
from typing import Optional

class ReflectionCreate(BaseModel):
    mood: Optional[str]
    what_happened: str
    accomplishments: str
    struggles: str
    feelings: str
    gratitude: str
    tomorrow_intent: str
    reflection_day: str