const geminiService = require("../../geminiService");

const PROVIDER_NAME = "gemini";

const isConfigured = () => geminiService.getGeminiConfig().hasApiKey;

const getModel = (overrideModel) => {
  if (typeof overrideModel === "string" && overrideModel.trim()) {
    return overrideModel.trim();
  }
  return geminiService.getGeminiConfig().model;
};

/**
 * Gemini provider adapter reusing existing @google/genai service.
 * Keeps Ask the Match and Chat Moderation behavior completely unchanged.
 */
const generateText = async ({
  prompt,
  systemInstruction,
  temperature,
  maxOutputTokens,
  timeoutMs,
  model,
} = {}) => {
  const result = await geminiService.generateText({
    prompt,
    systemInstruction,
    temperature,
    maxOutputTokens,
    timeoutMs,
    model,
  });

  return {
    ok: Boolean(result.ok),
    text: result.text || null,
    provider: PROVIDER_NAME,
    model: result.model || getModel(model),
    reason: result.reason || null,
    statusCode: result.statusCode || (result.ok ? 200 : 502),
    httpStatus: result.httpStatus ?? null,
    retryAfterMs: result.retryAfterMs ?? null,
    message: result.message || null,
    latencyMs: result.latencyMs ?? 0,
  };
};

module.exports = {
  PROVIDER_NAME,
  isConfigured,
  getModel,
  generateText,
};
