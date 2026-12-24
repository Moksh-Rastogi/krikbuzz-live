const DEFAULT_WINDOW_MS = 10000;
const DEFAULT_MAX_MESSAGES = 5;

/**
 * In-memory rolling sliding-window rate limiter keyed by userId.
 * Enforces strictly `maxMessages` per rolling `windowMs` (default: 5 per 10s).
 */
const createRollingRateLimiter = ({
  windowMs = DEFAULT_WINDOW_MS,
  maxMessages = DEFAULT_MAX_MESSAGES,
} = {}) => {
  const buckets = new Map(); // key -> number[] (timestamps in ms)
  let opsSinceSweep = 0;

  const sweepStale = (now) => {
    const cutoff = now - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, fresh);
      }
    }
  };

  const checkAndConsume = (key, now = Date.now()) => {
    const normalizedKey = String(key);
    const cutoff = now - windowMs;

    const existing = buckets.get(normalizedKey) || [];
    const active = existing.filter((t) => t > cutoff);

    opsSinceSweep += 1;
    if (opsSinceSweep >= 500) {
      opsSinceSweep = 0;
      sweepStale(now);
    }

    if (active.length >= maxMessages) {
      buckets.set(normalizedKey, active);
      const oldest = active[0];
      const retryAfterMs = Math.max(1, oldest + windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(now);
    buckets.set(normalizedKey, active);

    return {
      allowed: true,
      remaining: Math.max(0, maxMessages - active.length),
      retryAfterMs: 0,
      retryAfterSec: 0,
    };
  };

  const reset = () => {
    buckets.clear();
    opsSinceSweep = 0;
  };

  return {
    windowMs,
    maxMessages,
    checkAndConsume,
    reset,
  };
};

const chatRateLimiter = createRollingRateLimiter({
  windowMs: DEFAULT_WINDOW_MS,
  maxMessages: DEFAULT_MAX_MESSAGES,
});

module.exports = {
  DEFAULT_WINDOW_MS,
  DEFAULT_MAX_MESSAGES,
  createRollingRateLimiter,
  chatRateLimiter,
};
