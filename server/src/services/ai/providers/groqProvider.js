const PROVIDER_NAME = "groq";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
const DEFAULT_GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 10000;

const getConfiguredApiKey = () => {
  const key = process.env.GROQ_API_KEY;
  return typeof key === "string" && key.trim() ? key.trim() : null;
};

const isConfigured = () => Boolean(getConfiguredApiKey());

const getModel = (overrideModel) => {
  if (typeof overrideModel === "string" && overrideModel.trim()) {
    return overrideModel.trim();
  }
  const envModel = process.env.GROQ_MODEL;
  return typeof envModel === "string" && envModel.trim()
    ? envModel.trim()
    : DEFAULT_GROQ_MODEL;
};

const getEndpoint = () => {
  const envEndpoint = process.env.GROQ_API_URL;
  return typeof envEndpoint === "string" && envEndpoint.trim()
    ? envEndpoint.trim()
    : DEFAULT_GROQ_ENDPOINT;
};

const redactSecrets = (text) => {
  if (typeof text !== "string") {
    return "";
  }
  let sanitized = text;
  const apiKey = getConfiguredApiKey();
  if (apiKey) {
    sanitized = sanitized.split(apiKey).join("[REDACTED]");
  }
  sanitized = sanitized.replace(/gsk_[0-9A-Za-z_-]{16,}/g, "[REDACTED]");
  return sanitized;
};

const parseRetryAfterMs = (headerValue, now = Date.now()) => {
  if (typeof headerValue !== "string" || !headerValue.trim()) {
    return null;
  }
  const trimmed = headerValue.trim();

  // Standard numeric seconds (integer or float)
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number.parseFloat(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1000);
    }
  }

  // HTTP-date format
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - now);
  }

  return null;
};

const classifyGroqStatus = (httpStatus) => {
  if (httpStatus === 429) {
    return {
      reason: "quota_exceeded",
      statusCode: 503,
      message: "AI service quota exceeded. Please try again shortly.",
    };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return {
      reason: "invalid_api_key",
      statusCode: 503,
      message: "AI service API key is invalid or unauthorized.",
    };
  }
  if (httpStatus === 404) {
    return {
      reason: "model_not_found",
      statusCode: 502,
      message: "Configured AI model was not found.",
    };
  }
  if (httpStatus === 408 || httpStatus === 504) {
    return {
      reason: "timeout",
      statusCode: 504,
      message: "AI provider timed out. Please try again.",
    };
  }
  if (httpStatus === 503 || httpStatus === 502 || httpStatus === 500) {
    return {
      reason: `provider_http_${httpStatus}`,
      statusCode: 503,
      message: "AI provider temporarily unavailable.",
    };
  }
  return {
    reason: `provider_http_${httpStatus}`,
    statusCode: 502,
    message: "AI provider failed to generate a response.",
  };
};

/**
 * Groq OpenAI-compatible provider adapter using native fetch (zero new dependencies).
 * Never throws and never exposes or logs GROQ_API_KEY.
 */
const generateText = async ({
  prompt,
  systemInstruction,
  temperature,
  maxOutputTokens,
  timeoutMs,
  model,
  fetchImpl,
} = {}) => {
  const startedAt = Date.now();
  const targetModel = getModel(model);

  if (typeof prompt !== "string" || !prompt.trim()) {
    return {
      ok: false,
      text: null,
      provider: PROVIDER_NAME,
      model: targetModel,
      reason: "invalid_prompt",
      statusCode: 400,
      httpStatus: null,
      retryAfterMs: null,
      message: "Prompt cannot be empty.",
      latencyMs: Date.now() - startedAt,
    };
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    return {
      ok: false,
      text: null,
      provider: PROVIDER_NAME,
      model: targetModel,
      reason: "missing_api_key",
      statusCode: 503,
      httpStatus: null,
      retryAfterMs: null,
      message: "Groq API key is not configured.",
      latencyMs: Date.now() - startedAt,
    };
  }

  const effectiveTimeoutMs =
    Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;

  const messages = [];
  if (typeof systemInstruction === "string" && systemInstruction.trim()) {
    messages.push({ role: "system", content: systemInstruction.trim() });
  }
  messages.push({ role: "user", content: prompt });

  const body = {
    model: targetModel,
    messages,
  };
  if (typeof temperature === "number") {
    body.temperature = temperature;
  }
  if (Number.isInteger(maxOutputTokens) && maxOutputTokens > 0) {
    body.max_tokens = maxOutputTokens;
  }

  const controller = new AbortController();
  let timerId;
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : fetch;

  try {
    const requestPromise = doFetch(getEndpoint(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        controller.abort();
        const err = new Error("Groq request timed out");
        err.name = "TimeoutError";
        reject(err);
      }, effectiveTimeoutMs);
    });

    const response = await Promise.race([requestPromise, timeoutPromise]);
    const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"));

    if (!response.ok) {
      const classified = classifyGroqStatus(response.status);
      return {
        ok: false,
        text: null,
        provider: PROVIDER_NAME,
        model: targetModel,
        reason: classified.reason,
        statusCode: classified.statusCode,
        httpStatus: response.status,
        retryAfterMs,
        message: classified.message,
        latencyMs: Date.now() - startedAt,
      };
    }

    let data;
    try {
      data = await response.json();
    } catch {
      return {
        ok: false,
        text: null,
        provider: PROVIDER_NAME,
        model: targetModel,
        reason: "invalid_response",
        statusCode: 502,
        httpStatus: response.status,
        retryAfterMs: null,
        message: "AI provider returned malformed JSON.",
        latencyMs: Date.now() - startedAt,
      };
    }

    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      return {
        ok: false,
        text: null,
        provider: PROVIDER_NAME,
        model: targetModel,
        reason: "invalid_response",
        statusCode: 502,
        httpStatus: response.status,
        retryAfterMs: null,
        message: "AI provider returned an invalid response.",
        latencyMs: Date.now() - startedAt,
      };
    }

    return {
      ok: true,
      text,
      provider: PROVIDER_NAME,
      model: targetModel,
      reason: null,
      statusCode: 200,
      httpStatus: response.status,
      retryAfterMs: null,
      message: null,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const safeMsg = redactSecrets(String(error?.message || "")).toLowerCase();
    const isTimeout =
      error?.name === "AbortError" ||
      error?.name === "TimeoutError" ||
      safeMsg.includes("timed out") ||
      safeMsg.includes("timeout") ||
      safeMsg.includes("aborted");

    return {
      ok: false,
      text: null,
      provider: PROVIDER_NAME,
      model: targetModel,
      reason: isTimeout ? "timeout" : "network_error",
      statusCode: isTimeout ? 504 : 502,
      httpStatus: null,
      retryAfterMs: null,
      message: isTimeout
        ? "AI provider timed out. Please try again."
        : "Unable to reach AI provider.",
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timerId);
  }
};

module.exports = {
  PROVIDER_NAME,
  DEFAULT_GROQ_MODEL,
  DEFAULT_GROQ_ENDPOINT,
  DEFAULT_TIMEOUT_MS,
  isConfigured,
  getModel,
  redactSecrets,
  parseRetryAfterMs,
  generateText,
};
