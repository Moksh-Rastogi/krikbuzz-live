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
  // Collapse separators inside obfuscated words like "f.u.c.k" -> "fuck" on a secondary view.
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
 * Modular content moderation wrapper.
 * Runs synchronously before persistence or Socket.IO broadcasting.
 * Can later be extended to call an external moderation API without changing callers.
 */
const moderateMessage = (text) => {
  if (typeof text !== "string" || !text.trim()) {
    return {
      allowed: false,
      category: "invalid",
      reason: "Message cannot be empty",
    };
  }

  // Spam checks
  const urls = text.match(URL_REGEX) || [];
  if (urls.length >= 2) {
    return {
      allowed: false,
      category: "spam",
      reason: "Message contains too many links",
    };
  }

  if (REPEATED_CHAR_REGEX.test(text)) {
    return {
      allowed: false,
      category: "spam",
      reason: "Message contains excessive repeated characters",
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
      };
    }

    // Catch simple obfuscations (e.g., "f.u.c.k") for terms >= 4 chars
    if (cleanTerm.length >= 4 && squished.includes(cleanTerm)) {
      const barePattern = new RegExp(`\\b${escapeRegex(cleanTerm)}\\b`, "i");
      // Only trigger squished check when punctuation/space obfuscation was actually present
      if (!barePattern.test(collapsed) && /[^a-zA-Z0-9\s]/.test(text)) {
        return {
          allowed: false,
          category: "abuse",
          reason: "Message contains prohibited language",
        };
      }
    }
  }

  return {
    allowed: true,
    category: null,
    reason: null,
  };
};

module.exports = {
  moderateMessage,
  DEFAULT_BLOCKED_TERMS,
};
