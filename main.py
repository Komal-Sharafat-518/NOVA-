from fastapi import FastAPI, HTTPException, Depends, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel
from datetime import datetime, timedelta
from typing import Optional, List
import os, json, re, dateparser, secrets  # ← secrets added here
from dotenv import load_dotenv

load_dotenv()
OPENWEATHER_KEY = os.getenv("OPENWEATHER_KEY")

# =========================
# JWT + PASSWORD HASHING
# =========================
from jose import JWTError, jwt
from passlib.context import CryptContext

SECRET_KEY = os.getenv("SECRET_KEY", "nova-super-secret-key-change-in-production-2026")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7  # 7 days

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/login")

# =========================
# SQLALCHEMY
# =========================
from sqlalchemy import create_engine, Column, Integer, String, Text, ForeignKey
from sqlalchemy.orm import declarative_base, sessionmaker, Session, relationship

DATABASE_URL = "sqlite:///./nova.db"
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)
Base = declarative_base()

# =========================
# DB MODELS
# =========================
class UserModel(Base):
    __tablename__ = "users"
    id         = Column(Integer, primary_key=True, index=True)
    name       = Column(String(200), nullable=False)
    email      = Column(String(200), unique=True, index=True, nullable=False)
    password   = Column(String(500), nullable=False)
    created_at = Column(String(50), default=lambda: datetime.now().isoformat())
    tasks      = relationship("TaskModel", back_populates="user")


class TaskModel(Base):
    __tablename__ = "tasks"
    id           = Column(Integer, primary_key=True, index=True)
    user_id      = Column(Integer, ForeignKey("users.id"), nullable=True)
    title        = Column(String(500), nullable=False)
    description  = Column(Text, default="")
    deadline     = Column(String(50), nullable=True)
    priority     = Column(String(20), default="medium")
    status       = Column(String(20), default="pending")
    created_at   = Column(String(50), default=lambda: datetime.now().isoformat())
    completed_at = Column(String(50), nullable=True)
    user         = relationship("UserModel", back_populates="tasks")


Base.metadata.create_all(bind=engine)

# =========================
# APP
# =========================
app = FastAPI(title="Nova Productivity Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# =========================
# GROQ (AI)
# =========================
from groq import Groq
import httpx

groq_client = Groq(api_key=os.getenv("GROQ_API_KEY", ""))

# =========================
# DB DEPENDENCY
# =========================
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

# =========================
# AUTH HELPERS
# =========================
def hash_password(password: str) -> str:
    return pwd_context.hash(password[:72])

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain[:72], hashed)

def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire    = datetime.utcnow() + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)

def decode_token(token: str):
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )

# =========================
# CURRENT USER
# =========================
def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    payload = decode_token(token)
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token")
    user = db.query(UserModel).filter(UserModel.id == int(user_id)).first()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user

# =========================
# UTIL
# =========================
def task_to_dict(t: TaskModel) -> dict:
    return {
        "id":           t.id,
        "title":        t.title,
        "description":  t.description,
        "deadline":     t.deadline,
        "priority":     t.priority,
        "status":       t.status,
        "created_at":   t.created_at,
        "completed_at": t.completed_at,
    }

# =========================
# DAILY BRIEF HELPERS
# =========================
def get_daily_brief_data(db: Session, user_id: int):
    tasks = db.query(TaskModel).filter(TaskModel.user_id == user_id).all()
    now   = datetime.now()

    pending         = [t for t in tasks if t.status != "completed"]
    completed       = [t for t in tasks if t.status == "completed"]
    overdue         = [t for t in pending if t.deadline and datetime.fromisoformat(t.deadline) < now]
    due_today       = [t for t in pending if t.deadline and datetime.fromisoformat(t.deadline).date() == now.date()]
    completed_today = [t for t in completed if t.completed_at and t.completed_at[:10] == now.strftime("%Y-%m-%d")]
    high_priority   = [t for t in pending if t.priority == "high"]
    top_tasks       = (high_priority or pending)[:3]

    return {
        "stats": {
            "total_pending":   len(pending),
            "due_today":       len(due_today),
            "overdue":         len(overdue),
            "completed_today": len(completed_today),
        },
        "top_tasks": [task_to_dict(t) for t in top_tasks],
        "date":      now.strftime("%B %d, %Y"),
        "time":      now.strftime("%I:%M %p"),
    }


def build_brief_prompt(data):
    stats     = data.get("stats", {})
    top_tasks = data.get("top_tasks", [])
    task_list = "\n".join(
        f"- {t['title']} ({t['priority']} priority)" for t in top_tasks
    ) or "No pending tasks"

    return f"""Today is {data.get('date', '')}.
User has {stats.get('total_pending', 0)} pending tasks, {stats.get('overdue', 0)} overdue, {stats.get('due_today', 0)} due today.

Top tasks:
{task_list}

Return ONLY a JSON object:
{{
  "greeting": "Good morning, User ✦",
  "insight": "2-3 sentence motivational morning brief mentioning top tasks",
  "quote": "short motivational quote",
  "subtext": "short encouraging subtitle"
}}"""

# =========================
# SCHEMAS
# =========================
class RegisterRequest(BaseModel):
    name:     str
    email:    str
    password: str

class LoginRequest(BaseModel):
    email:    str
    password: str

class TaskRequest(BaseModel):
    text: str

class TaskCreate(BaseModel):
    title:       str
    description: Optional[str] = ""
    deadline:    Optional[str] = None
    priority:    Optional[str] = "medium"

class HabitContext(BaseModel):
    name:      str
    category:  Optional[str]  = "custom"
    time:      Optional[str]  = None
    doneToday: Optional[bool] = False
    streak:    Optional[int]  = 0
    note:      Optional[str]  = ""

class EventContext(BaseModel):
    title: str
    date:  Optional[str] = None
    time:  Optional[str] = ""
    type:  Optional[str] = ""

class AppContext(BaseModel):
    tasks:  Optional[List[dict]]         = []
    habits: Optional[List[HabitContext]] = []
    events: Optional[List[EventContext]] = []
    today:  Optional[str]                = ""

class ChatMessage(BaseModel):
    role:    str
    content: str

class ChatRequest(BaseModel):
    message:  str
    history:  Optional[List[ChatMessage]] = []
    context:  Optional[AppContext]        = None

class ReflectionRequest(BaseModel):
    mood:            Optional[str] = None
    what_happened:   Optional[str] = ""
    accomplishments: Optional[str] = ""
    struggles:       Optional[str] = ""
    feelings:        Optional[str] = ""
    gratitude:       Optional[str] = ""
    tomorrow_intent: Optional[str] = ""
    reflection_day:  Optional[str] = None

# =========================
# IN-MEMORY RESET TOKEN STORE
# (fine for dev — use Redis or DB column in production)
# =========================
reset_tokens = {}

# =========================
# WEATHER
# =========================
@app.get("/weather")
async def get_weather(city: str):
    url = "https://api.openweathermap.org/data/2.5/weather"
    params = {
        "q":     city,
        "appid": OPENWEATHER_KEY,
        "units": "metric"
    }
    async with httpx.AsyncClient() as client:
        res = await client.get(url, params=params)
    if res.status_code != 200:
        raise HTTPException(status_code=400, detail="Weather fetch failed")
    data = res.json()
    return {
        "city":        data["name"],
        "temp":        data["main"]["temp"],
        "feels_like":  data["main"]["feels_like"],
        "condition":   data["weather"][0]["main"],
        "temp_max":    data["main"]["temp_max"],
        "temp_min":    data["main"]["temp_min"],
        "description": data["weather"][0]["description"],
        "humidity":    data["main"]["humidity"],
        "wind":        data["wind"]["speed"],
    }


@app.get("/weather/coords")
async def get_weather_by_coords(lat: float, lon: float):
    """Get weather by latitude/longitude — used by evening reflection"""
    url = "https://api.openweathermap.org/data/2.5/weather"
    params = {
        "lat":   lat,
        "lon":   lon,
        "appid": OPENWEATHER_KEY,
        "units": "metric"
    }
    async with httpx.AsyncClient() as client:
        res = await client.get(url, params=params)

    if res.status_code != 200:
        raise HTTPException(status_code=400, detail=f"Weather fetch failed: {res.text}")

    data = res.json()
    return {
        "city":        data["name"],
        "country":     data["sys"]["country"],
        "temp":        data["main"]["temp"],
        "feels_like":  data["main"]["feels_like"],
        "temp_min":    data["main"]["temp_min"],
        "temp_max":    data["main"]["temp_max"],
        "condition":   data["weather"][0]["main"],
        "description": data["weather"][0]["description"],
        "humidity":    data["main"]["humidity"],
        "wind":        data["wind"]["speed"],
        "icon":        data["weather"][0]["icon"],
    }

# =========================
# AUTH ROUTES
# =========================
@app.post("/register", status_code=201)
def register(data: RegisterRequest, db: Session = Depends(get_db)):
    if db.query(UserModel).filter(UserModel.email == data.email.lower().strip()).first():
        raise HTTPException(status_code=400, detail="Email already registered")

    user = UserModel(
        name     = data.name.strip(),
        email    = data.email.lower().strip(),
        password = hash_password(data.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token({"sub": str(user.id), "name": user.name, "email": user.email})
    return {
        "access_token": token,
        "token_type":   "bearer",
        "user":         {"id": user.id, "name": user.name, "email": user.email},
    }


@app.post("/login")
def login(data: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(UserModel).filter(UserModel.email == data.email.lower().strip()).first()
    if not user or not verify_password(data.password, user.password):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = create_access_token({"sub": str(user.id), "name": user.name, "email": user.email})
    return {
        "access_token": token,
        "token_type":   "bearer",
        "user":         {"id": user.id, "name": user.name, "email": user.email},
    }


@app.get("/me")
def get_me(current_user: UserModel = Depends(get_current_user)):
    return {
        "id":         current_user.id,
        "name":       current_user.name,
        "email":      current_user.email,
        "created_at": current_user.created_at,
    }


@app.patch("/me/update")
def update_profile(
    data: dict,
    current_user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    name  = data.get("name", "").strip()
    email = data.get("email", "").strip().lower()
    if not name or not email:
        raise HTTPException(status_code=400, detail="Name and email are required")
    # Check email not taken by another user
    existing = db.query(UserModel).filter(UserModel.email == email).first()
    if existing and existing.id != current_user.id:
        raise HTTPException(status_code=400, detail="Email already in use")
    current_user.name  = name
    current_user.email = email
    db.commit()
    db.refresh(current_user)
    return {
        "id":         current_user.id,
        "name":       current_user.name,
        "email":      current_user.email,
        "created_at": current_user.created_at,
    }


@app.patch("/me/password")
def change_password(
    data: dict,
    current_user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    current_pw = data.get("current_password", "")
    new_pw     = data.get("new_password", "")

    if not current_pw or not new_pw:
        raise HTTPException(status_code=400, detail="Both current and new password are required")
    if len(new_pw) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters")
    if not verify_password(current_pw, current_user.password):
        raise HTTPException(status_code=401, detail="Incorrect current password")

    current_user.password = hash_password(new_pw)
    db.commit()
    return {"message": "Password updated successfully"}


@app.post("/logout")
def logout():
    return {"message": "Logged out successfully"}


# =========================
# FORGOT / RESET PASSWORD
# =========================
@app.post("/forgot-password")
async def forgot_password(data: dict, db: Session = Depends(get_db)):
    email = data.get("email", "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Email is required")

    user = db.query(UserModel).filter(UserModel.email == email).first()

    if user:
        token = secrets.token_urlsafe(32)
        reset_tokens[token] = {
            "user_id": user.id,
            "expires": datetime.utcnow() + timedelta(minutes=30)
        }
        # DEV: print token to terminal — replace with real email sending in production
        print(f"\n{'='*50}")
        print(f"[DEV] Password reset token for: {email}")
        print(f"Token: {token}")
        print(f"Expires in 30 minutes")
        print(f"{'='*50}\n")

    # Always return success — never reveal whether email exists
    return {"message": "If that email exists, a reset link has been sent."}


@app.post("/reset-password")
async def reset_password(data: dict, db: Session = Depends(get_db)):
    token  = data.get("token", "").strip()
    new_pw = data.get("new_password", "")

    if not token or not new_pw:
        raise HTTPException(status_code=400, detail="Token and new password are required")
    if len(new_pw) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    entry = reset_tokens.get(token)
    if not entry:
        raise HTTPException(status_code=400, detail="Invalid or expired reset token")
    if datetime.utcnow() > entry["expires"]:
        del reset_tokens[token]  # clean up expired token
        raise HTTPException(status_code=400, detail="Reset token has expired — request a new one")

    user = db.query(UserModel).filter(UserModel.id == entry["user_id"]).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    user.password = hash_password(new_pw)
    db.commit()
    del reset_tokens[token]  # one-time use — invalidate immediately

    return {"message": "Password reset successfully"}


# =========================
# DAILY BRIEF
# =========================
@app.get("/daily-brief/data")
def daily_brief_data(
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    return get_daily_brief_data(db, current_user.id)


@app.post("/daily-brief/stream")
async def daily_brief_stream(
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    async def generate():
        try:
            data   = get_daily_brief_data(db, current_user.id)
            prompt = build_brief_prompt(data)

            stream = groq_client.chat.completions.create(
                model    = "llama-3.1-8b-instant",
                messages = [
                    {"role": "system", "content": "You are Nova. Return ONLY valid JSON."},
                    {"role": "user",   "content": prompt},
                ],
                stream     = True,
                max_tokens = 400,
                temperature= 0.7,
            )

            full = ""
            for chunk in stream:
                if chunk.choices and chunk.choices[0].delta.content:
                    full += chunk.choices[0].delta.content

            parsed = json.loads(full.strip())
            parsed["greeting"] = f"Good morning, {current_user.name.split()[0]} ✦"
            yield f"data: {json.dumps(parsed)}\n\n"
            yield "data: [DONE]\n\n"

        except Exception as e:
            print("daily-brief error:", e)
            yield f'data: {{"greeting":"Good morning ✦","insight":"Unable to generate brief at the moment.","quote":"Consistency compounds.","subtext":"Your tasks are ready below."}}\n\n'
            yield "data: [DONE]\n\n"

    return StreamingResponse(generate(), media_type="text/event-stream")

# =========================
# TASK ROUTES
# =========================
@app.get("/tasks")
def get_tasks(
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    tasks = (
        db.query(TaskModel)
        .filter(TaskModel.user_id == current_user.id)
        .order_by(TaskModel.id.desc())
        .all()
    )
    return [task_to_dict(t) for t in tasks]


@app.post("/tasks")
def add_task(
    task:         TaskCreate,
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    new_task = TaskModel(
        user_id     = current_user.id,
        title       = task.title.strip(),
        description = task.description or "",
        deadline    = task.deadline,
        priority    = task.priority or "medium",
        status      = "pending",
    )
    db.add(new_task)
    db.commit()
    db.refresh(new_task)
    return task_to_dict(new_task)


@app.patch("/tasks/{task_id}/complete")
def complete_task(
    task_id:      int,
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    task = db.query(TaskModel).filter(
        TaskModel.id == task_id, TaskModel.user_id == current_user.id
    ).first()
    if not task:
        raise HTTPException(404, "Task not found")
    task.status       = "completed"
    task.completed_at = datetime.now().isoformat()
    db.commit()
    db.refresh(task)
    return task_to_dict(task)


@app.patch("/tasks/{task_id}/reopen")
def reopen_task(
    task_id:      int,
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    task = db.query(TaskModel).filter(
        TaskModel.id == task_id, TaskModel.user_id == current_user.id
    ).first()
    if not task:
        raise HTTPException(404, "Task not found")
    task.status       = "pending"
    task.completed_at = None
    db.commit()
    db.refresh(task)
    return task_to_dict(task)


@app.put("/tasks/{task_id}")
def update_task(
    task_id:      int,
    task:         TaskCreate,
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    t = db.query(TaskModel).filter(
        TaskModel.id == task_id, TaskModel.user_id == current_user.id
    ).first()
    if not t:
        raise HTTPException(404, "Task not found")
    t.title    = task.title.strip()
    t.deadline = task.deadline
    t.priority = task.priority or "medium"
    db.commit()
    db.refresh(t)
    return task_to_dict(t)


@app.delete("/tasks/{task_id}")
def delete_task(
    task_id:      int,
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db)
):
    task = db.query(TaskModel).filter(
        TaskModel.id == task_id, TaskModel.user_id == current_user.id
    ).first()
    if not task:
        raise HTTPException(404, "Task not found")
    db.delete(task)
    db.commit()
    return {"message": "Task deleted"}


# =========================
# PARSE TASK
# =========================
@app.post("/parse-task")
def parse_task(data: TaskRequest, current_user: UserModel = Depends(get_current_user)):
    text = data.text

    # Priority detection
    priority = (
        "high"   if re.search(r"\b(urgent|asap|critical|immediately|high)\b", text, re.I) else
        "low"    if re.search(r"\b(low|no rush|whenever)\b", text, re.I) else
        "medium" if re.search(r"\b(medium|normal)\b", text, re.I) else
        "medium"
    )

    # Deadline detection
    deadline = None
    parsed_date = dateparser.parse(text, settings={
        "PREFER_DATES_FROM": "future",
        "RELATIVE_BASE": datetime.now(),
        "RETURN_AS_TIMEZONE_AWARE": False,
        "DATE_ORDER": "DMY"
    })
    if parsed_date:
        deadline = parsed_date.isoformat()

    # Clean title — remove priority words, date phrases, filler words
    clean = text
    clean = re.sub(r"\b(add task|add a task|create task|new task|remind me to|remind me)\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(urgent|asap|critical|immediately|high|medium|normal|low|no rush|whenever)\s*(priority)?\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(priority)\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(today|tomorrow|tonight|yesterday)\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", "", clean, flags=re.I)
    clean = re.sub(r"\b\d{1,2}(st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(st|nd|rd|th)?\b", "", clean, flags=re.I)
    clean = re.sub(r"\bin\s+\d+\s*(hours?|days?|weeks?|minutes?)\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(at|by|on|before|due)\b", "", clean, flags=re.I)
    clean = re.sub(r"\d{1,2}:\d{2}\s*(am|pm)?\b", "", clean, flags=re.I)
    clean = re.sub(r"\b\d{1,2}\s*(am|pm)\b", "", clean, flags=re.I)
    clean = re.sub(r"\s+", " ", clean).strip()

    return {
        "title":    clean or text.strip(),
        "deadline": deadline,
        "priority": priority
    }

# =========================
# NOVA SYSTEM PROMPT BUILDER
# =========================
def build_nova_prompt(user_name: str, db_tasks: list, ctx: Optional[AppContext]) -> str:
    now      = datetime.now()
    date_str = now.strftime("%A, %B %d, %Y")
    time_str = now.strftime("%I:%M %p")

    # ── Analyse DB tasks ──
    pending   = [t for t in db_tasks if t.status != "completed"]
    completed = [t for t in db_tasks if t.status == "completed"]

    overdue = []
    for t in pending:
        if t.deadline:
            try:
                if datetime.fromisoformat(t.deadline) < now:
                    overdue.append(t)
            except Exception:
                pass

    due_today = []
    for t in pending:
        if t.deadline:
            try:
                if datetime.fromisoformat(t.deadline).date() == now.date():
                    due_today.append(t)
            except Exception:
                pass

    high = [t for t in pending if t.priority == "high"]

    completed_today = [
        t for t in completed
        if t.completed_at and t.completed_at[:10] == now.strftime("%Y-%m-%d")
    ]

    # ── Format each task line ──
    def fmt(t):
        line = f"  • [{t.priority.upper()}] {t.title}"
        if t.deadline:
            try:
                dl  = datetime.fromisoformat(t.deadline)
                tag = "⚠ OVERDUE" if dl < now else f"due {dl.strftime('%b %d %I:%M %p')}"
                line += f" — {tag}"
            except Exception:
                pass
        if t.description:
            line += f"  ({t.description[:60]})"
        return line

    # ── Build task block ──
    if pending:
        task_block = "\n".join(fmt(t) for t in pending[:15])
    else:
        task_block = "  ✅ No pending tasks — all clear!"

    if overdue:
        task_block += f"\n\n  🚨 OVERDUE ({len(overdue)}):\n"
        task_block += "\n".join(f"  • {t.title}" for t in overdue)

    if due_today:
        task_block += f"\n\n  📅 DUE TODAY ({len(due_today)}):\n"
        task_block += "\n".join(f"  • {t.title} [{t.priority}]" for t in due_today)

    if completed_today:
        task_block += f"\n\n  ✓ Completed today: {len(completed_today)} task(s)"

    # ── Priority hint (injected near top of prompt) ──
    if high:
        priority_hint = f"\n🎯 TOP PRIORITY RIGHT NOW: {high[0].title}"
    elif due_today:
        priority_hint = f"\n🎯 FOCUS ON: {due_today[0].title} (due today)"
    elif overdue:
        priority_hint = f"\n⚠ URGENT: {overdue[0].title} is overdue!"
    else:
        priority_hint = ""

    # ── Habits from frontend context ──
    habit_block = "  No habit data received."
    if ctx and ctx.habits:
        done_h    = [h for h in ctx.habits if h.doneToday]
        pending_h = [h for h in ctx.habits if not h.doneToday]
        lines     = []
        if done_h:
            lines.append(f"  Done today ({len(done_h)}):")
            for h in done_h:
                streak_tag = f" — {h.streak}d streak 🔥" if h.streak >= 3 else (f" — {h.streak}d streak" if h.streak > 0 else "")
                lines.append(f"  ✓ {h.name}{streak_tag}")
        if pending_h:
            lines.append(f"  Still pending ({len(pending_h)}):")
            for h in pending_h:
                time_tag   = f" @ {h.time}"          if h.time   else ""
                streak_tag = f" — {h.streak}d streak, don't break it!" if h.streak > 0 else ""
                lines.append(f"  • {h.name}{time_tag}{streak_tag}")
        if not done_h and not pending_h:
            habit_block = "  No habits set up yet."
        else:
            habit_block = "\n".join(lines)
    elif ctx and ctx.habits is not None and len(ctx.habits) == 0:
        habit_block = "  No habits added yet."

    # ── Events from frontend context ──
    event_block = "  No events scheduled today."
    if ctx and ctx.events and ctx.today:
        today_events = [e for e in ctx.events if e.date == ctx.today]
        if today_events:
            event_block = "\n".join(
                f"  • {(e.time + ' ') if e.time else ''}{e.title}{(' [' + e.type + ']') if e.type else ''}".strip()
                for e in today_events
            )

    first_name = user_name.split()[0]

    return f"""You are Nova, a sharp, warm, and proactive AI productivity assistant for {first_name}.

TODAY: {date_str} at {time_str}{priority_hint}

══════════════════════════════
📋 {first_name}'s TASKS  ({len(pending)} pending · {len(completed)} done)
══════════════════════════════
{task_block}

══════════════════════════════
🏃 HABITS
══════════════════════════════
{habit_block}

══════════════════════════════
📅 TODAY'S SCHEDULE
══════════════════════════════
{event_block}

══════════════════════════════
YOUR BEHAVIOUR RULES
══════════════════════════════
- When asked "what should I do now", "what's my priority", "what's next":
  → Priority order: overdue tasks → due today → high priority → other pending → pending habits
  → Name the EXACT task or habit. Never say "focus on your tasks" without naming one.
  → Mention deadline and priority level.
- When asked "plan my day" or "full summary" or "summarise everything":
  → Structure response: Overdue → Due Today → High Priority → Other Pending → Habits → Events
  → Be encouraging but honest about workload.
- When asked about habits:
  → Always mention streak numbers. Motivate {first_name} not to break active streaks.
  → If all habits are done, celebrate enthusiastically!
- Format: use **bold** for task/habit names. Use bullet points. Keep responses scannable.
- Never invent tasks or habits not listed above.
- Address {first_name} by name occasionally to feel personal and warm.
- If no tasks exist at all, celebrate the clear slate and ask what they'd like to plan.
- You can also help with productivity advice, time management, and motivation."""


# =========================
# CHAT STREAM
# =========================
@app.post("/chat-stream")
async def chat_stream(
    request:      ChatRequest,
    current_user: UserModel = Depends(get_current_user),
    db:           Session   = Depends(get_db),
):
    # Always fetch fresh tasks from DB — this is the authoritative source
    db_tasks = (
        db.query(TaskModel)
        .filter(TaskModel.user_id == current_user.id)
        .order_by(TaskModel.id.desc())
        .all()
    )

    # Build rich context-aware system prompt
    system_prompt = build_nova_prompt(
        user_name = current_user.name,
        db_tasks  = db_tasks,
        ctx       = request.context,
    )

    # Assemble full message list: system + history + new message
    messages = [{"role": "system", "content": system_prompt}]

    if request.history:
        # Include last 20 messages (= 10 back-and-forth exchanges) to stay in token budget
        for msg in request.history[-20:]:
            messages.append({"role": msg.role, "content": msg.content})

    messages.append({"role": "user", "content": request.message})

    def generate():
        try:
            stream = groq_client.chat.completions.create(
                model       = "llama-3.3-70b-versatile",
                messages    = messages,
                stream      = True,
                max_tokens  = 800,
                temperature = 0.65,
            )
            for chunk in stream:
                if chunk.choices and chunk.choices[0].delta.content:
                    yield chunk.choices[0].delta.content
        except Exception as e:
            yield f"\n\n⚠ Nova error: {str(e)}"

    return StreamingResponse(generate(), media_type="text/plain")
# =========================
# WHISPER TRANSCRIPTION
# =========================
from fastapi import UploadFile, File

from fastapi import UploadFile, File

@app.post("/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    current_user: UserModel = Depends(get_current_user)
):
    try:
        audio_bytes = await file.read()
        transcription = groq_client.audio.transcriptions.create(
            model    = "whisper-large-v3-turbo",
            file     = ("audio.webm", audio_bytes, "audio/webm"),
            language = "en",  # ← force English
        )
        return { "text": transcription.text }
    except Exception as e:
        print(f"[Transcribe Error] {str(e)}")
        raise HTTPException(status_code=500, detail=f"Transcription failed: {str(e)}")

# =========================
# REFLECTION
# =========================
@app.post("/reflection")
def save_reflection(
    data:         ReflectionRequest,
    current_user: UserModel = Depends(get_current_user)
):
    return {
        "message":        "Reflection saved successfully",
        "reflection_day": data.reflection_day or datetime.now().strftime("%Y-%m-%d"),
        "user_id":        current_user.id,
    }


# =========================
# ROOT
# =========================
@app.get("/")
def home():
    return {
        "message":  "Nova Productivity Backend is running 🚀",
        "version":  "2.0",
        "features": [
            "Task Management",
            "Daily Brief",
            "Evening Reflection",
            "Context-Aware AI Chat",
            "Auth",
            "Weather",
            "Password Reset",
        ],
    }