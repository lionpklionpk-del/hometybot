const { google } = require("googleapis");
const { Readable } = require("stream");

const folderCache = new Map();

function getDriveClient() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;

  try {
    const credentials = JSON.parse(raw);
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
    return google.drive({ version: "v3", auth });
  } catch (error) {
    console.error("Invalid GOOGLE_SERVICE_ACCOUNT_JSON", error.message);
    return null;
  }
}

function getRootFolderId() {
  return process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || null;
}

async function ensureDriveReady() {
  const drive = getDriveClient();
  if (!drive) {
    throw new Error("Google Drive is not configured. Set GOOGLE_SERVICE_ACCOUNT_JSON and GOOGLE_DRIVE_ROOT_FOLDER_ID.");
  }
  if (!getRootFolderId()) {
    throw new Error("GOOGLE_DRIVE_ROOT_FOLDER_ID is not set");
  }
  return drive;
}

async function getOrCreateFolder(name, parentId) {
  const drive = await ensureDriveReady();
  const cacheKey = `${parentId}/${name}`;
  if (folderCache.has(cacheKey)) return folderCache.get(cacheKey);

  const safeName = name.replace(/'/g, "\\'");
  const q = `name = '${safeName}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;

  const res = await drive.files.list({
    q,
    fields: "files(id, name)",
    spaces: "drive",
  });

  let folderId;
  if (res.data.files && res.data.files.length > 0) {
    folderId = res.data.files[0].id;
  } else {
    const createRes = await drive.files.create({
      requestBody: {
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
      },
      fields: "id",
    });
    folderId = createRes.data.id;
  }

  folderCache.set(cacheKey, folderId);
  return folderId;
}

async function getDayFolder(groupLabel, dateStr) {
  const rootFolderId = getRootFolderId();
  if (!rootFolderId) {
    throw new Error("Google Drive root folder is not configured");
  }
  const rootDataFolder = await getOrCreateFolder("LineBotData", rootFolderId);
  const groupFolder = await getOrCreateFolder(groupLabel, rootDataFolder);
  const dayFolder = await getOrCreateFolder(dateStr, groupFolder);
  return dayFolder;
}

async function uploadBuffer({ folderId, fileName, mimeType, buffer }) {
  const drive = await ensureDriveReady();
  const stream = Readable.from(buffer);
  const res = await drive.files.create({
    requestBody: {
      name: fileName,
      parents: [folderId],
    },
    media: {
      mimeType,
      body: stream,
    },
    fields: "id, name, webViewLink, webContentLink, mimeType",
  });
  return res.data;
}

async function uploadText({ folderId, fileName, text }) {
  return uploadBuffer({
    folderId,
    fileName,
    mimeType: "text/plain; charset=utf-8",
    buffer: Buffer.from(text, "utf-8"),
  });
}

async function listFilesInFolder(folderId) {
  const drive = await ensureDriveReady();
  const response = await drive.files.list({
    q: `'${folderId}' in parents and trashed = false`,
    fields: "files(id, name, mimeType, webViewLink, webContentLink, parents)",
    pageSize: 1000,
  });
  return response.data.files || [];
}

async function listAllFilesRecursive(folderId, seen = new Set()) {
  if (seen.has(folderId)) return [];
  seen.add(folderId);

  const directFiles = await listFilesInFolder(folderId);
  const childFolders = directFiles.filter((file) => file.mimeType === "application/vnd.google-apps.folder");

  const nestedResults = [];
  for (const childFolder of childFolders) {
    const nested = await listAllFilesRecursive(childFolder.id, seen);
    nestedResults.push(...nested);
  }

  return [...directFiles.filter((file) => file.mimeType !== "application/vnd.google-apps.folder"), ...nestedResults];
}

async function getFileContent(fileId) {
  const drive = await ensureDriveReady();
  const response = await drive.files.get({
    fileId,
    alt: "media",
  }, { responseType: "arraybuffer" });
  return Buffer.from(response.data);
}

async function findFilesByKeyword(keyword, rootFolderIdOverride = null) {
  const rootFolder = rootFolderIdOverride || getRootFolderId();
  if (!rootFolder) return [];

  const files = await listAllFilesRecursive(rootFolder);
  const normalized = keyword.toLowerCase();

  return files.filter((file) => {
    const haystack = [file.name || "", file.webViewLink || "", file.webContentLink || ""].join(" ").toLowerCase();
    return haystack.includes(normalized);
  });
}

async function getFileMetadata(fileId) {
  const drive = await ensureDriveReady();
  const response = await drive.files.get({
    fileId,
    fields: "id, name, mimeType, webViewLink, webContentLink, size, parents",
  });
  return response.data;
}

function buildDriveLink(file) {
  return file.webContentLink || file.webViewLink || "";
}

module.exports = {
  getDayFolder,
  uploadBuffer,
  uploadText,
  getRootFolderId,
  listFilesInFolder,
  listAllFilesRecursive,
  findFilesByKeyword,
  getFileMetadata,
  getFileContent,
  buildDriveLink,
  ensureDriveReady,
};
