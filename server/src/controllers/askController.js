const { askMatch } = require("../services/askMatchService");
const { createRollingRateLimiter } = require("../utils/chatRateLimiter");

const DEFAULT_ASK_WINDOW_MS = 60000;
const DEFAULT_ASK_MAX_REQUESTS = 10;

// In-memory per-IP rolling rate limiter for single-instance deployment.
// Multi-instance horizontal scaling would require a shared store (e.g., Redis).
const askRateLimiter = createRollingRateLimiter({
  windowMs:
    Number(process.env.ASK_RATE_LIMIT_WINDOW_MS) > 0
      ? Number(process.env.ASK_RATE_LIMIT_WINDOW_MS)
      : DEFAULT_ASK_WINDOW_MS,
  maxMessages:
    Number(process.env.ASK_RATE_LIMIT_MAX) > 0
      ? Number(process.env.ASK_RATE_LIMIT_MAX)
      : DEFAULT_ASK_MAX_REQUESTS,
});

const getClientIp = (req) => {
  const ip = req.ip || req.socket?.remoteAddress || "unknown";
  return typeof ip === "string" && ip.trim() ? ip.trim() : "unknown";
};

const postAskMatch = async (req, res, next) => {
  try {
    const clientIp = getClientIp(req);
    const limitResult = askRateLimiter.checkAndConsume(clientIp);
    if (!limitResult.allowed) {
      res.set("Retry-After", String(limitResult.retryAfterSec));
      return res.status(429).json({
        message: `Rate limit exceeded. Maximum ${askRateLimiter.maxMessages} questions per ${Math.round(
          askRateLimiter.windowMs / 1000
        )} seconds. Please try again shortly.`,
        retryAfterSec: limitResult.retryAfterSec,
      });
    }

    res.set("X-RateLimit-Remaining", String(limitResult.remaining));

    const { id: matchId } = req.params;
    const { question } = req.body || {};

    if (question === undefined) {
      return res.status(400).json({ message: "question is required" });
    }

    const result = await askMatch(matchId, question);
    return res.status(200).json({ answer: result.answer });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return next(error);
  }
};

module.exports = {
  postAskMatch,
  askRateLimiter,
  DEFAULT_ASK_WINDOW_MS,
  DEFAULT_ASK_MAX_REQUESTS,
};
