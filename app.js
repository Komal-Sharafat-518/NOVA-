// =========================
// CONSTANTS & STATE
// =========================
const API        = "http://127.0.0.1:8000";
const TRENDS_KEY = "nova-trends";
const prefMap = {
  "pref-brief-reminder":   "briefReminder",
  "pref-evening-reminder": "eveningReminder",
  "pref-focus-sound":      "focusSound",
};

let currentFilter = "all";
let chartInst     = null;
let allTasks      = [];
let currentPage   = "dashboard";


// =========================
// TOKEN HELPER
// =========================
function getToken() {
  return localStorage.getItem("nova_token");
}

// =========================
// USER HELPER
// =========================
function getUser() {
  try { return JSON.parse(localStorage.getItem("nova_user") || "null"); } catch { return null; }
}

// =========================
// AUTH FETCH WRAPPER
// =========================
async function apiFetch(url, options = {}) {
  const token = getToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
      ...(token ? { "Authorization": `Bearer ${token}` } : {})
    }
  });
  return res;
}

// =========================
// NAVIGATION
// =========================
function showPage(name) {
  if (name === "brief") {
    window.location.href = "brief.html";
    return;
  }

  document.querySelectorAll('.page').forEach(p => {
    p.classList.remove('active');
    p.style.display = "none";
  });
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const page = document.getElementById('page-' + name);
  if (!page) {
    const dash = document.getElementById('page-dashboard');
    if (dash) { dash.classList.add('active'); dash.style.display = "block"; }
    return;
  }

  page.classList.add('active');
  page.style.display = "block";
  currentPage = name;

  document.querySelectorAll('.nav-item').forEach(n => {
    const oc = n.getAttribute('onclick') || '';
    if (oc.includes(`'${name}'`) || oc.includes(`"${name}"`)) n.classList.add('active');
  });

  if (name === 'tasks')   renderTaskList(allTasks);
  if (name === 'focus')   { focusLoadTasks(); if (!focusIsRunning) focusApplySettings(); }
  if (name === 'evening') { if (typeof loadEvening === 'function') loadEvening(); }
  if (name === 'account') loadAccount();
  if (name === 'habits')  { setTimeout(() => { if (typeof initHabitsPage === 'function') initHabitsPage(); }, 100); }
}

// =========================
// INIT
// =========================
window.addEventListener("DOMContentLoaded", () => {
  const t = document.getElementById("title");
  const d = document.getElementById("deadline");
  if (t) t.addEventListener("input", validateForm);
  if (d) d.addEventListener("input", validateForm);

 

  // Wire up delete modal backdrop click
  const deleteModal = document.getElementById("deleteModal");
  if (deleteModal) {
    deleteModal.addEventListener("click", e => {
      if (e.target === deleteModal) closeDeleteModal();
    });
  }

  // Escape key closes any open modal
  document.addEventListener("keydown", e => {
    if (e.key == "Escape") {
      closeEditModal();
      closeDeleteModal();
    }
  });

  // Wire preference toggles
  const prefMap = {
    "pref-brief-reminder":   "briefReminder",
    "pref-evening-reminder": "eveningReminder",
    "pref-focus-sound":      "focusSound",
  };
  Object.entries(prefMap).forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("change", () => savePref(key, el.checked));
  });

  updateDaySessionBadge();
  startBriefTimer();
  startDeadlineChecker(); 
  setTimeout(() => { loadAllData(); }, 100);
});

// =========================
// VALIDATION
// =========================
function validateForm() {
  const titleEl    = document.getElementById("title");
  const deadlineEl = document.getElementById("deadline");
  const addBtn     = document.getElementById("addBtn");
  if (!titleEl || !deadlineEl || !addBtn) return;

  const title    = titleEl.value.trim();
  const deadline = deadlineEl.value;
  let valid = true;

  const titleErr = document.getElementById("titleError");
  if (!title) {
    if (titleErr) titleErr.innerText = "Title is required";
    valid = false;
  } else {
    if (titleErr) titleErr.innerText = "";
  }

  const deadlineErr = document.getElementById("deadlineError");
  if (!deadline) {
    if (deadlineErr) deadlineErr.innerText = "";
  } else {
    const sel = new Date(deadline);
    if (isNaN(sel.getTime())) {
      if (deadlineErr) deadlineErr.innerText = "Invalid date";
      valid = false;
    } else {
      const todayStr = new Date().toISOString().slice(0, 10);
      const selStr   = sel.toISOString().slice(0, 10);
      if (selStr < todayStr) {
        if (deadlineErr) deadlineErr.innerText = "Cannot set past date";
        valid = false;
      } else {
        if (deadlineErr) deadlineErr.innerText = "";
      }
    }
  }
  addBtn.disabled = !valid;
}

// =========================
// ADD TASK
// =========================
async function addTask() {
  const btn = document.getElementById("addBtn");
  btn.innerText = "Adding...";
  btn.disabled  = true;
  const savedPage = currentPage;
  try {
    const deadlineVal = document.getElementById("deadline").value;
    const res = await apiFetch(`${API}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title:       document.getElementById("title").value.trim(),
        description: "",
        deadline:    deadlineVal || null,
        priority:    document.getElementById("priority").value
      })
    });
    let data;
    try { data = await res.json(); } catch { throw new Error("Invalid server response"); }
    if (!res.ok) throw new Error(data.detail || "Failed");

    showToast("Task created successfully! 🎉");

    document.getElementById("title").value    = "";
    document.getElementById("deadline").value = "";
    document.getElementById("priority").value = "medium";
    validateForm();
      currentPage = "tasks";
    await loadAllData();

  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.innerText = "Add Task";
    validateForm();
  }
}

// =========================
// COMPLETE TASK
// =========================
async function completeTask(id) {
  const savedPage = currentPage;
  try {
    const res  = await apiFetch(`${API}/tasks/${id}/complete`, { method: "PATCH" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed");
    showToast("Task completed! ✓", "success");
     currentPage = "tasks";  
    await loadAllData(savedPage);
  } catch (err) {
    showToast("Failed to complete task", "error");
  }
}

// =========================
// DELETE TASK
// =========================
let taskToDelete = null;
let currentEditTaskId = null;

function deleteTask(id) {
  taskToDelete = id;
  const task   = allTasks.find(t => t.id === id);
  const nameEl = document.getElementById("delete-task-name");
  if (nameEl) nameEl.textContent = task ? `"${task.title}"` : "this task";
  const modal = document.getElementById("deleteModal");
  if (modal) {
    modal.style.display = "flex";
    requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add("show")));
  }
}

function closeDeleteModal() {
  taskToDelete = null;
  const modal = document.getElementById("deleteModal");
  if (!modal) return;
  modal.classList.remove("show");
  setTimeout(() => { modal.style.display = "none"; }, 220);
}

async function confirmDeleteTask() {
  if (!taskToDelete) return;
  const idToDelete = taskToDelete;
  const savedPage = currentPage;
  closeDeleteModal();
  showToast("Deleting…", "info");
  try {
    const res = await apiFetch(`${API}/tasks/${idToDelete}`, { method: "DELETE" });
    if (res.ok) {
      showToast("Task deleted ✓", "success");
       currentPage = "tasks";  
      await loadAllData();
    } else {
      showToast("Failed to delete task", "error");
    }
  } catch {
    showToast("Error deleting task", "error");
  }
}

// =========================
// LOAD ALL DATA
// =========================
async function loadAllData(stayOnPage) {
  ["m-total","m-pending","m-done","m-overdue"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = `<span class="skeleton"></span>`;
  });

  try {
    const res = await apiFetch(`${API}/tasks`);

    if (res.status === 401) {
      localStorage.removeItem("nova_token");
      localStorage.removeItem("nova_user");
      window.location.href = "login.html";
      return;
    }

    if (!res.ok) throw new Error("Server error " + res.status);

    allTasks = await res.json();
    checkDeadlines(); 
    updateDashboard(allTasks);
    renderRecentTasks(allTasks);
    updateNavBadge(allTasks);
    renderTrendDashboard();
    if (currentPage === "tasks") {
  renderTaskList(allTasks);
}

    const pageToStay = stayOnPage || currentPage;
    if (pageToStay === 'tasks') {
      renderTaskList(allTasks);
    } else if (pageToStay === 'evening') {
      eveRenderSummary(allTasks);
      eveRenderTomorrowTasks(allTasks);
    }

  } catch (err) {
    const msg = "Cannot connect to backend — run: uvicorn main:app --reload";
    const sub = document.getElementById("dash-subtitle");
    const rec = document.getElementById("recent-tasks");
    const lst = document.getElementById("task-list");
    if (sub) sub.innerText = msg;
    if (rec) rec.innerHTML = `<div class="empty">${msg}</div>`;
    if (lst) lst.innerHTML = `<div class="empty">${msg}</div>`;
  }

  renderDashboardHabitsWidget();
}

// =========================
// DASHBOARD HABITS WIDGET
// =========================
function renderDashboardHabitsWidget() {
  const user = getUser();
  if (!user) return;

  const storageKey = `nova_habits_${user.id || user.email}`;
  const logKey     = `nova_habit_log_${user.id || user.email}`;
  const today      = new Date().toISOString().split("T")[0];

  let habits   = [];
  let habitLog = {};

  try { habits   = JSON.parse(localStorage.getItem(storageKey) || "[]"); } catch {}
  try { habitLog = JSON.parse(localStorage.getItem(logKey)     || "{}"); } catch {}

  const todayLog = habitLog[today] || {};
  const day      = new Date().getDay();

  function isScheduled(h) {
    if (h.frequency === "daily")    return true;
    if (h.frequency === "weekdays") return day >= 1 && day <= 5;
    if (h.frequency === "weekends") return day === 0 || day === 6;
    if (h.frequency === "custom")   return (h.customDays || []).includes(day);
    return true;
  }

  const scheduled = habits.filter(h => isScheduled(h) && !h.paused);
  const done      = scheduled.filter(h => todayLog[h.id]);
  const pending   = scheduled.filter(h => !todayLog[h.id]);
  const rate      = scheduled.length ? Math.round((done.length / scheduled.length) * 100) : 0;

  const container = document.getElementById("dashboard-habits-widget");
  if (!container) return;

  if (!scheduled.length) {
    container.innerHTML = `
      <div class="empty" style="padding:20px">
        No habits scheduled today.
        <a href="habits.html" style="color:var(--accent);margin-left:6px">Set up habits →</a>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <span style="font-size:12px;color:var(--text2)">${done.length} / ${scheduled.length} done today</span>
        <span style="font-size:12px;font-weight:600;color:${rate===100?"var(--accent2)":"var(--accent)"}">${rate}%</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${rate}%;background:linear-gradient(90deg,var(--accent),var(--accent2))"></div>
      </div>
    </div>
    ${pending.slice(0,4).map(h => `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
        <span style="font-size:1.1rem">${h.icon || "⭐"}</span>
        <span style="flex:1;font-size:13px;color:var(--text)">${h.name}</span>
        <span style="font-size:11px;color:var(--accent);background:rgba(79,142,247,0.08);padding:2px 8px;border-radius:99px;border:1px solid rgba(79,142,247,0.15)">⏰ ${h.time}</span>
      </div>`).join("")}
    ${done.length ? `
      <div style="margin-top:8px;font-size:11px;color:var(--text3)">
        ✅ ${done.map(h => h.name).join(", ")} completed
      </div>` : ""}
    <div style="margin-top:12px">
      <a href="habits.html" class="btn btn-ghost" style="font-size:12px;padding:6px 14px">View all habits →</a>
    </div>`;
}

// =========================
// DASHBOARD
// =========================
function updateDashboard(tasks) {
  const now     = new Date();
  const total   = tasks.length;
  const done    = tasks.filter(t => t.status === "completed").length;
  const pending = tasks.filter(t => t.status !== "completed").length;
  const overdue = tasks.filter(t => t.status !== "completed" && t.deadline && new Date(t.deadline) < now).length;
  const pct     = total ? Math.round((done / total) * 100) : 0;
  const high    = tasks.filter(t => t.priority === "high").length;
  const med     = tasks.filter(t => t.priority === "medium").length;
  const low     = tasks.filter(t => t.priority === "low").length;
  const maxP    = Math.max(high, med, low, 1);

animateCount("m-total",   total);
animateCount("m-pending", pending);
animateCount("m-done",    done);
animateCount("m-overdue", overdue);
  document.getElementById("pct-text").innerText  = pct + "%";

  setTimeout(() => {
    document.getElementById("main-progress").style.width = pct + "%";
    document.getElementById("pri-high").style.width = Math.round((high / maxP) * 100) + "%";
    document.getElementById("pri-med").style.width  = Math.round((med  / maxP) * 100) + "%";
    document.getElementById("pri-low").style.width  = Math.round((low  / maxP) * 100) + "%";
  }, 100);

  document.getElementById("cnt-high").innerText = high;
  document.getElementById("cnt-med").innerText  = med;
  document.getElementById("cnt-low").innerText  = low;

  const banner = document.getElementById("overdue-banner");
  if (banner) {
    if (overdue > 0) {
      banner.style.display = "flex";
      document.getElementById("overdue-text").innerText =
        `${overdue} task${overdue > 1 ? "s are" : " is"} overdue — review your deadlines`;
    } else {
      banner.style.display = "none";
    }
  }

  const time = new Date().toLocaleTimeString();
  document.getElementById("dash-subtitle").innerText = `${total} tasks total  ·  Updated ${time}`;
  document.getElementById("chart-updated").innerText = `updated ${time}`;
  renderChart(pending, done, overdue);
  updateDaySessionBadge();
   initTilt();
}
function initTilt() {
  if (typeof VanillaTilt === "undefined") return;
  const cards = document.querySelectorAll(".metric-card");
  cards.forEach(card => {
    if (card._tiltInitialized) return; // don't double-init
    VanillaTilt.init(card, {
      max: 8,
      speed: 400,
      glare: true,
      "max-glare": 0.15
    });
    card._tiltInitialized = true;
  });
}

// =========================
// CHART
// =========================
function renderChart(pending, done, overdue) {
  const canvas = document.getElementById("statusChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (chartInst) chartInst.destroy();
  chartInst = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: ["Pending", "Completed", "Overdue"],
      datasets: [{
        data: [pending, done, overdue],
        backgroundColor: ["rgba(79,142,247,0.8)","rgba(56,217,169,0.8)","rgba(255,107,107,0.8)"],
        borderWidth: 0, hoverOffset: 8
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: "70%",
      plugins: { legend: { position:"bottom", labels:{ color:"#8a9bbf", boxWidth:12, padding:15 } } }
    }
  });
}

// =========================
// RENDER RECENT TASKS
// =========================
function renderRecentTasks(tasks) {
  const now    = new Date();
  const recent = [...tasks].slice(-6).reverse();
  const el     = document.getElementById("recent-tasks");
  if (!el) return;
  if (!recent.length) { el.innerHTML = `<div class="empty">No tasks yet. Go to Tasks to add one.</div>`; return; }
  el.innerHTML = recent.map(t => taskHTML(t, now)).join("");
}

// =========================
// RENDER TASK LIST
// =========================
function renderTaskList(tasks) {
  const now = new Date();
  const el  = document.getElementById("task-list");
  if (!el) return;
  let filtered = [...tasks];
  if (currentFilter === "pending")   filtered = filtered.filter(t => t.status !== "completed");
  if (currentFilter === "completed") filtered = filtered.filter(t => t.status === "completed");
  if (currentFilter === "overdue")   filtered = filtered.filter(t =>
    t.status !== "completed" && t.deadline && new Date(t.deadline) < now);
  if (!filtered.length) { el.innerHTML = `<div class="empty">No tasks found for this filter.</div>`; return; }
  el.innerHTML = filtered.map(t => taskHTML(t, now)).join("");
}

// =========================
// TASK HTML
// =========================
function taskHTML(t, now) {
  const isOverdue  = t.status !== "completed" && t.deadline && new Date(t.deadline) < now;
  const isDone     = t.status === "completed";
  const deadline   = t.deadline
    ? new Date(t.deadline).toLocaleDateString(undefined, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" })
    : "No deadline";

  const statusClass = isDone ? "completed" : isOverdue ? "overdue" : "pending";
  const statusText  = isDone ? "Done" : isOverdue ? "Overdue" : "Pending";
  const checkClick  = (!isDone && t.id) ? `onclick="completeTask(${t.id})"` : "";

  return `
    <div class="task-item fade-up">
      <div class="task-check ${isDone?'done':''}" ${checkClick} title="${isDone?'Completed':'Mark complete'}">
        ${isDone ? '&#10003;' : ''}
      </div>
      <div class="task-info">
        <div class="task-title-text ${isDone?'done':''}">${escHtml(t.title || "Untitled")}</div>
        <div class="task-meta">${deadline}</div>
      </div>
      <span class="priority-pill ${t.priority||'medium'}">${t.priority||"medium"}</span>
      <span class="status-pill ${statusClass}">${statusText}</span>
      <div class="task-actions">
        <button class="icon-btn" onclick="editTask(${t.id})" title="Edit">✎</button>
        <button class="icon-btn del" onclick="deleteTask(${t.id})" title="Delete">✕</button>
      </div>
    </div>`;
}

// =========================
// FILTER
// =========================
function setFilter(f, el) {
  currentFilter = f;
  document.querySelectorAll(".filter-tab").forEach(b => b.classList.remove("active"));
  el.classList.add("active");
  renderTaskList(allTasks);
}

// =========================
// STATUS MESSAGE
// =========================
function showStatus(msg, isErr) {
  const el = document.getElementById("status");
  if (!el) return;
  el.innerText = msg;
  el.className = "status-msg " + (isErr ? "error" : "success");
  setTimeout(() => { el.className = "status-msg"; el.innerText = ""; }, 3000);
}

// =========================
// NAV BADGE
// =========================
function updateNavBadge(tasks) {
  const pending = tasks.filter(t => t.status !== "completed").length;
  const badge   = document.getElementById("nav-pending-badge");
  if (badge) badge.innerText = pending;
}
// =========================
// VOICE REMINDERS
// =========================
function speakReminder(text) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();

  const utter = new SpeechSynthesisUtterance(text);
  utter.rate   = 0.95;
  utter.pitch  = 1;
  utter.volume = 1;

  // voices may not be loaded yet — wait for them
  const speak = () => {
    const voices    = window.speechSynthesis.getVoices();
    const preferred = voices.find(v =>
      v.name.includes("Google") || v.name.includes("Samantha") || v.name.includes("Karen")
    );
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  };

  if (window.speechSynthesis.getVoices().length) {
    speak();
  } else {
    window.speechSynthesis.onvoiceschanged = () => { speak(); };
  }
}
// =========================
// DEADLINE REMINDERS
// =========================
function startDeadlineChecker() {
  checkDeadlines();
  setInterval(checkDeadlines, 60000); // check every minute
}

function checkDeadlines() {
  const prefs = JSON.parse(localStorage.getItem("nova-prefs") || "{}");
  if (prefs["briefReminder"] === false) return;

  const now      = new Date();
  const in60min  = new Date(now.getTime() + 60 * 60000);
  const in1min   = new Date(now.getTime() + 1  * 60000);
  const past1min = new Date(now.getTime() - 1  * 60000);
  const notified = JSON.parse(localStorage.getItem("nova-notified") || "{}");

  allTasks.forEach(t => {
    if (t.status === "completed" || !t.deadline) return;
    const dl  = new Date(t.deadline);
    const key = `${t.id}-${dl.toISOString()}`;

    // 1 — 1 hour before deadline
    if (dl > now && dl <= in60min && !notified[key + "-1hr"]) {
      showToast(`⏰ Due in 1 hour: "${t.title}"`, "warning");
      speakReminder(`Reminder! Your task "${t.title}" is due in one hour.`);
      notified[key + "-1hr"] = true;
    }

    // 2 — deadline reached (within 1 min window)
    if (dl <= now && dl >= past1min && !notified[key + "-due"]) {
      showToast(`🔔 Deadline reached: "${t.title}"`, "warning");
      speakReminder(`Alert! The deadline for "${t.title}" has just arrived. Time to wrap it up!`);
      notified[key + "-due"] = true;
    }

    // 3 — 1 minute after deadline (overdue)
    if (dl < now && dl >= new Date(now.getTime() - 2 * 60000) && dl < past1min && !notified[key + "-overdue"]) {
      showToast(`⚠ Overdue: "${t.title}"`, "error");
      speakReminder(`Heads up! Your task "${t.title}" is now overdue. Please take action soon.`);
      notified[key + "-overdue"] = true;
    }
  });

  localStorage.setItem("nova-notified", JSON.stringify(notified));
}function checkDeadlines() {
  const prefs = JSON.parse(localStorage.getItem("nova-prefs") || "{}");
  if (prefs["briefReminder"] === false) return;

  const now      = new Date();
  const in60min  = new Date(now.getTime() + 60 * 60000);
  const in1min   = new Date(now.getTime() + 1  * 60000);
  const past1min = new Date(now.getTime() - 1  * 60000);
  const notified = JSON.parse(localStorage.getItem("nova-notified") || "{}");

  allTasks.forEach(t => {
    if (t.status === "completed" || !t.deadline) return;
    const dl  = new Date(t.deadline);
    const key = `${t.id}-${dl.toISOString()}`;

    // 1 — 1 hour before deadline
    if (dl > now && dl <= in60min && !notified[key + "-1hr"]) {
      showToast(`⏰ Due in 1 hour: "${t.title}"`, "warning");
      speakReminder(`Reminder! Your task "${t.title}" is due in one hour.`);
      notified[key + "-1hr"] = true;
    }

    // 2 — deadline reached (within 1 min window)
    if (dl <= now && dl >= past1min && !notified[key + "-due"]) {
      showToast(`🔔 Deadline reached: "${t.title}"`, "warning");
      speakReminder(`Alert! The deadline for "${t.title}" has just arrived. Time to wrap it up!`);
      notified[key + "-due"] = true;
    }

    // 3 — 1 minute after deadline (overdue)
    if (dl < now && dl >= new Date(now.getTime() - 2 * 60000) && dl < past1min && !notified[key + "-overdue"]) {
      showToast(`⚠ Overdue: "${t.title}"`, "error");
      speakReminder(`Heads up! Your task "${t.title}" is now overdue. Please take action soon.`);
      notified[key + "-overdue"] = true;
    }
  });

  localStorage.setItem("nova-notified", JSON.stringify(notified));
}
// =========================
// DEADLINE HELPERS
// =========================
function parseDeadline(text) {
  const now = new Date();
  text = text.toLowerCase();

  if (text.includes("today"))    return now.toISOString();
  if (text.includes("tonight"))  return now.toISOString();
  if (text.includes("tomorrow")) return new Date(now.getTime() + 86400000).toISOString();

  const days = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
  for (let i = 0; i < days.length; i++) {
    if (text.includes(days[i])) {
      const d = new Date(now);
      const diff = (i - d.getDay() + 7) % 7 || 7;
      d.setDate(d.getDate() + diff);
      return d.toISOString();
    }
  }

  const inHours = text.match(/in\s+(\d+)\s*hours?/);
  if (inHours) return new Date(now.getTime() + Number(inHours[1]) * 3600000).toISOString();
  const inDays = text.match(/in\s+(\d+)\s*days?/);
  if (inDays)  return new Date(now.getTime() + Number(inDays[1]) * 86400000).toISOString();
  const inWeeks = text.match(/in\s+(\d+)\s*weeks?/);
  if (inWeeks) return new Date(now.getTime() + Number(inWeeks[1]) * 7 * 86400000).toISOString();

  const monthMap = {
    jan:0, feb:1, mar:2, apr:3, may:4, jun:5,
    jul:6, aug:7, sep:8, oct:9, nov:10, dec:11,
    january:0, february:1, march:2, april:3, june:5,
    july:6, august:7, september:8, october:9, november:10, december:11
  };

  const dmMatch = text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)/);
  if (dmMatch) {
    const day   = parseInt(dmMatch[1]);
    const month = monthMap[dmMatch[2]];
    const d     = new Date(now.getFullYear(), month, day);
    if (d < now) d.setFullYear(d.getFullYear() + 1);
    return d.toISOString();
  }

  const mdMatch = text.match(/(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?/);
  if (mdMatch) {
    const month = monthMap[mdMatch[1]];
    const day   = parseInt(mdMatch[2]);
    const d     = new Date(now.getFullYear(), month, day);
    if (d < now) d.setFullYear(d.getFullYear() + 1);
    return d.toISOString();
  }

  const timeMatch = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/);
  if (timeMatch) {
    let hours = parseInt(timeMatch[1]);
    const mins = parseInt(timeMatch[2] || "0");
    if (timeMatch[3] === "pm" && hours < 12) hours += 12;
    if (timeMatch[3] === "am" && hours === 12) hours = 0;
    const d = new Date(now);
    d.setHours(hours, mins, 0, 0);
    if (d < now) d.setDate(d.getDate() + 1);
    return d.toISOString();
  }

  return null;
}

function convertDeadline(value) {
  if (!value) return null;
  if (value.includes("T") || value.includes("-")) return value;
  return parseDeadline(value);
}

function isoToDatetimeLocal(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extractNumber(text) {
  const match = text.match(/\d+/);
  return match ? parseInt(match[0]) : null;
}

function escHtml(str) {
  return String(str)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

// =========================
// EDIT TASK
// =========================
function editTask(id) {
  const task = allTasks.find(t => t.id === id);
  if (!task) return;

  currentEditTaskId = id;

  document.getElementById("edit-title").value    = task.title || "";
  document.getElementById("edit-priority").value = task.priority || "medium";

  const dt = task.deadline ? new Date(task.deadline) : null;
  document.getElementById("edit-deadline").value =
    dt && !isNaN(dt.getTime()) ? dt.toISOString().slice(0, 16) : "";

  const statusEl = document.getElementById("edit-status");
  if (statusEl) statusEl.textContent = "";

  const modal = document.getElementById("edit-modal");
  if (!modal) return;

  // REMOVED: modal.onclick and box.onclick — these were overriding the HTML
  // and causing every click inside the modal to close it.
  // The HTML already has onclick="closeEditModal()" on the overlay
  // and onclick="event.stopPropagation()" on the box — that's enough.

  modal.style.display = "flex";
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add("show")));
}

function closeEditModal() {
  const modal = document.getElementById("edit-modal");
  if (!modal) return;
  modal.classList.remove("show");
  setTimeout(() => { modal.style.display = "none"; }, 260);
  currentEditTaskId = null;
  const statusEl = document.getElementById("edit-status");
  if (statusEl) statusEl.textContent = "";
}

// alias used by any HTML calling openEditModal(task)
function openEditModal(task) { editTask(task.id); }

async function saveEdit() {
  if (!currentEditTaskId) return;

  const btn       = document.getElementById("edit-save-btn");
  const statusEl  = document.getElementById("edit-status");
  const savedPage = currentPage;

  btn.disabled    = true;
  btn.textContent = "Saving...";

  try {
    const title    = document.getElementById("edit-title").value.trim();
    const deadline = document.getElementById("edit-deadline").value;
    const priority = document.getElementById("edit-priority").value;

    if (!title) {
      if (statusEl) statusEl.textContent = "Title is required.";
      return;
    }

    const res = await apiFetch(`${API}/tasks/${currentEditTaskId}`, {
      method: "PUT",
      body: JSON.stringify({ title, deadline: deadline || null, priority })
    });

    if (!res.ok) throw new Error("Failed to update task");

    showToast("Task updated successfully! ✓", "success");
    closeEditModal();
    currentPage = "tasks";
    await loadAllData();

  } catch (err) {
    console.error(err);
    if (statusEl) statusEl.textContent = "Error updating task — check backend.";
  } finally {
    btn.disabled    = false;
    btn.textContent = "Save Changes";
  }
}

// =========================
// VOICE ENGINE — WHISPER
// =========================
let mediaRecorder = null;
let audioChunks   = [];
let isRecording   = false;
let voiceMode     = "task";

async function startWhisperVoice(mode, micBtnId, hintId) {
  if (isRecording) {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    } else {
      isRecording = false;
      if (micBtnId) setMicState(micBtnId, false);
      if (hintId)   setVoiceHint(hintId, "⚠ Recording lost — try again", "error");
    }
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";

    mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    audioChunks   = [];
    isRecording   = true;
    voiceMode     = mode;

    if (micBtnId) setMicState(micBtnId, true);
    if (hintId)   setVoiceHint(hintId, "🎙 Recording… click again to stop", "listening");

    mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };

    mediaRecorder.onstop = async () => {
      isRecording = false;
      if (micBtnId) setMicState(micBtnId, false);
      if (hintId)   setVoiceHint(hintId, "⏳ Transcribing…", "parsing");

      stream.getTracks().forEach(t => t.stop());

      const blob = new Blob(audioChunks, { type: mimeType || "audio/webm" });

      if (blob.size < 500) {
        if (hintId) setVoiceHint(hintId, "⚠ Too short — hold mic and speak", "error");
        return;
      }

      const formData = new FormData();
      formData.append("file", blob, "audio.webm");

      try {
        const res = await fetch(`${API}/transcribe`, {
          method:  "POST",
          headers: { "Authorization": `Bearer ${getToken()}` },
          body:    formData
        });

        if (!res.ok) {
          if (hintId) setVoiceHint(hintId, `⚠ Server error ${res.status}`, "error");
          return;
        }

        const data = await res.json();
        const text = data.text?.trim();

        if (!text) {
          if (hintId) setVoiceHint(hintId, "⚠ Nothing heard — speak louder", "error");
          return;
        }

        if (mode === "form")      handleFormVoice(text);
        else if (mode === "chat") handleChatVoice(text);
        else                      handleLegacyTaskVoice(text.toLowerCase());

      } catch (err) {
        if (hintId) setVoiceHint(hintId, "⚠ " + err.message, "error");
      }
    };

    mediaRecorder.onerror = () => {
      isRecording = false;
      if (micBtnId) setMicState(micBtnId, false);
    };

    mediaRecorder.start(1000);

  } catch (err) {
    isRecording = false;
    if (micBtnId) setMicState(micBtnId, false);
    if (err.name === "NotAllowedError") {
      showToast("Microphone permission denied", "error");
    } else {
      showToast("Mic error: " + err.message, "error");
    }
  }
}

window.startFormVoice = function() { startWhisperVoice("form", "formMicBtn", "formVoiceHint"); };
window.startChatVoice = function() { startWhisperVoice("chat", "chatMicBtn", "chatVoiceHint"); };
window.startVoice     = function() { startWhisperVoice("task", "formMicBtn", "formVoiceHint"); };

function setMicState(btnId, active) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  if (active) {
    btn.classList.add("mic-active");
    btn.title = "Recording… click to stop";
  } else {
    btn.classList.remove("mic-active");
    btn.title = btn.dataset.idleTitle || "Voice input";
  }
}

function setVoiceHint(elId, msg, type) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.innerText = msg;
  el.className = "voice-hint " + (type || "");
  if (type !== "listening" && type !== "parsing") {
    setTimeout(() => { el.innerText = ""; el.className = "voice-hint"; }, 3500);
  }
}

// =========================
// VOICE — FORM HANDLER
// =========================
async function handleFormVoice(text) {
  setVoiceHint("formVoiceHint", `Heard: "${text}" — parsing…`, "parsing");

  let parsed;
  try {
    const res = await apiFetch(`${API}/parse-task`, {
      method: "POST",
      body:   JSON.stringify({ text })
    });
    if (res.ok) parsed = await res.json();
    else throw new Error("parse failed");
  } catch {
    parsed = {
      title:    text.replace(/^(add task|add a task|create task|new task|remind me to)\s*/i, "").trim(),
      deadline: null,
      priority: null
    };
  }

  if (!parsed || !parsed.title) {
    setVoiceHint("formVoiceHint", "Could not understand. Try again.", "error");
    return;
  }

  const titleEl = document.getElementById("title");
  if (titleEl) { titleEl.value = parsed.title; titleEl.dispatchEvent(new Event("input")); }

  const deadlineEl = document.getElementById("deadline");
  const deadlineKeywords = /today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d+\s*(am|pm|hour|day|week|minute)|\d{1,2}[:/]\d{2}/i;

  if (deadlineEl && deadlineKeywords.test(text)) {
    const deadlineIso = parsed.deadline || parseDeadline(text);
    if (deadlineIso) {
      const localStr = isoToDatetimeLocal(deadlineIso);
      if (localStr) { deadlineEl.value = localStr; deadlineEl.dispatchEvent(new Event("input")); }
    }
  }

  const priorityEl = document.getElementById("priority");
  const priorityKeywords = /\b(urgent|asap|critical|high|medium|normal|low|no rush|whenever)\b/i;
  if (priorityEl && priorityKeywords.test(text)) {
    priorityEl.value = /\b(urgent|asap|critical|high)\b/i.test(text) ? "high"
                     : /\b(low|no rush|whenever)\b/i.test(text)      ? "low"
                     : "medium";
  }

  validateForm();


  const filled  = ["title"];
  if (deadlineEl && deadlineEl.value && deadlineKeywords.test(text)) filled.push("deadline");
  if (priorityEl && priorityKeywords.test(text)) filled.push("priority");
  const missing = [];
  if (!filled.includes("deadline")) missing.push("deadline");
  if (!filled.includes("priority")) missing.push("priority");

  const addBtn = document.getElementById("addBtn");
  if (addBtn && !addBtn.disabled) {
    setVoiceHint("formVoiceHint", `✓ Adding: "${parsed.title}"…`, "success");
    setTimeout(() => addTask(), 500);
  } else {
    const hintMsg = missing.length
      ? `✓ Filled: ${filled.join(", ")} — set ${missing.join(" & ")} manually`
      : `✓ All filled: "${parsed.title}"`;
    setVoiceHint("formVoiceHint", hintMsg, "success");
  }
}

// =========================
// VOICE — CHAT HANDLER
// =========================
function handleChatVoice(text) {
  const input = document.getElementById("chat-input") ||
                document.querySelector(".chat-input-row input");
  if (input) {
    input.value = text;
    input.dispatchEvent(new Event("input"));
    // Try known send functions, then fall back to Enter key
    if (typeof sendChat === "function")            sendChat();
    else if (typeof sendChatMessage === "function") sendChatMessage();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  }
  setVoiceHint("chatVoiceHint", `✓ Sent: "${text}"`, "success");
}

// =========================
// VOICE — LEGACY TASK HANDLER
// =========================
function handleLegacyTaskVoice(text) {
  // Normalise and forward to form handler
  handleFormVoice(text);
}

// =========================
// FOCUS MODE
// =========================
const FOCUS_CIRCUMFERENCE = 2 * Math.PI * 100;
let focusTimerInterval = null, focusSecondsLeft = 0, focusTotalSeconds = 0;
let focusIsRunning = false, focusCurrentMode = "focus";
let focusCompletedPoms = 0, focusSessionsToday = 0, focusSessionStreak = 0, focusSelectedTask = null;

async function focusLoadTasks() {
  try {
    const res    = await apiFetch(`${API}/tasks`);
    const tasks  = await res.json();
    const picker = document.getElementById("focusTaskPicker");
    if (!picker) return;
    while (picker.options.length > 1) picker.remove(1);
    const pending = tasks.filter(t => t.status !== "completed");
    if (!pending.length) { picker.add(new Option("No pending tasks","")); return; }
    pending.forEach(t => {
      const icon = t.priority==="high"?"🔴":t.priority==="low"?"🟢":"🟡";
      const opt  = new Option(`${icon} ${t.title}`, t.id);
      opt.dataset.priority = t.priority; opt.dataset.deadline = t.deadline||""; opt.dataset.title = t.title;
      picker.add(opt);
    });
  } catch {}
}

function onFocusTaskPick() {
  const picker  = document.getElementById("focusTaskPicker");
  const opt     = picker.options[picker.selectedIndex];
  const preview = document.getElementById("focusTaskPreview");
  if (!picker.value) {
    focusSelectedTask = null;
    preview.classList.remove("show");
    document.getElementById("focusTaskLabel").innerText = "No task selected";
    return;
  }
  focusSelectedTask = { id:picker.value, title:opt.dataset.title, priority:opt.dataset.priority, deadline:opt.dataset.deadline };
  preview.classList.add("show");
  preview.innerHTML = `Focusing on: <strong>${escHtml(focusSelectedTask.title)}</strong>` + (focusSelectedTask.deadline ? ` · Due <strong>${focusFormatDate(focusSelectedTask.deadline)}</strong>` : "");
  document.getElementById("focusTaskLabel").innerText = focusSelectedTask.title;
}

function onFocusSettingChange() { if (!focusIsRunning) focusApplySettings(); }
function focusApplySettings() {
  const mins = focusGetMins(focusCurrentMode);
  focusSecondsLeft = focusTotalSeconds = mins * 60;
  focusUpdateDisplay();
  focusUpdateRing(1);
}
function focusGetMins(mode) {
  if (mode==="focus")       return parseInt(document.getElementById("focusMin")?.value)  || 25;
  if (mode==="short-break") return parseInt(document.getElementById("shortMin")?.value) || 5;
  if (mode==="long-break")  return parseInt(document.getElementById("longMin")?.value)  || 15;
  return 25;
}
function focusSwitchMode(mode) {
  if (focusIsRunning) focusStop();
  focusCurrentMode = mode;
  document.querySelectorAll(".focus-mode-tab").forEach(b => b.classList.remove("active"));
  document.getElementById("ftab-"+mode)?.classList.add("active");
  const ring = document.getElementById("focusRingProgress");
  if (ring) ring.className = "focus-ring-progress" + (mode !== "focus" ? " " + mode : "");
  const labels = {"focus":"FOCUS","short-break":"SHORT BREAK","long-break":"LONG BREAK"};
  const ml = document.getElementById("focusModeLabel"); if (ml) ml.innerText = labels[mode];
  focusApplySettings(); focusHideSummary();
}
function focusToggle() { focusIsRunning ? focusStop() : focusStart(); }
function focusStart() {
  document.getElementById("focusRingProgress")?.classList.add("running");
  
  if (focusSecondsLeft <= 0) focusApplySettings();
  focusIsRunning = true;
  const sb = document.getElementById("focusStartBtn"); if (sb) sb.innerText = "Pause";
  focusUpdateDots();
  focusTimerInterval = setInterval(() => {
    focusSecondsLeft--; focusUpdateDisplay(); focusUpdateRing(focusSecondsLeft/focusTotalSeconds);
    if (focusSecondsLeft <= 0) focusOnEnd();
  }, 1000);
}
function focusStop() {
  clearInterval(focusTimerInterval); focusTimerInterval = null; focusIsRunning = false;
  const sb = document.getElementById("focusStartBtn"); if (sb) sb.innerText = "Resume";
}
function focusReset() {
  focusStop(); focusApplySettings();
  const sb = document.getElementById("focusStartBtn"); if (sb) sb.innerText = "Start";
  focusHideSummary(); focusUpdateDots();
}
function focusSkip() { focusStop(); focusOnEnd(true); }
function focusOnEnd(skipped=false) {
  clearInterval(focusTimerInterval); focusTimerInterval = null; focusIsRunning = false;
  const sb = document.getElementById("focusStartBtn"); if (sb) sb.innerText = "Start";
  if (focusCurrentMode === "focus") {
    if (!skipped) {
      focusCompletedPoms++; focusSessionsToday++; focusSessionStreak++;
      const fst = document.getElementById("focusSessionsToday"); if (fst) fst.innerText = focusSessionsToday;
      focusUpdateDots();
      focusAddHistory("focus", focusSelectedTask ? focusSelectedTask.title : "Free focus", focusGetMins("focus"));
      focusPlayDing(); focusShowSummary();
    }
  } else {
    focusAddHistory(focusCurrentMode, "Break", focusGetMins(focusCurrentMode));
    focusPlayDing();
    focusSwitchMode("focus");
  }
}
function focusUpdateDisplay() {
  const m = String(Math.floor(focusSecondsLeft/60)).padStart(2,"0");
  const s = String(focusSecondsLeft%60).padStart(2,"0");
  const el = document.getElementById("focusTimerDisplay"); if (el) el.innerText = `${m}:${s}`;
  const ap = document.querySelector(".page.active"); if (ap && ap.id === "page-focus") document.title = `${m}:${s} — Nova Focus`;
}
function focusUpdateRing(fraction) {
  const offset = FOCUS_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, fraction)));
  const el = document.getElementById("focusRingProgress"); if (el) el.style.strokeDashoffset = offset;
}
function focusUpdateDots() {
  const pos = focusCompletedPoms % 4;
  for (let i = 0; i < 4; i++) {
    const dot = document.getElementById("fd"+i); if (!dot) continue;
    dot.className = "focus-dot";
    if (i < pos) dot.classList.add("done");
    if (i === pos && focusIsRunning && focusCurrentMode === "focus") dot.classList.add("active");
  }
}
function focusShowSummary() {
  const card = document.getElementById("focusSummaryCard"); if (!card) return; card.style.display = "block";
  const fm  = document.getElementById("focusStatMins");     if (fm)  fm.innerText  = focusGetMins("focus");
  const fs  = document.getElementById("focusStatSessions"); if (fs)  fs.innerText  = focusSessionsToday;
  const fsr = document.getElementById("focusStatStreak");   if (fsr) fsr.innerText = focusSessionStreak;
  const fsb = document.getElementById("focusSummarySub");   if (fsb) fsb.innerText = focusSelectedTask ? `"${focusSelectedTask.title}" — well done!` : "Great focus session!";
}
function focusHideSummary()    { const c = document.getElementById("focusSummaryCard"); if (c) c.style.display = "none"; }
function focusDismissSummary() { focusHideSummary(); focusSwitchMode("focus"); }
function focusStartBreak()     { focusHideSummary(); focusSwitchMode((focusCompletedPoms%4===0)?"long-break":"short-break"); focusStart(); }
function focusAddHistory(type, title, mins) {
  const list = document.getElementById("focusHistoryList"); if (!list) return;
  const empty = list.querySelector(".empty"); if (empty) empty.remove();
  const now = new Date(), item = document.createElement("div"); item.className = "focus-history-item";
  item.innerHTML = `<div class="focus-history-dot ${type==='focus'?'focus':'break'}"></div><div class="focus-history-title">${escHtml(title)}</div><div class="focus-history-time">${mins}min · ${now.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</div>`;
  list.prepend(item);
}
function focusPlayDing() {
  try {
    const ctx = new(window.AudioContext||window.webkitAudioContext)();
    const play = (freq,start,dur) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = "sine"; osc.frequency.setValueAtTime(freq, ctx.currentTime+start);
      gain.gain.setValueAtTime(0.35, ctx.currentTime+start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime+start+dur);
      osc.start(ctx.currentTime+start); osc.stop(ctx.currentTime+start+dur);
    };
    play(523,0,0.4); play(659,0.18,0.4); play(784,0.36,0.6);
  } catch {}
}
function focusFormatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, {month:"short",day:"numeric"});
}

// =========================
// DAY SESSION MANAGEMENT
// =========================
const DAY_SESSION_KEY = "nova_current_day_session";

function todayKey()       { return new Date().toISOString().split('T')[0]; }
function getDaySession()  { const s = localStorage.getItem(DAY_SESSION_KEY); return s ? JSON.parse(s) : null; }
function saveDaySession(session) { localStorage.setItem(DAY_SESSION_KEY, JSON.stringify(session)); }
function isDayActive()    { const s = getDaySession(); return s && s.date === todayKey() && s.started && !s.ended; }

function updateDaySessionBadge() {
  const btn = document.getElementById("day-session-btn");
  if (!btn) return;
  if (isDayActive()) {
    btn.innerHTML = '🌙 End My Day';
    btn.className = "btn btn-ghost day-session-btn-end";
    btn.onclick   = endMyDay;
  } else {
    btn.innerHTML = '☀️ Start My Day';
    btn.className = "btn btn-primary day-session-btn-start";
    btn.onclick   = startMyDay;
  }
}

window.startMyDay = function() {
  const existing = getDaySession();
  if (existing && existing.date === todayKey() && existing.started && !existing.ended) {
    showGlobalToast("Day already started! Opening brief...", "info");
    setTimeout(() => window.location.href = "brief.html", 600);
    return;
  }
  saveDaySession({ date: todayKey(), startedAt: new Date().toISOString(), started: true, ended: false });
  updateDaySessionBadge();
  showGlobalToast("Day started! Opening Daily Brief...", "success");
  setTimeout(() => { window.location.href = "brief.html"; }, 800);
};

window.endMyDay = function() {
  if (!isDayActive()) { showGlobalToast("No active day session found.", "info"); return; }
  showGlobalToast("Opening Evening Reflection...", "success");
  setTimeout(() => { showPage('evening'); }, 700);
};

function finalizeDaySession() {
  const session = getDaySession();
  if (!session) return;
  const now       = new Date();
  const tasks     = allTasks || [];
  const completed = tasks.filter(t => t.status === "completed");
  const pending   = tasks.filter(t => t.status !== "completed");
  const overdue   = pending.filter(t => t.deadline && new Date(t.deadline) < now);
  const total     = tasks.length;
  const pct       = total ? Math.round((completed.length / total) * 100) : 0;
  const noOverdueBonus    = overdue.length === 0 ? 30 : Math.max(0, 30 - overdue.length * 10);
  const volumeBonus       = Math.min(20, completed.length * 4);
  const productivityScore = Math.min(100, Math.round(pct * 0.5 + noOverdueBonus + volumeBonus));
  session.ended = true; session.endedAt = now.toISOString();
  saveDaySession(session);
  saveTrend({ date: todayKey(), score: productivityScore, completed: completed.length, pending: pending.length, overdue: overdue.length, mood: (typeof eveSelectedMood !== 'undefined' ? eveSelectedMood : null) || "neutral", startedAt: session.startedAt, endedAt: session.endedAt });
  updateDaySessionBadge();
  showGlobalToast("Day closed. Rest well 🌙", "success");
}

// =========================
// TREND TRACKING
// =========================
function saveTrend(entry) {
  const trends   = JSON.parse(localStorage.getItem(TRENDS_KEY) || "[]");
  const filtered = trends.filter(t => t.date !== entry.date);
  filtered.push(entry);
  filtered.sort((a,b) => new Date(a.date) - new Date(b.date));
  if (filtered.length > 30) filtered.splice(0, filtered.length - 30);
  localStorage.setItem(TRENDS_KEY, JSON.stringify(filtered));
}

function getTrends() { return JSON.parse(localStorage.getItem(TRENDS_KEY) || "[]"); }

function getTrendSummary() {
  const trends = getTrends(), last7 = trends.slice(-7);
  if (!last7.length) return null;
  return {
    avgScore:     Math.round(last7.reduce((s,t) => s + t.score, 0) / last7.length),
    avgCompleted: Math.round(last7.reduce((s,t) => s + t.completed, 0) / last7.length),
    totalDays:    trends.length,
    streak:       calcStreakFromTrends(trends),
    moodHistory:  last7.map(t => ({ date: t.date, mood: t.mood }))
  };
}

function renderTrendDashboard() {
  const trend = getTrendSummary();
  if (!trend) return;
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set("trend-score",     trend.avgScore);
  set("trend-streak",    trend.streak);
  set("trend-completed", trend.avgCompleted);
}

function calcStreakFromTrends(trends) {
  let streak = 0;
  const sorted = [...trends].sort((a,b) => new Date(b.date) - new Date(a.date));
  for (const t of sorted) {
    const diff = Math.round((new Date(todayKey()) - new Date(t.date)) / 86400000);
    if (diff === streak) streak++;
    else break;
  }
  return streak;
}

// =========================
// GLOBAL TOAST
// =========================
function showGlobalToast(msg, type="info") {
  const existing = document.getElementById("nova-global-toast");
  if (existing) existing.remove();
  const colors = { success:"#38d9a9", info:"#4f8ef7", error:"#ff6b6b" };
  const toast = document.createElement("div");
  toast.id = "nova-global-toast";
  toast.style.cssText = `position:fixed;bottom:28px;left:50%;transform:translateX(-50%) translateY(20px);background:#0e1420;border:1px solid ${colors[type]||colors.info}40;border-radius:12px;padding:12px 24px;font-size:13px;color:#e8edf5;z-index:9999;box-shadow:0 8px 32px rgba(0,0,0,0.4);opacity:0;transition:all 0.3s ease;font-family:'DM Sans',sans-serif;white-space:nowrap`;
  toast.textContent = msg;
  document.body.appendChild(toast);
  requestAnimationFrame(() => requestAnimationFrame(() => { toast.style.opacity="1"; toast.style.transform="translateX(-50%) translateY(0)"; }));
  setTimeout(() => { toast.style.opacity="0"; toast.style.transform="translateX(-50%) translateY(20px)"; setTimeout(()=>toast.remove(),300); }, 3000);
}

// =========================
// TOAST
// =========================
function showToast(msg, type = "success") {
  const existing = document.querySelectorAll(".toast");
  const offset   = existing.length * 60;
  const t        = document.createElement("div");
  t.className    = `toast toast-${type}`;
  t.style.bottom = `${30 + offset}px`;
  const icons    = { success:"✓", error:"✕", info:"ℹ", warning:"⚠" };
  t.innerHTML    = `<span style="font-size:16px">${icons[type] || "✓"}</span><span>${msg}</span>`;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("show"), 10);
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 2800);
}

// =========================
// BRIEF TOAST TIMER
// =========================
let briefToastShownToday = null;

function startBriefTimer() { checkBriefTime(); setInterval(checkBriefTime, 60000); }
function checkBriefTime() {
  const now = new Date(), todayStr = now.toDateString();
  if (now.getHours() === 10 && now.getMinutes() === 0 && briefToastShownToday !== todayStr && !isDayActive()) {
    briefToastShownToday = todayStr; showBriefToast();
  }
}
function showBriefToast() {
  const existing = document.getElementById("brief-toast"); if (existing) existing.remove();
  const toast = document.createElement("div"); toast.id = "brief-toast";
  toast.innerHTML = `<div id="brief-toast-inner"><div id="brief-toast-icon">☀️</div><div id="brief-toast-body"><div id="brief-toast-title">Good morning!</div><div id="brief-toast-sub">Ready to start your day?</div></div><div id="brief-toast-actions"><button id="brief-toast-open" onclick="startMyDay()">Start My Day</button><button id="brief-toast-close" onclick="dismissBriefToast()">✕</button></div></div><div id="brief-toast-bar"></div>`;
  document.body.appendChild(toast);
  requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add("brief-toast-show")));
  setTimeout(dismissBriefToast, 8000);
}
function dismissBriefToast() {
  const toast = document.getElementById("brief-toast"); if (!toast) return;
  toast.classList.remove("brief-toast-show"); toast.classList.add("brief-toast-hide");
  setTimeout(() => toast.remove(), 400);
}

// =========================
// EVENING REFLECTION
// =========================
let eveSelectedMood = null;

const EVE_MOOD_PROMPTS = {
  exhausted: ["Rest is productive too. What one thing still made today worth it?","You gave a lot today. What can you let go of before tomorrow?","Even on hard days, something small went right. What was it?"],
  drained:   ["Drained days teach us our limits. What boundary do you need tomorrow?","What consumed the most energy today — and was it worth it?","Give yourself credit. What did you push through despite feeling low?"],
  neutral:   ["Steady days are underrated. What quiet win deserves acknowledgment?","What would have made today feel more meaningful?","Neutral isn't bad — it's stable. What will you build on tomorrow?"],
  content:   ["Content days are golden. What made the difference today?","You're in a good place. What habit or decision got you here?","Contentment is a foundation. What will you protect going into tomorrow?"],
  great:     ["What made today great? Name the exact thing so you can repeat it.","Ride this energy into tomorrow — what's the one priority to carry forward?","Great days happen for reasons. What was the biggest contributor?"]
};
const eveMoodPromptIdx = { exhausted:-1, drained:-1, neutral:-1, content:-1, great:-1 };

function getEveMoodPrompt(mood) {
  const prompts = EVE_MOOD_PROMPTS[mood] || EVE_MOOD_PROMPTS.neutral;
  let idx;
  do { idx = Math.floor(Math.random() * prompts.length); }
  while (idx === eveMoodPromptIdx[mood] && prompts.length > 1);
  eveMoodPromptIdx[mood] = idx;
  return prompts[idx];
}

window.eveSelectMood = function(btn) {
  document.querySelectorAll('.eve-mood-btn').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  eveSelectedMood = btn.dataset.mood;
  const quoteEl = document.getElementById("eve-mood-quote");
  if (!quoteEl) return;
  const prompt = getEveMoodPrompt(eveSelectedMood);
  quoteEl.style.opacity = "0";
  quoteEl.style.transform = "translateY(6px)";
  setTimeout(() => {
    quoteEl.textContent = prompt;
    quoteEl.style.opacity = "1";
    quoteEl.style.transform = "translateY(0)";
  }, 220);
};

// =========================
// WEATHER
// =========================
function getUserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error("Geolocation not supported")); return; }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      err => reject(new Error("Location denied: " + err.message)),
      { timeout: 8000, maximumAge: 300000 }
    );
  });
}

function getWeatherIcon(condition) {
  const c = (condition || "").toLowerCase();
  if (c.includes("thunder") || c.includes("storm")) return "⛈️";
  if (c.includes("drizzle"))                         return "🌦️";
  if (c.includes("rain"))                            return "🌧️";
  if (c.includes("snow"))                            return "❄️";
  if (c.includes("mist") || c.includes("fog") || c.includes("haze")) return "🌫️";
  if (c.includes("cloud"))                           return "☁️";
  if (c.includes("clear")) { const hour = new Date().getHours(); return hour >= 6 && hour < 20 ? "☀️" : "🌙"; }
  return "🌡️";
}
function getWindLabel(speed) {
  if (speed < 1)  return "Calm";
  if (speed < 6)  return "Light breeze";
  if (speed < 12) return "Moderate wind";
  if (speed < 20) return "Strong wind";
  return "Very strong wind";
}
function getHumidityLabel(h) {
  if (h < 30) return "Dry";
  if (h < 60) return "Comfortable";
  if (h < 80) return "Humid";
  return "Very humid";
}

async function loadEveningWeather() {
  const chip = document.querySelector(".eve-weather-chip");
  if (!chip) return;
  chip.innerHTML = `<div style="font-size:36px;line-height:1;margin-bottom:4px;opacity:.4">🌡️</div><div class="eve-weather-temp" style="opacity:.4">—°</div><div class="eve-weather-city" style="font-size:11px;opacity:.4">Locating...</div>`;

  try {
    const coords = await getUserLocation();
    const res    = await fetch(`${API}/weather/coords?lat=${coords.latitude}&lon=${coords.longitude}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const icon       = getWeatherIcon(data.condition);
    const windLabel  = getWindLabel(data.wind);
    const humidLabel = getHumidityLabel(data.humidity);
    const tempMin    = Math.round(data.temp_min ?? data.temp);
    const tempMax    = Math.round(data.temp_max ?? data.temp);
    const description = data.description ? data.description.charAt(0).toUpperCase() + data.description.slice(1) : data.condition;

    chip.innerHTML = `
      <div style="font-size:44px;line-height:1;margin-bottom:6px">${icon}</div>
      <div class="eve-weather-temp">${Math.round(data.temp)}°C</div>
      <div class="eve-weather-city">${data.city}${data.country ? ', ' + data.country : ''}</div>
      <div style="font-size:12px;color:#93afd4;margin-top:4px;font-weight:500">${description}</div>
      <div style="margin-top:10px;display:flex;flex-direction:column;gap:5px;width:100%">
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>Feels like</span><span style="color:#c5d9f5;font-weight:600">${Math.round(data.feels_like)}°C</span></div>
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>High / Low</span><span style="color:#c5d9f5;font-weight:600">${tempMax}° / ${tempMin}°</span></div>
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>Humidity</span><span style="color:#c5d9f5;font-weight:600">${data.humidity}% · ${humidLabel}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>Wind</span><span style="color:#c5d9f5;font-weight:600">${data.wind} m/s · ${windLabel}</span></div>
      </div>`;
  } catch (err) {
    try {
      const res  = await fetch(`${API}/weather?city=Lahore`);
      const data = await res.json();
      const icon = getWeatherIcon(data.icon || data.condition);
      chip.innerHTML = `
        <div style="font-size:44px;line-height:1;margin-bottom:6px">${icon}</div>
        <div class="eve-weather-temp">${Math.round(data.temp)}°C</div>
        <div class="eve-weather-city">${data.city}</div>
        <div style="font-size:11px;color:#93afd4;margin-top:4px">${data.description || data.condition}</div>
        <div style="margin-top:10px;display:flex;flex-direction:column;gap:5px;width:100%">
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>Feels like</span><span style="color:#c5d9f5;font-weight:600">${Math.round(data.feels_like)}°C</span></div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>Humidity</span><span style="color:#c5d9f5;font-weight:600">${data.humidity}%</span></div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#7a96bc"><span>Wind</span><span style="color:#c5d9f5;font-weight:600">${data.wind} m/s</span></div>
        </div>
        <div style="font-size:10px;color:#4f6a8a;margin-top:8px">📍 Using default city</div>`;
    } catch {
      chip.innerHTML = `<div style="font-size:44px;line-height:1;margin-bottom:6px">🌙</div><div class="eve-weather-temp">—°</div><div class="eve-weather-city">Unavailable</div><div style="font-size:10px;color:#4f6a8a;margin-top:6px">Allow location to<br>see weather</div>`;
    }
  }
}

// =========================
// EVENING — TASK SUMMARIES
// =========================
function eveRenderSummary(tasks) {
  const now          = new Date();
  const eveTodayStr  = now.toISOString().slice(0, 10);
  // Use all completed tasks if completed_at is unavailable on some backends
  const eveCompleted = tasks.filter(t =>
    t.status === "completed" &&
    (!t.completed_at || t.completed_at.slice(0,10) === eveTodayStr)
  );
  const evePending   = tasks.filter(t => t.status !== "completed");
  const eveOverdue   = evePending.filter(t => t.deadline && new Date(t.deadline) < now);
  const total        = tasks.length;
  const pct          = total ? Math.round((eveCompleted.length / total) * 100) : 0;

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set("eve-completed", eveCompleted.length);
  set("eve-pending",   evePending.length);
  set("eve-overdue",   eveOverdue.length);
  set("eve-pct",       pct + "%");

  const barLabel = document.getElementById("eve-pct-bar");
  if (barLabel) barLabel.textContent = pct + "%";
  const pf = document.getElementById("eve-progress-fill");
  if (pf) setTimeout(() => { pf.style.width = pct + "%"; }, 120);

  const listEl = document.getElementById("eve-done-tasks");
  if (!listEl) return;
  if (!eveCompleted.length) { listEl.innerHTML = `<div class="empty">No completed tasks yet today.</div>`; return; }
  listEl.innerHTML = [...eveCompleted].reverse().slice(0,5).map(t => `
    <div class="eve-done-task-item">
      <div class="eve-done-check">✓</div>
      <span>${escHtml(t.title || "Untitled")}</span>
      <span class="priority-pill ${t.priority||'medium'}" style="margin-left:auto;font-size:0.68rem">${t.priority||"medium"}</span>
    </div>`).join("");
}

function eveRenderTomorrowTasks(tasks) {
  const evePending    = tasks.filter(t => t.status !== "completed");
  const priorityOrder = { high:0, medium:1, low:2 };
  const sorted        = [...evePending].sort(
    (a,b) => (priorityOrder[a.priority]||1) - (priorityOrder[b.priority]||1)
          || (a.deadline||"9999").localeCompare(b.deadline||"9999")
  );
  const select = document.getElementById("eve-tomorrow-select");
  if (select) {
    select.innerHTML = `<option value="">— Select your top task for tomorrow —</option>`;
    sorted.forEach(task => {
      const icon = task.priority === "high" ? "🔴" : task.priority === "low" ? "🟢" : "🟡";
      const opt  = document.createElement("option");
      opt.value = task.title; opt.textContent = `${icon} ${task.title}`;
      select.appendChild(opt);
    });
    select.onchange = () => {
      const m = document.getElementById("eve-tomorrow-manual");
      if (m && select.value) m.value = select.value;
    };
  }
  if (sorted.length) {
    const box  = document.getElementById("eve-ai-priority");
    const task = document.getElementById("eve-ai-priority-task");
    if (box && task) { task.textContent = sorted[0].title; box.style.display = "block"; }
  }
}

// =========================
// EVENING — STORAGE
// =========================
function eveGetTodayKey() { return new Date().toISOString().split("T")[0]; }

function eveSaveInsight(text) {
  const insights = JSON.parse(localStorage.getItem("nova-evening-insights") || "{}");
  insights[eveGetTodayKey()] = { text, mood: eveSelectedMood, savedAt: new Date().toISOString() };
  localStorage.setItem("nova-evening-insights", JSON.stringify(insights));
}

function eveGetSavedInsight() {
  const insights = JSON.parse(localStorage.getItem("nova-evening-insights") || "{}");
  const entry    = insights[eveGetTodayKey()];
  return entry ? entry.text : null;
}

function eveUpdateGratStreak() {
  const log = JSON.parse(localStorage.getItem("nova-grat-log") || "{}");
  let streak = 0, checkDay = new Date();
  for (let i = 0; i < 365; i++) {
    if (log[checkDay.toDateString()]) { streak++; checkDay.setDate(checkDay.getDate() - 1); }
    else break;
  }
  const el = document.getElementById("eve-grat-streak");
  if (el) el.textContent = streak;
}

function eveRestoreFromStorage() {
  const today  = new Date().toDateString();
  const allRef = JSON.parse(localStorage.getItem("nova-reflections") || "{}");
  const saved  = allRef[today];
  if (saved) {
    const sv = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
    sv("eve-went-well",      saved.wentWell);
    sv("eve-improve",        saved.improve);
    sv("eve-learned",        saved.learned);
    sv("eve-intention-word", saved.intention);
    sv("eve-tomorrow-manual",saved.tomorrowTask || saved.intention || "");
    sv("eve-start-time",     saved.startTime);
    if (saved.mood) {
      const btn = document.querySelector(`.eve-mood-btn[data-mood="${saved.mood}"]`);
      if (btn) window.eveSelectMood(btn);
    }
  }
  const gratLog   = JSON.parse(localStorage.getItem("nova-grat-log") || "{}");
  const savedGrat = gratLog[today];
  if (savedGrat) {
    const sv = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
    sv("eve-grat-1", savedGrat.g1);
    sv("eve-grat-2", savedGrat.g2);
    sv("eve-grat-3", savedGrat.g3);
  }
}

// =========================
// EVENING — NOVA AI INSIGHT
// =========================
window.generateEveningInsight = async function(forceRegen = false) {
  const el = document.getElementById("eve-insight");
  if (!el) return;

  // only use cache if not forcing a regen
  if (!forceRegen) {
    const saved = eveGetSavedInsight();
    if (saved) { el.textContent = saved; return; }
  }

  el.textContent = "✦ Nova is reflecting on your day...";
  try {
    const tasks     = allTasks || [];
    const completed = tasks.filter(t => t.status === "completed").length;
    const total     = tasks.length;
    const pending   = tasks.filter(t => t.status !== "completed").length;
    const overdue   = tasks.filter(t => t.status !== "completed" && t.deadline && new Date(t.deadline) < new Date()).length;
    const mood      = eveSelectedMood || "not specified";
    const wentWell  = document.getElementById("eve-went-well")?.value || "";
    const learned   = document.getElementById("eve-learned")?.value || "";
    const prompt    = `You are Nova. The user just finished their day. Task stats: ${completed}/${total} completed, ${pending} pending, ${overdue} overdue. Mood: ${mood}. ${wentWell ? "What went well: " + wentWell + "." : ""} ${learned ? "What they learned: " + learned + "." : ""} Write a warm, encouraging evening reflection in 2-3 sentences personalised to their actual day. End with one specific actionable suggestion for tomorrow.`;

    const res = await apiFetch(`${API}/chat-stream`, {
      method: "POST",
      body: JSON.stringify({ message: prompt })
    });
    if (!res.ok || !res.body) throw new Error("No response");

    el.textContent = "";
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let text = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      el.textContent = text;
    }
    if (text.trim()) eveSaveInsight(text);
    else el.textContent = "You're building consistency. Every reflection brings you closer to your goals.";
  } catch {
    const fallback = "You showed up today — that matters. Review what's pending, pick your top task for tomorrow, and rest well.";
    el.textContent = fallback;
    eveSaveInsight(fallback);
  }
};

window.regenInsight = function() {
  const insights = JSON.parse(localStorage.getItem("nova-evening-insights") || "{}");
  delete insights[eveGetTodayKey()];
  localStorage.setItem("nova-evening-insights", JSON.stringify(insights));
  window.generateEveningInsight(true); // force regen
};
// =========================
// LOAD EVENING PAGE
// =========================
async function loadEvening() {
  loadEveningWeather();
  const now    = new Date();
  const hour   = now.getHours();
  const dateEl = document.getElementById("eve-datetime");
  if (dateEl) {
    dateEl.textContent = now.toLocaleDateString(undefined, { weekday:"long", month:"long", day:"numeric" }) + " · " + now.toLocaleTimeString([], { hour:"2-digit", minute:"2-digit" });
  }
  const greetEl = document.getElementById("eve-greeting");
  if (greetEl) {
    greetEl.textContent = hour < 12 ? "Good morning ✦" : hour < 17 ? "Good afternoon ✦" : hour < 20 ? "Good evening ✦" : "Good night ✦";
  }

  eveRestoreFromStorage();
  eveUpdateGratStreak();

  try {
    const res = await apiFetch(`${API}/tasks`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const tasks = await res.json();
    allTasks = tasks;
    eveRenderSummary(tasks);
    eveRenderTomorrowTasks(tasks);
  } catch (e) {
    ["eve-completed","eve-pending","eve-overdue","eve-pct"].forEach(id => {
      const el = document.getElementById(id); if (el) el.textContent = "—";
    });
    const done = document.getElementById("eve-done-tasks");
    const sel  = document.getElementById("eve-tomorrow-select");
    if (done) done.innerHTML = `<div class="empty">⚠ Cannot connect: ${e.message}</div>`;
    if (sel)  sel.innerHTML  = `<option value="">⚠ Cannot load tasks</option>`;
  }

  const insightEl    = document.getElementById("eve-insight");
  const savedInsight = eveGetSavedInsight();
  if (insightEl && savedInsight) insightEl.textContent = savedInsight;
}

// =========================
// SAVE REFLECTION
// =========================
window.saveReflection = async function() {
  const today = new Date().toDateString();
  const g1 = document.getElementById("eve-grat-1")?.value.trim() || "";
  const g2 = document.getElementById("eve-grat-2")?.value.trim() || "";
  const g3 = document.getElementById("eve-grat-3")?.value.trim() || "";

  if (g1 || g2 || g3) {
    const gratLog  = JSON.parse(localStorage.getItem("nova-grat-log") || "{}");
    gratLog[today] = { g1, g2, g3, time: new Date().toLocaleTimeString() };
    localStorage.setItem("nova-grat-log", JSON.stringify(gratLog));
    eveUpdateGratStreak();
  }

  const tomorrowTask =
    document.getElementById("eve-tomorrow-select")?.value.trim() ||
    document.getElementById("eve-tomorrow-manual")?.value.trim() || "";

  const reflection = {
    date:        today,
    mood:        eveSelectedMood,
    wentWell:    document.getElementById("eve-went-well")?.value.trim()      || "",
    improve:     document.getElementById("eve-improve")?.value.trim()         || "",
    learned:     document.getElementById("eve-learned")?.value.trim()         || "",
    gratitude:   { g1, g2, g3 },
    tomorrowTask,
    intention:   document.getElementById("eve-intention-word")?.value.trim()  || "",
    startTime:   document.getElementById("eve-start-time")?.value             || "",
    savedAt:     new Date().toISOString(),
  };

  const allRef  = JSON.parse(localStorage.getItem("nova-reflections") || "{}");
  allRef[today] = reflection;
  localStorage.setItem("nova-reflections", JSON.stringify(allRef));

  try {
    await apiFetch(`${API}/reflection`, {
      method: "POST",
      body: JSON.stringify({
        mood:            eveSelectedMood,
        what_happened:   reflection.wentWell,
        accomplishments: reflection.improve,
        struggles:       reflection.learned,
        feelings:        "",
        gratitude:       JSON.stringify({ g1, g2, g3 }),
        tomorrow_intent: tomorrowTask || reflection.intention,
        reflection_day:  today,
      })
    });
  } catch {}

  if (typeof finalizeDaySession === "function") finalizeDaySession();

  const toast = document.getElementById("eve-save-toast");
  if (toast) {
    toast.style.display = "block";
    setTimeout(() => toast.classList.add("show"), 10);
    setTimeout(() => { toast.classList.remove("show"); setTimeout(() => { toast.style.display = "none"; }, 300); }, 3000);
  }
};

// =========================
// ACCOUNT PAGE
// =========================
async function loadAccount() {
  const cached = localStorage.getItem("nova_user");
  if (cached) {
    const user = JSON.parse(cached);
    populateAccountUI(user);
  }

  try {
    const res  = await apiFetch(`${API}/me`);
    if (!res.ok) throw new Error("Failed");
    const user = await res.json();
    localStorage.setItem("nova_user", JSON.stringify(user));
    populateAccountUI(user);
  } catch {
    // silent fail — cached data already shown
  }

  loadAccountStats();
  loadPrefs();
}

function populateAccountUI(user) {
  const avatar = document.getElementById("account-avatar");
  if (avatar) avatar.textContent = (user.name || "?")[0].toUpperCase();

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set("account-name",     user.name  || "—");
  set("account-email",    user.email || "—");
  set("account-subtitle", `Welcome back, ${(user.name||"").split(" ")[0]} ✦`);

  if (user.created_at) {
    const date = new Date(user.created_at).toLocaleDateString(undefined, { month:"long", day:"numeric", year:"numeric" });
    set("account-joined", `Member since ${date}`);
  }

  const nameInput  = document.getElementById("acct-edit-name");
  const emailInput = document.getElementById("acct-edit-email");
  if (nameInput  && !nameInput.value)  nameInput.value  = user.name  || "";
  if (emailInput && !emailInput.value) emailInput.value = user.email || "";
}

function loadAccountStats() {
  const tasks       = allTasks || [];
  const completed   = tasks.filter(t => t.status === "completed").length;
  const reflections = Object.keys(JSON.parse(localStorage.getItem("nova-reflections") || "{}")).length;
  const trendData   = getTrendSummary();
  const streak      = trendData ? trendData.streak : 0;

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set("acct-total",       tasks.length);
  set("acct-completed",   completed);
  set("acct-streak",      streak);
  set("acct-reflections", reflections);
}

// ── SAVE PROFILE ──
async function saveProfile() {
  const name     = document.getElementById("acct-edit-name")?.value.trim();
  const email    = document.getElementById("acct-edit-email")?.value.trim();

  if (!name || !email) {
    showAccountStatus("acct-profile-status", "Name and email are required.", true);
    return;
  }

  if (!/\S+@\S+\.\S+/.test(email)) {
    showAccountStatus("acct-profile-status", "Please enter a valid email.", true);
    return;
  }

  try {
    const res  = await apiFetch(`${API}/me/update`, {
      method: "PATCH",
      body:   JSON.stringify({ name, email })
    });

    if (res.status === 404) {
      const user = JSON.parse(localStorage.getItem("nova_user") || "{}");
      user.name  = name;
      user.email = email;
      localStorage.setItem("nova_user", JSON.stringify(user));
      populateAccountUI(user);
      showAccountStatus("acct-profile-status", "Profile updated locally.", false);
      return;
    }

    if (!res.ok) throw new Error("Update failed");

    const updated = await res.json();
    localStorage.setItem("nova_user", JSON.stringify(updated));
    populateAccountUI(updated);
    showAccountStatus("acct-profile-status", "Profile saved successfully!", false);

  } catch {
    const user = JSON.parse(localStorage.getItem("nova_user") || "{}");
    user.name  = name;
    user.email = email;
    localStorage.setItem("nova_user", JSON.stringify(user));
    populateAccountUI(user);
    showAccountStatus("acct-profile-status", "Saved locally.", false);
  }
}

// ── CHANGE PASSWORD ──
async function changePassword() {
  const current = document.getElementById("acct-pw-current")?.value;
  const newPw   = document.getElementById("acct-pw-new")?.value;
  const confirm = document.getElementById("acct-pw-confirm")?.value;

  if (!current || !newPw || !confirm) {
    showAccountStatus("acct-pw-status", "All password fields are required.", true); return;
  }
  if (newPw.length < 6) {
    showAccountStatus("acct-pw-status", "New password must be at least 6 characters.", true); return;
  }
  if (newPw !== confirm) {
    showAccountStatus("acct-pw-status", "New passwords do not match.", true); return;
  }

  try {
    const res = await apiFetch(`${API}/me/password`, {
      method: "PATCH",
      body:   JSON.stringify({ current_password: current, new_password: newPw })
    });

    if (res.status === 404) {
      document.getElementById("acct-pw-current").value = "";
      document.getElementById("acct-pw-new").value     = "";
      document.getElementById("acct-pw-confirm").value = "";
      showAccountStatus("acct-pw-status", "⚠ Backend endpoint not set up yet — add POST /me/password to your API.", true);
      return;
    }

    if (res.status === 401) {
      showAccountStatus("acct-pw-status", "Current password is incorrect.", true); return;
    }
    if (!res.ok) throw new Error("Failed");

    document.getElementById("acct-pw-current").value = "";
    document.getElementById("acct-pw-new").value     = "";
    document.getElementById("acct-pw-confirm").value = "";
    showAccountStatus("acct-pw-status", "Password updated successfully!", false);

  } catch (err) {
    if (err.message === "Failed to fetch") {
      showAccountStatus("acct-pw-status", "Cannot connect to backend — is it running?", true);
    } else {
      showAccountStatus("acct-pw-status", "Could not update password. Check backend connection.", true);
    }
  }
}

// ── STATUS HELPER ──
function showAccountStatus(elId, msg, isError) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.innerText  = msg;
  el.className  = "status-msg " + (isError ? "error" : "success");
  setTimeout(() => { el.className = "status-msg"; el.innerText = ""; }, 4000);
}

// ── PREFERENCES ──
function savePref(key, value) {
  const prefs = JSON.parse(localStorage.getItem("nova-prefs") || "{}");
  prefs[key] = value;
  localStorage.setItem("nova-prefs", JSON.stringify(prefs));
}

function loadPrefs() {
  const prefs = JSON.parse(localStorage.getItem("nova-prefs") || "{}");

  

  Object.entries(prefMap).forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    // Restore saved value (default true if not yet saved)
    el.checked = prefs[key] !== false;
    // Wire up save on change (idempotent — won't double-attach if called twice)
    el.onchange = () => savePref(key, el.checked);
  });
}

// ── CLEAR LOCAL DATA ──
function clearLocalData() {
  if (!confirm("This will clear all reflections, trends and preferences stored in this browser.\n\nYour tasks are safe — they live on the server.\n\nContinue?")) return;
  const keysToRemove = [
    "nova-reflections", "nova-grat-log", "nova-evening-insights",
    "nova-trends", "nova-prefs", "nova_current_day_session"
  ];
  keysToRemove.forEach(k => localStorage.removeItem(k));
  showGlobalToast("Local data cleared.", "success");
  loadAccountStats();
}

// ── LOGOUT ──
function confirmLogout() {
  const modal = document.getElementById("logout-modal");
  if (modal) modal.style.display = "flex";
}

function closeLogoutModal() {
  const modal = document.getElementById("logout-modal");
  if (modal) modal.style.display = "none";
}

function doLogout() {
  localStorage.removeItem("nova_token");
  localStorage.removeItem("nova_user");
  window.location.href = "login.html";
}
function animateCount(id, target) {
  const el = document.getElementById(id);
  if (!el) return;
  const start = parseInt(el.innerText) || 0;
  const duration = 600;
  const startTime = performance.now();
  const update = (now) => {
    const progress = Math.min((now - startTime) / duration, 1);
    const ease = 1 - Math.pow(1 - progress, 3);
    el.innerText = Math.round(start + (target - start) * ease);
    if (progress < 1) requestAnimationFrame(update);
  };
  requestAnimationFrame(update);
}