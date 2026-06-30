from sqlalchemy import Column, Integer, String, Text, DateTime
from database import Base
from datetime import datetime

class Reflection(Base):
    __tablename__ = "reflections"

    id = Column(Integer, primary_key=True, index=True)

    mood = Column(String(50), nullable=True)

    what_happened = Column(Text, nullable=True)
    accomplishments = Column(Text, nullable=True)
    struggles = Column(Text, nullable=True)
    feelings = Column(Text, nullable=True)

    gratitude = Column(Text, nullable=True)
    tomorrow_intent = Column(Text, nullable=True)

    reflection_day = Column(String(50), index=True)  # your 5PM logic day

    created_at = Column(DateTime, default=datetime.utcnow)