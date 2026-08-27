require("dotenv").config();
const express = require("express");
const { middleware } = require("@line/bot-sdk");
const { client, getDisplayName, getMessageContent, getGroupLabel } = require("./line");
const {
  getDayFolder,
  uploadBuffer,
  uploadText,
  getRootFolderId,
  findFilesByKeyword,
  buildDriveLink,
} = require("./drive");
const { addLog, addJob, updateJob, listJobs, listLogs, listCommands, createCommand } = require("./store");
const { answerAiQuestion } = require("./ai");

const app = express();
const PORT = process.env.PORT || 8080;

const lineConfig = {
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  channelSecret: process.env.LINE_CHANNEL_SECRET,
};

app.get("/", (req, res) => {
  const driveConfigured = Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON && process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID);
  res.json({
    status: "ok",
    service: "line-drive-bot",
    driveConfigured,
    commandCount: listCommands().length,
    jobs: listJobs().length,
    logs: listLogs().length,
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "healthy" });
});

app.get("/dashboard", (req, res) => {
  res.type("html").send(renderDashboardPage());
});

app.get("/api/commands", (req, res) => {
  res.json(listCommands());
});

app.get("/api/logs", (req, res) => {
  res.json(listLogs());
});

app.get("/api/jobs", (req, res) => {
  res.json(listJobs());
});

app.post("/webhook", express.raw({ type: "application/json" }), middleware(lineConfig), async (req, res) => {
  res.status(200).end();

  const events = req.body ? JSON.parse(req.body.toString("utf8"))?.events || [] : [];
  for (const event of events) {
    handleEvent(event).catch((err) => {
      console.error("Failed to handle event:", err);
      addLog({
        type: "error",
        source: "line",
        message: err.message,
        data: { event },
      });
    });
  }
});

app.use(express.json({ limit: "10mb" }));

app.post("/api/commands", (req, res) => {
  try {
    const command = createCommand(req.body || {});
    addLog({
      type: "command",
      source: "web",
      message: `Created command: ${command.name}`,
      data: command,
    });
    res.status(201).json(command);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

async function handleEvent(event) {
  if (event.type !== "message") return;

  const { source } = event;
  const userId = source?.userId;
  const groupId = source?.groupId || source?.roomId || null;
  const chatType = source?.groupId ? "group" : source?.roomId ? "room" : "user";
  const timestamp = new Date(event.timestamp);
  const dateStr = timestamp.toISOString().slice(0, 10);
  const timeLabel = timestamp.toISOString().replace(/[:.]/g, "-");

  const job = addJob({
    type: event.message?.type || "message",
    source: chatType,
    details: `Received ${event.message?.type || "message"} from ${userId || "unknown"}`,
    status: "received",
  });

  const [groupLabel, senderName] = await Promise.all([
    getGroupLabel(groupId),
    getDisplayName({ groupId, userId }),
  ]);

  const message = event.message;

  if (message.type === "text") {
    const rawText = String(message.text || "").trim();
    const action = await processCommand({
      event,
      rawText,
      senderName,
      groupLabel,
      chatType,
      groupId,
      job,
    });
    if (action) {
      addLog({
        type: "command",
        source: chatType,
        message: `Processed command: ${rawText}`,
        data: { groupLabel, senderName },
      });
      updateJob(job.id, { status: "completed", details: `Processed LINE command: ${rawText}` });
      return;
    }

    const folderId = await getDayFolder(groupLabel, dateStr);
    const textContent = `[${timestamp.toISOString()}] ${senderName}\n\n${rawText}\n`;
    await uploadText({
      folderId,
      fileName: `${timeLabel}_${senderName}_text.txt`,
      text: textContent,
    });
    await uploadText({
      folderId,
      fileName: `${timeLabel}_${senderName}_text.meta.txt`,
      text: `sender=${senderName}\nchat=${groupLabel}\nchatType=${chatType}\nkeyword=${rawText}\ncontent=${rawText}`,
    });
    updateJob(job.id, { status: "completed", details: `Saved message text to Drive in ${groupLabel}` });
    return;
  }

  if (["image", "video", "audio", "file"].includes(message.type)) {
    const folderId = await getDayFolder(groupLabel, dateStr);
    const buffer = await getMessageContent(message.id);
    const ext = extensionFor(message);
    const fileName = `${timeLabel}_${senderName}_${message.type}.${ext}`;

    await uploadBuffer({
      folderId,
      fileName,
      mimeType: mimeTypeFor(message),
      buffer,
    });

    const metaText = [
      `timestamp=${timestamp.toISOString()}`,
      `sender=${senderName}`,
      `group=${groupLabel}`,
      `chatType=${chatType}`,
      `messageType=${message.type}`,
      `originalFileName=${message.fileName || fileName}`,
      `keyword=${senderName} ${groupLabel}`,
    ].join("\n");

    await uploadText({
      folderId,
      fileName: `${timeLabel}_${senderName}_${message.type}.meta.txt`,
      text: metaText,
    });
    updateJob(job.id, { status: "completed", details: `Saved ${message.type} to Drive` });
    return;
  }

  updateJob(job.id, { status: "ignored", details: `Unsupported LINE message type: ${message.type}` });
}

async function processCommand({ event, rawText, senderName, groupLabel, chatType, groupId, job }) {
  if (!rawText.startsWith("!")) return false;

  const normalized = rawText.toLowerCase();
  const lower = rawText.trim();

  if (normalized === "!help" || normalized === "/help") {
    const helpText = [
      "คำสั่งที่พร้อมใช้งาน:",
      "!help — ดูคำสั่ง",
      "!find <keyword> — ค้นหาไฟล์จาก Google Drive ส่งกลับไปที่ chat",
      "!ai <คำถาม> — ใช้ AI ตอบคำถาม",
      "!list — ดูคำสั่งที่ตั้งไว้ในหน้าเว็บ",
    ].join("\n");
    await client.replyMessage(event.replyToken, { type: "text", text: helpText });
    return true;
  }

  if (normalized.startsWith("!list") || normalized.startsWith("/list")) {
    const commands = listCommands().filter((cmd) => cmd.enabled !== false);
    const body = commands.length
      ? commands.slice(0, 10).map((cmd) => `${cmd.name}: ${cmd.description || cmd.keyword}`).join("\n")
      : "ยังไม่มีคำสั่งที่ถูกตั้งไว้ในเว็บ dashboard";
    await client.replyMessage(event.replyToken, { type: "text", text: body });
    return true;
  }

  if (normalized.startsWith("!find ") || normalized.startsWith("!search ") || normalized.startsWith("!file ")) {
    const keyword = lower.replace(/^!(find|search|file)\s+/i, "").trim();
    if (!keyword) {
      await client.replyMessage(event.replyToken, { type: "text", text: "กรุณาระบุคำค้น เช่น !find ใบเสนอราคา" });
      return true;
    }

    const rootFolderId = getRootFolderId();
    if (!rootFolderId) {
      await client.replyMessage(event.replyToken, { type: "text", text: "Google Drive ยังไม่ได้ตั้งค่าให้พร้อมใช้งาน กรุณาตั้ง GOOGLE_DRIVE_ROOT_FOLDER_ID และ GOOGLE_SERVICE_ACCOUNT_JSON" });
      return true;
    }

    const files = await findFilesByKeyword(keyword, rootFolderId);
    if (!files.length) {
      await client.replyMessage(event.replyToken, { type: "text", text: `ไม่พบไฟล์สำหรับคำค้น “${keyword}”` });
      return true;
    }

    const chosen = files.slice(0, 3);
    const textParts = chosen.map((file, index) => `${index + 1}. ${file.name}`);
    const payload = [
      `พบไฟล์ที่ตรงกับ “${keyword}”`,
      ...textParts,
      "กำลังส่งลิงก์ไฟล์ไปให้ด้านล่าง",
    ].join("\n");

    const responses = [{ type: "text", text: payload }];
    for (const file of chosen) {
      const link = buildDriveLink(file);
      const fileMeta = {
        type: "file",
        fileName: file.name,
        size: Number(file.size || 1),
        originalContentUrl: link,
        previewImageUrl: link,
      };
      responses.push(fileMeta);
    }

    await client.replyMessage(event.replyToken, responses);
    updateJob(job.id, { status: "completed", details: `Searched Drive for ${keyword}` });
    return true;
  }

  if (normalized.startsWith("!ai ") || normalized.startsWith("/ai ") || normalized.startsWith("ถาม ")) {
    const question = lower
      .replace(/^!(ai|search|find)\s+/i, "")
      .replace(/^\/ai\s+/i, "")
      .replace(/^ถาม\s+/i, "")
      .trim();

    if (!question) {
      await client.replyMessage(event.replyToken, { type: "text", text: "กรุณาพิมพ์คำถามหลังคำสั่ง เช่น !ai สวัสดี" });
      return true;
    }

    const result = await answerAiQuestion(question, { commands: listCommands() });
    await client.replyMessage(event.replyToken, { type: "text", text: result.answer });
    updateJob(job.id, { status: "completed", details: `AI answered question: ${question}` });
    return true;
  }

  return false;
}

function extensionFor(message) {
  switch (message.type) {
    case "image":
      return "jpg";
    case "video":
      return "mp4";
    case "audio":
      return "m4a";
    case "file":
      return message.fileName ? message.fileName.split(".").pop() : "bin";
    default:
      return "bin";
  }
}

function mimeTypeFor(message) {
  switch (message.type) {
    case "image":
      return "image/jpeg";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/m4a";
    default:
      return "application/octet-stream";
  }
}

function renderDashboardPage() {
  return `<!doctype html>
  <html>
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>LINE Drive Bot Dashboard</title>
      <style>
        body { font-family: Arial, sans-serif; margin: 0; padding: 24px; background: #f4f6fb; color: #1e293b; }
        .container { max-width: 1100px; margin: 0 auto; }
        .card { background: white; border-radius: 12px; padding: 20px; box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08); margin-bottom: 16px; }
        form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
        input, select, button { padding: 10px 12px; border-radius: 8px; border: 1px solid #cbd5e1; }
        button { background: #2563eb; color: white; border: none; cursor: pointer; }
        table { width: 100%; border-collapse: collapse; }
        th, td { padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: left; vertical-align: top; }
        .status { display: inline-block; padding: 4px 8px; border-radius: 9999px; background: #e0f2fe; color: #0f172a; font-size: 12px; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>LINE Drive Bot Dashboard</h1>

        <div class="grid">
          <div class="card">
            <h2>Quick status</h2>
            <p>Drive configured: <strong id="driveStatus">loading...</strong></p>
            <p>Webhook uptime: <strong>online</strong></p>
          </div>
          <div class="card">
            <h2>Commands</h2>
            <p id="commandCount">loading...</p>
          </div>
          <div class="card">
            <h2>Jobs</h2>
            <p id="jobCount">loading...</p>
          </div>
        </div>

        <div class="card">
          <h2>Add command</h2>
          <form id="commandForm">
            <input name="name" placeholder="Command name" required />
            <input name="keyword" placeholder="Keyword" required />
            <input name="description" placeholder="Description" />
            <input name="folder" placeholder="Folder name" value="General" />
            <select name="action">
              <option value="retrieve">Retrieve</option>
              <option value="ai">AI</option>
              <option value="manual">Manual</option>
            </select>
            <button type="submit">Add</button>
          </form>
          <div id="formMessage"></div>
        </div>

        <div class="card">
          <h2>Saved commands</h2>
          <div id="commandsTable"></div>
        </div>

        <div class="card">
          <h2>Recent jobs</h2>
          <div id="jobsTable"></div>
        </div>

        <div class="card">
          <h2>Recent logs</h2>
          <div id="logsTable"></div>
        </div>
      </div>

      <script>
        async function fetchJson(url) {
          const res = await fetch(url);
          return res.json();
        }

        function renderCommands(commands) {
          if (!commands.length) return '<p>ไม่มีคำสั่งที่ตั้งค่า</p>';
          const rows = commands.map(function (cmd) {
            return '<tr>' +
              '<td>' + cmd.name + '</td>' +
              '<td>' + cmd.keyword + '</td>' +
              '<td>' + (cmd.description || '-') + '</td>' +
              '<td>' + (cmd.folder || 'General') + '</td>' +
              '<td>' + (cmd.action || 'retrieve') + '</td>' +
              '</tr>';
          }).join('');
          return '<table><thead><tr><th>Name</th><th>Keyword</th><th>Description</th><th>Folder</th><th>Action</th></tr></thead><tbody>' + rows + '</tbody></table>';
        }

        function renderJobs(jobs) {
          if (!jobs.length) return '<p>ไม่มีงานประมวลผล</p>';
          const rows = jobs.slice(0, 10).map(function (job) {
            return '<tr>' +
              '<td>' + job.type + '</td>' +
              '<td><span class="status">' + job.status + '</span></td>' +
              '<td>' + (job.source || 'system') + '</td>' +
              '<td>' + (job.details || '-') + '</td>' +
              '<td>' + new Date(job.createdAt).toLocaleString() + '</td>' +
              '</tr>';
          }).join('');
          return '<table><thead><tr><th>Type</th><th>Status</th><th>Source</th><th>Details</th><th>Time</th></tr></thead><tbody>' + rows + '</tbody></table>';
        }

        function renderLogs(logs) {
          if (!logs.length) return '<p>ไม่มี log</p>';
          const rows = logs.slice(0, 10).map(function (log) {
            return '<tr>' +
              '<td>' + log.type + '</td>' +
              '<td>' + log.source + '</td>' +
              '<td>' + log.message + '</td>' +
              '<td>' + new Date(log.createdAt).toLocaleString() + '</td>' +
              '</tr>';
          }).join('');
          return '<table><thead><tr><th>Type</th><th>Source</th><th>Message</th><th>Time</th></tr></thead><tbody>' + rows + '</tbody></table>';
        }

        async function loadData() {
          const [commands, jobs, logs, root] = await Promise.all([
            fetchJson('/api/commands'),
            fetchJson('/api/jobs'),
            fetchJson('/api/logs'),
            fetchJson('/')
          ]);

          document.getElementById('commandsTable').innerHTML = renderCommands(commands);
          document.getElementById('jobsTable').innerHTML = renderJobs(jobs);
          document.getElementById('logsTable').innerHTML = renderLogs(logs);
          document.getElementById('commandCount').textContent = commands.length + ' commands';
          document.getElementById('jobCount').textContent = jobs.length + ' jobs';
          document.getElementById('driveStatus').textContent = root.driveConfigured ? 'configured' : 'not configured';
        }

        document.getElementById('commandForm').addEventListener('submit', async (event) => {
          event.preventDefault();
          const formData = new FormData(event.target);
          const payload = Object.fromEntries(formData.entries());
          const res = await fetch('/api/commands', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          const messageBox = document.getElementById('formMessage');
          if (!res.ok) {
            messageBox.textContent = data.error || 'Failed to add command';
            return;
          }
          messageBox.textContent = 'Command created';
          event.target.reset();
          loadData();
        });

        loadData();
        setInterval(loadData, 15000);
      </script>
    </body>
  </html>`;
}

app.listen(PORT, () => {
  console.log(`line-drive-bot listening on port ${PORT}`);
  addLog({
    type: "startup",
    source: "system",
    message: `Server started on port ${PORT}`,
    data: { port: PORT },
  });
});
