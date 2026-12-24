const { GoogleGenAI } = require("@google/genai");

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_TIMEOUT_MS = 8000;

let cachedClient = null;
let cachedKey = null;

const getConfiguredApiKey = () => {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === "string" && key.trim() ? key.trim() : null;
};

const getConfiguredModel = (overrideModel) => {
  if (typeof overrideModel === "string" && overrideModel.trim()) {
    return overrideModel.trim();
  }
  const envModel = process.env.GEMINI_MODEL;
  return typeof envModel === "string" && envModel.trim()
    ? envModel.trim()
    : DEFAULT_GEMINI_MODEL;
};

const getGeminiConfig = () => ({
  hasApiKey: Boolean(getConfiguredApiKey()),
  model: getConfiguredModel(),
  defaultTimeoutMs:
    Number(process.env.AI_TIMEOUT_MS) > 0
      ? Number(process.env.AI_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS,
});

// Lazily initializes the @google/genai client so dotenv is guaranteed to be loaded first.
// Re-initializes automatically only if GEMINI_API_KEY changes at runtime (e.g. in tests).
const getClient = () => {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    return null;
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedKey = apiKey;
  }

  return cachedClient;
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
  sanitized = sanitized.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]");
  sanitized = sanitized.replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");
  return sanitized;
};

const extractHttpStatus = (error) => {
  const direct = Number(error?.status ?? error?.statusCode);
  if (Number.isInteger(direct) && direct >= 100 && direct <= 599) {
    return direct;
  }
  const msg = String(error?.message || "");
  const match = msg.match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
};

const classifyGeminiError = (error) => {
  const status = extractHttpStatus(error);
  const msg = redactSecrets(String(error?.message || "")).toLowerCase();
  const name = String(error?.name || "");

  if (
    name === "AbortError" ||
    name === "TimeoutError" ||
    status === 408 ||
    status === 504 ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("aborted")
  ) {
    return {
      reason: "timeout",
      statusCode: 504,
      httpStatus: status,
      message: "AI provider timed out. Please try again.",
    };
  }

  if (
    status === 429 ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota") ||
    msg.includes("rate limit")
  ) {
    return {
      reason: "quota_exceeded",
      statusCode: 503,
      httpStatus: status || 429,
      message: "AI service quota exceeded. Please try again shortly.",
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("invalid api key") ||
    msg.includes("permission_denied") ||
    msg.includes("unauthenticated")
  ) {
    return {
      reason: "invalid_api_key",
      statusCode: 503,
      httpStatus: status,
      message: "AI service API key is invalid or unauthorized.",
    };
  }

  if (status === 404 || msg.includes("not_found") || msg.includes("model is not found")) {
    return {
      reason: "model_not_found",
      statusCode: 502,
      httpStatus: status || 404,
      message: "Configured AI model was not found.",
    };
  }

  if (
    msg.includes("enotfound") ||
    msg.includes("econnrefused") ||
    msg.includes("fetch failed") ||
    msg.includes("network")
  ) {
    return {
      reason: "network_error",
      statusCode: 502,
      httpStatus: status,
      message: "Unable to reach AI provider.",
    };
  }

  return {
    reason: status ? `provider_http_${status}` : "provider_error",
    statusCode: 502,
    httpStatus: status,
    message: "AI provider failed to generate a response.",
  };
};

/**
 * Reusable Gemini text-generation wrapper powered by the official @google/genai SDK.
 * Never throws and never exposes or logs GEMINI_API_KEY.
 */
const generateText = async ({
  prompt,
  systemInstruction,
  temperature,
  maxOutputTokens,
  timeoutMs,
  model,
  responseMimeType,
  responseSchema,
} = {}) => {
  const startedAt = Date.now();
  const targetModel = getConfiguredModel(model);

  if (typeof prompt !== "string" || !prompt.trim()) {
    return {
      ok: false,
      text: null,
      reason: "invalid_prompt",
      statusCode: 400,
      httpStatus: null,
      message: "Prompt cannot be empty.",
      model: targetModel,
      latencyMs: Date.now() - startedAt,
    };
  }

  const client = getClient();
  if (!client) {
    return {
      ok: false,
      text: null,
      reason: "missing_api_key",
      statusCode: 503,
      httpStatus: null,
      message: "AI service is not configured.",
      model: targetModel,
      latencyMs: Date.now() - startedAt,
    };
  }

  const effectiveTimeoutMs =
    Number(timeoutMs) > 0 ? Number(timeoutMs) : getGeminiConfig().defaultTimeoutMs;

  const controller = new AbortController();
  let timerId;

  const config = { abortSignal: controller.signal };
  if (typeof systemInstruction === "string" && systemInstruction.trim()) {
    config.systemInstruction = systemInstruction.trim();
  }
  if (typeof temperature === "number") {
    config.temperature = temperature;
  }
  if (Number.isInteger(maxOutputTokens) && maxOutputTokens > 0) {
    config.maxOutputTokens = maxOutputTokens;
  }
  if (typeof responseMimeType === "string" && responseMimeType.trim()) {
    config.responseMimeType = responseMimeType.trim();
  }
  if (responseSchema && typeof responseSchema === "object") {
    config.responseSchema = responseSchema;
  }

  try {
    const requestPromise = client.models.generateContent({
      model: targetModel,
      contents: prompt,
      config,
    });

    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        controller.abort();
        const err = new Error("Gemini request timed out");
        err.name = "TimeoutError";
        reject(err);
      }, effectiveTimeoutMs);
    });

    const response = await Promise.race([requestPromise, timeoutPromise]);
    const text = response?.text;

    if (typeof text !== "string" || !text.trim()) {
      return {
        ok: false,
        text: null,
        reason: "invalid_response",
        statusCode: 502,
        httpStatus: 200,
        message: "AI provider returned an invalid response.",
        model: targetModel,
        latencyMs: Date.now() - startedAt,
      };
    }

    return {
      ok: true,
      text,
      reason: null,
      statusCode: 200,
      httpStatus: 200,
      message: null,
      model: targetModel,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const classified = classifyGeminiError(error);
    return {
      ok: false,
      text: null,
      reason: classified.reason,
      statusCode: classified.statusCode,
      httpStatus: classified.httpStatus,
      message: classified.message,
      model: targetModel,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timerId);
  }
};

/**
 * Safe minimal connectivity check using the configured GEMINI_API_KEY and GEMINI_MODEL.
 * Never returns or logs the API key.
 */
const testGeminiConnectivity = async ({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  const result = await generateText({
    prompt: "Reply with exactly the single word OK.",
    temperature: 0,
    maxOutputTokens: 16,
    timeoutMs,
  });

  return {
    ok: result.ok,
    model: result.model,
    reply: result.ok ? result.text.trim() : null,
    latencyMs: result.latencyMs,
    reason: result.reason,
    statusCode: result.statusCode,
    httpStatus: result.httpStatus,
    message: result.message,
  };
};

module.exports = {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_TIMEOUT_MS,
  getGeminiConfig,
  redactSecrets,
  classifyGeminiError,
  generateText,
  testGeminiConnectivity,
};
