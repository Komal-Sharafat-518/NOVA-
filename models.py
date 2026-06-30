from sqlalchemy import Column, Integer, String, Float
from database import Base
from sqlalchemy import DateTime

class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String)
    description = Column(String)
    deadline = Column(DateTime, nullable=True)
    created_at = Column(DateTime)
    priority = Column(String)
    status = Column(String)
    created_at = Column(String)


class Goal(Base):
    __tablename__ = "goals"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String)
    description = Column(String)
    category = Column(String)
    goal_type = Column(String)
    target_value = Column(Float)
    current_value = Column(Float)
    unit = Column(String)
    deadline = Column(String)
    status = Column(String)
    created_at = Column(String)
    last_updated = Column(String)