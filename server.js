const express = require("express");
const cors = require("cors");
const chrono = require("chrono-node");

const app = express();
app.use(cors());
app.use(express.json());

let tasks = [];
let id = 1;

// ---------------- CREATE TASK (NORMAL)
app.post("/tasks", (req, res) => {
  const { title, description, deadline, priority } = req.body;

  const task = {
    id: id++,
    title: title || "Untitled",
    description: description || "",
    deadline: deadline || new Date().toISOString(),
    priority: priority || "medium",
    status: "pending"
  };

  tasks.push(task);
  res.json(task);
});

// ---------------- GET TASKS
app.get("/tasks", (req, res) => {
  res.json(tasks);
});

// ---------------- COMPLETE TASK
app.patch("/tasks/:id/complete", (req, res) => {
  const task = tasks.find(t => t.id == req.params.id);

  if (!task) return res.status(404).json({ error: "Not found" });

  task.status = "completed";
  res.json(task);
});
// Add this with your other routes
app.get('/habits.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'habits.html'));
});

app.get('/habits.css', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'habits.css'));
});

app.get('/habits.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'habits.js'));
});
app.listen(8000, () => {
  console.log("Backend running on http://127.0.0.1:8000");
});