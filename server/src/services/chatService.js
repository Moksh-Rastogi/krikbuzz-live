const Match = require("../models/Match");
const Chat = require("../models/Chat");
const { MAX_CHAT_LENGTH } = Chat;
const { moderateMessageWithAI } = require("./moderationService");
const { chatRateLimiter } = require("../utils/chatRateLimiter");

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g;
const HTML_TAG_REGEX = /<[^>]*>/g;
const WHITESPACE_REGEX = /\s+/g;

let chatBroadcastHandler = null;

const setChatBroadcastHandler = (handler) => {
  chatBroadcastHandler = typeof handler === "function" ? handler : null;
};

const createHttpError = (statusCode, message, extra = {}) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
};

const sanitizeChatMessage = (rawMessage) => {
  if (typeof rawMessage !== "string") {
    throw createHttpError(400, "message must be a string");
  }

  const sanitized = rawMessage
    .replace(CONTROL_CHARS_REGEX, "")
    .replace(HTML_TAG_REGEX, "")
    .replace(/[<>]/g, "")
    .replace(WHITESPACE_REGEX, " ")
    .trim();

  if (!sanitized) {
    throw createHttpError(400, "Message cannot be empty");
  }

  if (sanitized.length > MAX_CHAT_LENGTH) {
    throw createHttpError(400, `Message cannot exceed ${MAX_CHAT_LENGTH} characters`);
  }

  return sanitized;
};

const formatChatPayload = (doc) => ({
  _id: doc._id.toString(),
  matchId: doc.matchId,
  userId: doc.userId.toString(),
  username: doc.username,
  role: doc.role,
  message: doc.message,
  createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
});

const sendChatMessage = async ({ user, matchId, rawMessage }) => {
  const matchExists = await Match.exists({ _id: matchId });
  if (!matchExists) {
    throw createHttpError(404, "Match not found");
  }

  const message = sanitizeChatMessage(rawMessage);

  // Server-side rolling rate limit: max 5 messages per user per 10 seconds.
  const limitResult = chatRateLimiter.checkAndConsume(user._id.toString());
  if (!limitResult.allowed) {
    throw createHttpError(
      429,
      `Rate limit exceeded. Maximum ${chatRateLimiter.maxMessages} messages per 10 seconds.`,
      { retryAfterSec: limitResult.retryAfterSec }
    );
  }

  // Moderate strictly BEFORE saving to MongoDB or broadcasting to Socket.IO.
  // Layer 1 (local filter) + Layer 2 (Gemini semantic AI moderation).
  const modResult = await moderateMessageWithAI(message);
  if (modResult.unavailable) {
    throw createHttpError(
      modResult.statusCode || 503,
      modResult.reason || "Content moderation is temporarily unavailable. Please try again shortly.",
      {
        category: modResult.category,
        unavailable: true,
      }
    );
  }
  if (!modResult.allowed) {
    throw createHttpError(422, modResult.reason || "Message blocked by moderation", {
      category: modResult.category,
      reason: modResult.reason,
      confidence: modResult.confidence,
      source: modResult.source,
    });
  }

  const saved = await Chat.create({
    matchId,
    userId: user._id,
    username: user.name,
    role: user.role,
    message,
  });

  const payload = formatChatPayload(saved);

  // Broadcast ONLY accepted & persisted messages to the match room.
  if (chatBroadcastHandler) {
    try {
      chatBroadcastHandler(payload);
    } catch (err) {
      console.error(`Chat broadcast error: ${err.message}`);
    }
  }

  return {
    chat: payload,
    rateLimitRemaining: limitResult.remaining,
  };
};

const getChatHistory = async (matchId, { limit = 50 } = {}) => {
  const matchExists = await Match.exists({ _id: matchId });
  if (!matchExists) {
    throw createHttpError(404, "Match not found");
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);

  const docs = await Chat.find({ matchId })
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .select("-__v")
    .lean();

  // Return chronologically ascending so the feed displays oldest -> newest.
  const messages = docs.reverse().map(formatChatPayload);

  return {
    matchId,
    messages,
  };
};

module.exports = {
  MAX_CHAT_LENGTH,
  setChatBroadcastHandler,
  sanitizeChatMessage,
  sendChatMessage,
  getChatHistory,
};
