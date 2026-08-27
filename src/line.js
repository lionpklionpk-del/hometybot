const { Client } = require("@line/bot-sdk");

const client = new Client({
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  channelSecret: process.env.LINE_CHANNEL_SECRET,
});

// In-memory cache of userId -> displayName so we don't call the LINE API
// for every single message from the same person.
const nameCache = new Map();

/**
 * Best-effort lookup of a sender's display name.
 * Falls back to the raw userId if the profile can't be fetched
 * (e.g. the user has blocked the bot, or it's a 1:1 chat quirk).
 */
async function getDisplayName({ groupId, userId }) {
  if (!userId) return "unknown";
  if (nameCache.has(userId)) return nameCache.get(userId);

  try {
    const profile = groupId
      ? await client.getGroupMemberProfile(groupId, userId)
      : await client.getProfile(userId);
    nameCache.set(userId, profile.displayName);
    return profile.displayName;
  } catch (err) {
    return userId;
  }
}

/**
 * Download binary content (image/video/audio/file) for a message.
 * Returns a Buffer.
 */
async function getMessageContent(messageId) {
  const stream = await client.getMessageContent(messageId);
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// In-memory cache of groupId -> group name.
const groupNameCache = new Map();

/**
 * Best-effort lookup of a group's display name, for use as the Drive
 * folder name. Falls back to the raw groupId if unavailable (LINE only
 * returns a group name once the bot has actually seen activity in it).
 */
async function getGroupLabel(groupId) {
  if (!groupId) return "direct-messages";
  if (groupNameCache.has(groupId)) return groupNameCache.get(groupId);

  try {
    const summary = await client.getGroupSummary(groupId);
    // Sanitize: Drive folder names can't contain "/" and we keep it short.
    const safe = summary.groupName.replace(/[\\/]/g, "-").slice(0, 80);
    const label = `${safe} (${groupId.slice(0, 8)})`;
    groupNameCache.set(groupId, label);
    return label;
  } catch (err) {
    const label = groupId;
    groupNameCache.set(groupId, label);
    return label;
  }
}

module.exports = { client, getDisplayName, getMessageContent, getGroupLabel };
