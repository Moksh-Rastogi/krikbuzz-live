const { sendChatMessage, getChatHistory } = require("../services/chatService");

const POSITIVE_INT_REGEX = /^\d+$/;

const postChat = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const { text, message } = req.body || {};
    const rawMessage = text !== undefined ? text : message;

    if (rawMessage === undefined) {
      return res.status(400).json({ message: "text is required" });
    }

    const result = await sendChatMessage({
      user: req.user,
      matchId,
      rawMessage,
    });

    res.set("X-RateLimit-Remaining", String(result.rateLimitRemaining));

    return res.status(201).json({
      message: "Message sent",
      chat: result.chat,
    });
  } catch (error) {
    if (error.statusCode === 429 && error.retryAfterSec) {
      res.set("Retry-After", String(error.retryAfterSec));
      return res.status(429).json({
        message: error.message,
        retryAfterSec: error.retryAfterSec,
      });
    }
    if (error.statusCode === 422) {
      return res.status(422).json({
        message: error.message,
        category: error.category || "moderation",
        reason: error.reason || error.message,
      });
    }
    if (error.statusCode === 503) {
      return res.status(503).json({
        message: error.message,
        category: error.category || "moderation_unavailable",
      });
    }
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map((e) => e.message);
      return res.status(400).json({ message: messages.join(", ") });
    }
    return next(error);
  }
};

const getChat = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const { limit } = req.query;

    let parsedLimit = 50;
    if (limit !== undefined && limit !== "") {
      if (typeof limit !== "string" || !POSITIVE_INT_REGEX.test(limit)) {
        return res.status(400).json({
          message: "Query parameter 'limit' must be a positive integer",
        });
      }
      parsedLimit = Number.parseInt(limit, 10);
      if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
        return res.status(400).json({
          message: "Query parameter 'limit' must be between 1 and 100",
        });
      }
    }

    const result = await getChatHistory(matchId, { limit: parsedLimit });
    return res.status(200).json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return next(error);
  }
};

module.exports = {
  postChat,
  getChat,
};
