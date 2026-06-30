const API_BASE = "http://127.0.0.1:8000";


// =========================
// TOKEN HELPERS
// =========================
function getToken() {
  return localStorage.getItem("nova_token");
}

function saveAuth(token, user) {
  localStorage.setItem("nova_token", token);
  localStorage.setItem("nova_user", JSON.stringify(user));
}

function clearAuth() {
  localStorage.removeItem("nova_token");
  localStorage.removeItem("nova_user");
}

function isLoggedIn() {
  return !!getToken();
}

function logout() {
  clearAuth();
  window.location.href = "login.html";
}

// =========================
// AUTH PROTECTION (Fixed)
// =========================
function requireAuth() {
  if (!isLoggedIn()) {
    const currentPath = window.location.pathname.toLowerCase();
    if (!currentPath.includes("login.html") && !currentPath.includes("register.html")) {
      console.log("🔒 Not logged in → Redirecting to login");
      window.location.href = "login.html";
    }
  }
}
async function authFetch(url, options = {}) {
  const token = localStorage.getItem("nova_token");
  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${token}`,
    ...options.headers
  };

  try {
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401) {
      localStorage.clear();
      window.location.href = "login.html";
      return null;
    }
    return res;
  } catch (e) {
    console.error("API Error:", e);
    return null;
  }
}

function redirectIfLoggedIn() {
  if (isLoggedIn()) {
    const currentPath = window.location.pathname.toLowerCase();
    if (currentPath.includes("login.html") || currentPath.includes("register.html")) {
      console.log("✅ Already logged in → Going to dashboard");
      window.location.href = "index.html";
    }
  }
}



// Run only once per page
let authChecked = false;

window.addEventListener("DOMContentLoaded", () => {
  if (authChecked) return;
  authChecked = true;

  const path = window.location.pathname.toLowerCase();

  if (path.includes("login.html") || path.includes("register.html")) {
    redirectIfLoggedIn();
  } else {
    requireAuth();
  }
});

// =========================
// API HELPERS
// =========================
async function apiFetch(url, options = {}) {
  const token = getToken();
  return fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
      ...(token ? { "Authorization": `Bearer ${token}` } : {})
    }
  });
}

async function apiRequest(endpoint, options = {}) {
  const token = getToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const response = await fetch(`${API_BASE}${endpoint}`, { ...options, headers });

  if (response.status === 401) {
    clearAuth();
    window.location.href = "login.html";
    throw new Error("Session expired");
  }

  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || "Request failed");
  return data;
}
// =========================
// REGISTER & LOGIN
// =========================
async function register(name, email, password) {
  const response = await fetch(`${API_BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, email, password })
  });

  const data = await response.json();

  if (!response.ok) throw new Error(data.detail || "Registration failed");

  saveAuth(data.access_token, data.user);
  return data;
}

async function login(email, password) {
  const response = await fetch(`${API_BASE}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });

  const data = await response.json();

  if (!response.ok) throw new Error(data.detail || "Login failed");
  if (!data.access_token) throw new Error("No access_token received");

  saveAuth(data.access_token, data.user);
  return data;
}



// =========================
// LOAD TASKS  (FIX 1 + FIX 3 + FIX 4)
// =========================
async function loadTasks() {
  const token = getToken();

  const response = await fetch(`${API_BASE}/tasks`, {   // FIX 1: store the result in `response`
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`                // FIX 3: always send the token
    }
  });

  if (!response.ok) {
    throw new Error("Unauthorized or failed to load tasks");
  }

  const tasks = await response.json();
  return tasks;
}



// =========================
// GET CURRENT USER
// =========================
async function fetchCurrentUser() {
  try {
    return await apiRequest("/me");
  } catch (err) {
    console.error("Failed to fetch user:", err);
    return null;
  }
}

// =========================
// TASK HELPERS
// =========================
async function fetchTasks() {
  return await apiRequest("/tasks");
}

async function createTask(taskData) {
  return await apiRequest("/tasks", {
    method: "POST",
    body:   JSON.stringify(taskData)
  });
}

function getUser() {
  return JSON.parse(localStorage.getItem("nova_user") || "null");
}

async function completeTask(taskId) {
  return await apiRequest(`/tasks/${taskId}/complete`, { method: "PATCH" });
}

async function reopenTask(taskId) {
  return await apiRequest(`/tasks/${taskId}/reopen`, { method: "PATCH" });
}

async function deleteTask(taskId) {
  return await apiRequest(`/tasks/${taskId}`, { method: "DELETE" });
}

async function parseTask(text) {
  return await apiRequest("/parse-task", {
    method: "POST",
    body:   JSON.stringify({ text })
  });
}
function logout() {
  localStorage.removeItem("nova_token");
  localStorage.removeItem("nova_user");

  window.location.href = "login.html";
}

// =========================
// DAILY BRIEF
// =========================
async function fetchDailyBrief() {
  return await apiRequest("/daily-brief");
}

// =========================
// CHAT STREAM
// =========================
async function streamChat(message, onChunk) {
  const token = getToken();

  const response = await fetch(`${API_BASE}/chat-stream`, {
    method:  "POST",
    headers: {
      "Content-Type":  "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({ message })
  });

  if (response.status === 401) {
    clearAuth();
    window.location.href = "login.html";
    throw new Error("Session expired");
  }

  if (!response.ok) {
    throw new Error("Chat stream failed: " + response.status);
  }

  const reader  = response.body.getReader();
  const decoder = new TextDecoder();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    onChunk(chunk);
  }
}