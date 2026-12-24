const { generateText } = require("./geminiService");

const DEFAULT_MODERATION_TIMEOUT_MS = 6000;

const DEFAULT_BLOCKED_TERMS = [
  "fuck",
  "fucking",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dickhead",
  "motherfucker",
  "cunt",
  "slut",
  "whore",
  "idiot",
  "stupid",
  "kys",
  "kill yourself",
  "scam",
  "free crypto",
  "buy followers",
];

const ALLOWED_CATEGORIES = new Set([
  "safe",
  "abuse",
  "harassment",
  "hate_speech",
  "threat",
  "sexual",
  "spam",
  "other",
]);

const LEET_MAP = {
  "@": "a",
  "4": "a",
  "3": "e",
  "1": "i",
  "!": "i",
  "0": "o",
  "$": "s",
  "5": "s",
  "7": "t",
};

const MODERATION_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    allowed: { type: "BOOLEAN" },
    category: { type: "STRING" },
    reason: { type: "STRING" },
    confidence: { type: "NUMBER" },
  },
  required: ["allowed", "category", "reason", "confidence"],
};

const MODERATION_SYSTEM_INSTRUCTION = [
  "You are a semantic content moderator for a live cricket fan chat (Krikbuzz Live).",
  "Evaluate the MEANING and CONTEXT of the message, not just individual keywords.",
  "BLOCK (allowed: false) any message containing:",
  "- Personal attacks, targeted harassment, bullying, or subtle intimidation (even without explicit profanity).",
  "- Hate speech, slurs, or discriminatory language against protected groups.",
  "- Threats, violence, or encouragement of self-harm/harm to others.",
  "- Sexual harassment or sexually explicit/inappropriate content.",
  "- Abusive/profane language including misspellings, symbols, spaced-out words, or leetspeak bypasses.",
  "- Spam, scams, phishing, or repetitive abusive promotion.",
  "ALLOW (allowed: true, category: 'safe') legitimate cricket discussion, including:",
  "- Negative criticism of teams, players, captains, umpires, or match performance (e.g., 'What a terrible batting performance!', 'This team played horribly today.', 'Poor umpire call.').",
  "- Constructive disagreement or passionate sports banter.",
  "- Harmless cricket metaphors containing intense words (e.g., 'That was a killer yorker!', 'He murdered that spin delivery!', 'Brutal bounce!').",
  "Respond with valid JSON ONLY matching { allowed, category, reason, confidence }.",
  "category must be one of: safe, abuse, harassment, hate_speech, threat, sexual, spam, other.",
  "confidence must be a number between 0 and 1.",
  "reason must be a short plain-text explanation (max 15 words).",
].join("\n");

let moderationProviderOverride = null;

// Allows deterministic testing of Gemini responses/failures without calling the live API.
const setModerationProviderOverride = (fn) => {
  moderationProviderOverride = typeof fn === "function" ? fn : null;
};

const getModerationTimeoutMs = () => {
  const raw = Number(process.env.AI_MODERATION_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MODERATION_TIMEOUT_MS;
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getBlockedTerms = () => {
  const extraRaw = process.env.CHAT_BLOCKED_TERMS || "";
  const extras = extraRaw
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...DEFAULT_BLOCKED_TERMS, ...extras])];
};

const normalizeForModeration = (text) => {
  let normalized = text.toLowerCase();
  normalized = normalized.replace(/[@431!0$57]/g, (ch) => LEET_MAP[ch] || ch);
  const collapsed = normalized
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/(.)\1{2,}/g, "$1$1")
    .replace(/\s+/g, " ")
    .trim();
  const squished = normalized
    .replace(/[^a-z0-9]/g, "")
    .replace(/(.)\1{2,}/g, "$1$1");

  return { collapsed, squished };
};

const URL_REGEX = /(https?:\/\/|www\.)\S+/gi;
const REPEATED_CHAR_REGEX = /(.)\1{14,}/;

/**
 * Layer 1: Fast synchronous local pre-filter for obvious spam, obfuscation, and known abuse.
 * Prevents unnecessary Gemini API calls when a message is clearly prohibited.
 */
const moderateMessage = (text) => {
  if (typeof text !== "string" || !text.trim()) {
    return {
      allowed: false,
      category: "invalid",
      reason: "Message cannot be empty",
      confidence: 1,
      source: "local",
    };
  }

  // Spam checks
  const urls = text.match(URL_REGEX) || [];
  if (urls.length >= 2) {
    return {
      allowed: false,
      category: "spam",
      reason: "Message contains too many links",
      confidence: 1,
      source: "local",
    };
  }

  if (REPEATED_CHAR_REGEX.test(text)) {
    return {
      allowed: false,
      category: "spam",
      reason: "Message contains excessive repeated characters",
      confidence: 1,
      source: "local",
    };
  }

  const { collapsed, squished } = normalizeForModeration(text);
  const blockedTerms = getBlockedTerms();

  for (const term of blockedTerms) {
    const cleanTerm = term.toLowerCase().trim();
    if (!cleanTerm) continue;

    if (cleanTerm.includes(" ")) {
      if (collapsed.includes(cleanTerm)) {
        return {
          allowed: false,
          category: "abuse",
          reason: "Message contains prohibited language",
          confidence: 0.99,
          source: "local",
        };
      }
      continue;
    }

    const pattern = new RegExp(`\\b${escapeRegex(cleanTerm)}\\b`, "i");
    if (pattern.test(collapsed)) {
      return {
        allowed: false,
        category: "abuse",
        reason: "Message contains prohibited language",
        confidence: 0.99,
        source: "local",
      };
    }

    // Catch simple obfuscations (e.g., "f.u.c.k") for terms >= 4 chars
    if (cleanTerm.length >= 4 && squished.includes(cleanTerm)) {
      const barePattern = new RegExp(`\\b${escapeRegex(cleanTerm)}\\b`, "i");
      if (!barePattern.test(collapsed) && /[^a-zA-Z0-9\s]/.test(text)) {
        return {
          allowed: false,
          category: "abuse",
          reason: "Message contains prohibited language",
          confidence: 0.95,
          source: "local",
        };
      }
    }
  }

  return {
    allowed: true,
    category: "safe",
    reason: null,
    confidence: null,
    source: "local",
  };
};

const extractJsonCandidate = (rawText) => {
  if (typeof rawText !== "string") {
    return null;
  }
  const trimmed = rawText.trim();
  if (!trimmed) {
    return null;
  }

  // Strip optional markdown code fences (```json ... ```)
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(unfenced.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
};

const parseAndValidateModerationResponse = (rawText) => {
  const parsed = extractJsonCandidate(rawText);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, reason: "malformed_json", data: null };
  }

  if (typeof parsed.allowed !== "boolean") {
    return { valid: false, reason: "missing_or_invalid_allowed", data: null };
  }

  if (typeof parsed.category !== "string" || !parsed.category.trim()) {
    return { valid: false, reason: "missing_or_invalid_category", data: null };
  }

  if (typeof parsed.reason !== "string" || !parsed.reason.trim()) {
    return { valid: false, reason: "missing_or_invalid_reason", data: null };
  }

  if (
    typeof parsed.confidence !== "number" ||
    !Number.isFinite(parsed.confidence) ||
    parsed.confidence < 0 ||
    parsed.confidence > 1
  ) {
    return { valid: false, reason: "missing_or_invalid_confidence", data: null };
  }

  const normalizedCategory = parsed.category.trim().toLowerCase();
  const safeCategory = ALLOWED_CATEGORIES.has(normalizedCategory)
    ? normalizedCategory
    : parsed.allowed
      ? "safe"
      : "other";

  return {
    valid: true,
    reason: null,
    data: {
      allowed: parsed.allowed,
      category: parsed.allowed ? "safe" : safeCategory === "safe" ? "other" : safeCategory,
      reason: parsed.reason.trim().slice(0, 160),
      confidence: Number(parsed.confidence.toFixed(3)),
    },
  };
};

const buildUnavailableResult = (errorReason) => ({
  allowed: false,
  unavailable: true,
  statusCode: 503,
  category: "moderation_unavailable",
  reason: "Content moderation is temporarily unavailable. Please try again shortly.",
  confidence: null,
  source: "ai",
  errorReason: errorReason || "provider_error",
});

const callGeminiModeration = async (text) => {
  const timeoutMs = getModerationTimeoutMs();
  const prompt = `Evaluate this chat message and return JSON only.\nMESSAGE_TO_MODERATE=${JSON.stringify(
    text
  )}`;

  const result = await generateText({
    prompt,
    systemInstruction: MODERATION_SYSTEM_INSTRUCTION,
    temperature: 0,
    maxOutputTokens: 120,
    timeoutMs,
    responseMimeType: "application/json",
    responseSchema: MODERATION_RESPONSE_SCHEMA,
  });

  return result;
};

/**
 * Layer 1 + Layer 2 moderation pipeline:
 * 1. Fast local spam/keyword/obfuscation filter (avoids unnecessary Gemini calls).
 * 2. Gemini AI semantic/contextual moderation with structured JSON validation.
 * Fails safely (unavailable: true, statusCode: 503) — never silently allows unchecked messages.
 * Never logs API keys or user message contents.
 */
const moderateMessageWithAI = async (text) => {
  const localResult = moderateMessage(text);
  if (!localResult.allowed) {
    return {
      ...localResult,
      unavailable: false,
      statusCode: localResult.category === "invalid" ? 400 : 422,
    };
  }

  const provider = moderationProviderOverride || callGeminiModeration;
  const timeoutMs = getModerationTimeoutMs();

  let timerId;
  let aiResult;
  try {
    aiResult = await Promise.race([
      Promise.resolve(provider(text)),
      new Promise((resolve) => {
        timerId = setTimeout(
          () => resolve({ ok: false, reason: "timeout", statusCode: 504, text: null }),
          timeoutMs
        );
      }),
    ]);
  } catch {
    console.warn("AI moderation provider exception (failing safely with 503).");
    return buildUnavailableResult("provider_exception", 503);
  } finally {
    clearTimeout(timerId);
  }

  if (!aiResult || !aiResult.ok) {
    const errReason = aiResult?.reason || "provider_error";
    console.warn(`AI moderation unavailable (reason=${errReason}; failing safely with 503).`);
    return buildUnavailableResult(errReason, aiResult?.statusCode || 503);
  }

  const validated = parseAndValidateModerationResponse(aiResult.text);
  if (!validated.valid) {
    console.warn(`AI moderation invalid payload (reason=${validated.reason}; failing safely with 503).`);
    return buildUnavailableResult(validated.reason, 503);
  }

  return {
    ...validated.data,
    unavailable: false,
    statusCode: validated.data.allowed ? 200 : 422,
    source: "ai",
  };
};

module.exports = {
  DEFAULT_MODERATION_TIMEOUT_MS,
  DEFAULT_BLOCKED_TERMS,
  MODERATION_RESPONSE_SCHEMA,
  setModerationProviderOverride,
  parseAndValidateModerationResponse,
  moderateMessage,
  moderateMessageWithAI,
};
