const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "bot-data.json");

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ commands: [], logs: [], jobs: [] }, null, 2));
  }
}

function readData() {
  ensureDataFile();
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (error) {
    return { commands: [], logs: [], jobs: [] };
  }
}

function writeData(data) {
  ensureDataFile();
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function addLog(entry) {
  const state = readData();
  const log = {
    id: entry.id || `log-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    type: entry.type || "info",
    message: entry.message || "",
    source: entry.source || "system",
    createdAt: entry.createdAt || new Date().toISOString(),
    data: entry.data || {},
  };
  state.logs.unshift(log);
  state.logs = state.logs.slice(0, 200);
  writeData(state);
  return log;
}

function addJob(job) {
  const state = readData();
  const entry = {
    id: job.id || `job-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    type: job.type || "unknown",
    status: job.status || "queued",
    source: job.source || "system",
    details: job.details || "",
    createdAt: job.createdAt || new Date().toISOString(),
    updatedAt: job.updatedAt || new Date().toISOString(),
  };
  state.jobs.unshift(entry);
  state.jobs = state.jobs.slice(0, 200);
  writeData(state);
  return entry;
}

function updateJob(jobId, changes) {
  const state = readData();
  const jobIndex = state.jobs.findIndex((job) => job.id === jobId);
  if (jobIndex === -1) return null;
  state.jobs[jobIndex] = {
    ...state.jobs[jobIndex],
    ...changes,
    updatedAt: new Date().toISOString(),
  };
  writeData(state);
  return state.jobs[jobIndex];
}

function listJobs() {
  return readData().jobs;
}

function listLogs() {
  return readData().logs;
}

function listCommands() {
  return readData().commands;
}

function createCommand(input) {
  const state = readData();
  const command = {
    id: input.id || `cmd-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    name: String(input.name || "").trim(),
    description: String(input.description || "").trim(),
    keyword: String(input.keyword || "").trim(),
    folder: String(input.folder || "General").trim(),
    action: input.action || "retrieve",
    enabled: input.enabled !== false,
    createdAt: new Date().toISOString(),
  };

  if (!command.name || !command.keyword) {
    throw new Error("Command name and keyword are required");
  }

  state.commands.unshift(command);
  writeData(state);
  return command;
}

module.exports = {
  addLog,
  addJob,
  updateJob,
  listJobs,
  listLogs,
  listCommands,
  createCommand,
  readData,
};
