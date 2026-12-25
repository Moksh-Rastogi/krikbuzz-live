const geminiProvider = require("./providers/geminiProvider");
const groqProvider = require("./providers/groqProvider");

const DEFAULT_COMMENTARY_PROVIDERS = ["gemini", "groq"];
const QUOTA_BACKOFF_STEPS_MS = [30000, 60000, 120000, 300000];
const TRANSIENT_BACKOFF_STEPS_MS = [15000, 30000, 60000];
const TRANSIENT_FAILURE_THRESHOLD = 2;

const BUILTIN_PROVIDERS = {
  gemini: geminiProvider,
  groq: groqProvider,
};

const adapterOverrides = new Map(); // providerName -> async fn
const circuitState = new Map(); // providerName -> { consecutiveQuota, consecutiveTransient, cooldownUntil, lastReason, lastStatus }

const getProviderState = (name) => {
  if (!circuitState.has(name)) {
    circuitState.set(name, {
      consecutiveQuota: 0,
      consecutiveTransient: 0,
      cooldownUntil: 0,
      lastReason: null,
      lastStatus: null,
    });
  }
  return circuitState.get(name);
};

const parseProviderList = (raw = process.env.COMMENTARY_PROVIDERS) => {
  if (typeof raw !== "string" || !raw.trim()) {
    return [...DEFAULT_COMMENTARY_PROVIDERS];
  }
  const seen = new Set();
  const list = [];
  for (const entry of raw.split(",")) {
    const name = entry.trim().toLowerCase();
    if (!name || seen.has(name)) continue;
    if (BUILTIN_PROVIDERS[name] || adapterOverrides.has(name)) {
      seen.add(name);
      list.push(name);
    }
  }
  return list.length > 0 ? list : [...DEFAULT_COMMENTARY_PROVIDERS];
};

const isFallbackEligibleReason = (reason) => {
  if (!reason) return false;
  return (
    reason === "quota_exceeded" ||
    reason === "timeout" ||
    reason === "network_error" ||
    reason === "missing_api_key" ||
    reason === "invalid_api_key" ||
    reason === "provider_http_500" ||
    reason === "provider_http_502" ||
    reason === "provider_http_503" ||
    reason === "provider_http_504"
  );
};

const recordSuccess = (name) => {
  const st = getProviderState(name);
  st.consecutiveQuota = 0;
  st.consecutiveTransient = 0;
  st.cooldownUntil = 0;
  st.lastReason = null;
  st.lastStatus = 200;
};

const recordFailure = (name, result, now = Date.now()) => {
  const st = getProviderState(name);
  const reason = result?.reason || "provider_error";
  st.lastReason = reason;
  st.lastStatus = result?.httpStatus ?? result?.statusCode ?? null;

  if (reason === "quota_exceeded") {
    const stepIdx = Math.min(st.consecutiveQuota, QUOTA_BACKOFF_STEPS_MS.length - 1);
    const defaultDelay = QUOTA_BACKOFF_STEPS_MS[stepIdx];
    const delayMs =
      typeof result?.retryAfterMs === "number" && result.retryAfterMs > 0
        ? Math.min(result.retryAfterMs, 600000)
        : defaultDelay;
    st.consecutiveQuota += 1;
    st.cooldownUntil = now + delayMs;
    return delayMs;
  }

  if (reason === "missing_api_key") {
    // Do not latch a long cooldown so tests/env changes take effect immediately.
    st.cooldownUntil = 0;
    return 0;
  }

  if (
    reason === "timeout" ||
    reason === "network_error" ||
    reason === "provider_http_500" ||
    reason === "provider_http_502" ||
    reason === "provider_http_503" ||
    reason === "provider_http_504"
  ) {
    st.consecutiveTransient += 1;
    if (st.consecutiveTransient >= TRANSIENT_FAILURE_THRESHOLD || reason === "provider_http_503") {
      const stepIdx = Math.min(
        Math.max(0, st.consecutiveTransient - 1),
        TRANSIENT_BACKOFF_STEPS_MS.length - 1
      );
      const delayMs =
        typeof result?.retryAfterMs === "number" && result.retryAfterMs > 0
          ? Math.min(result.retryAfterMs, 300000)
          : TRANSIENT_BACKOFF_STEPS_MS[stepIdx];
      st.cooldownUntil = now + delayMs;
      return delayMs;
    }
    return 0;
  }

  return 0;
};

const isInCooldown = (name, now = Date.now()) => {
  const st = getProviderState(name);
  return st.cooldownUntil > now;
};

const getRemainingCooldownMs = (name, now = Date.now()) => {
  const st = getProviderState(name);
  return Math.max(0, st.cooldownUntil - now);
};

const setProviderAdapterOverride = (name, fn) => {
  const key = String(name).trim().toLowerCase();
  if (typeof fn === "function") {
    adapterOverrides.set(key, fn);
  } else {
    adapterOverrides.delete(key);
  }
};

const resetRouterState = () => {
  circuitState.clear();
  adapterOverrides.clear();
};

const getRouterStatus = (now = Date.now()) => {
  const providers = parseProviderList();
  return providers.map((name) => {
    const st = getProviderState(name);
    const adapter = BUILTIN_PROVIDERS[name];
    return {
      provider: name,
      configured: adapterOverrides.has(name) || Boolean(adapter?.isConfigured?.()),
      model: adapter?.getModel?.() || null,
      inCooldown: st.cooldownUntil > now,
      cooldownRemainingMs: Math.max(0, st.cooldownUntil - now),
      consecutiveQuota: st.consecutiveQuota,
      consecutiveTransient: st.consecutiveTransient,
      lastReason: st.lastReason,
    };
  });
};

/**
 * Generates commentary text using ordered providers (default: Gemini -> Groq).
 * Respects per-provider cooldowns/circuit breakers so quota-exhausted providers
 * are not repeatedly hammered.
 * Never throws; never logs API keys.
 */
const generateCommentaryWithFallback = async (params = {}, { now = Date.now() } = {}) => {
  const providers = parseProviderList(params.providers);
  const attempts = [];
  let minRetryAfterMs = null;

  const trackRetryAfter = (ms) => {
    if (typeof ms === "number" && ms > 0) {
      if (minRetryAfterMs === null || ms < minRetryAfterMs) {
        minRetryAfterMs = ms;
      }
    }
  };

  for (const name of providers) {
    const overrideFn = adapterOverrides.get(name);
    const builtin = BUILTIN_PROVIDERS[name];
    if (!overrideFn && !builtin) {
      continue;
    }

    if (isInCooldown(name, now)) {
      const remainingMs = getRemainingCooldownMs(name, now);
      trackRetryAfter(remainingMs);
      attempts.push({
        provider: name,
        skipped: true,
        reason: "cooldown_active",
        retryAfterMs: remainingMs,
      });
      continue;
    }

    if (!overrideFn && !builtin.isConfigured()) {
      attempts.push({
        provider: name,
        skipped: true,
        reason: "missing_api_key",
        retryAfterMs: null,
      });
      continue;
    }

    let result;
    try {
      const fn = overrideFn || builtin.generateText;
      result = await fn({
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
        timeoutMs: params.timeoutMs,
      });
    } catch {
      result = {
        ok: false,
        text: null,
        provider: name,
        model: builtin?.getModel?.() || null,
        reason: "provider_exception",
        statusCode: 502,
        httpStatus: null,
        retryAfterMs: null,
        message: "AI provider exception.",
        latencyMs: 0,
      };
    }

    if (result && result.ok && typeof result.text === "string" && result.text.trim()) {
      recordSuccess(name);
      attempts.push({
        provider: name,
        skipped: false,
        ok: true,
        reason: null,
        model: result.model || builtin?.getModel?.() || null,
        latencyMs: result.latencyMs ?? 0,
      });
      return {
        ok: true,
        text: result.text,
        provider: result.provider || name,
        model: result.model || builtin?.getModel?.() || null,
        reason: null,
        statusCode: 200,
        retryAfterMs: null,
        latencyMs: result.latencyMs ?? 0,
        attempts,
      };
    }

    const reason = result?.reason || "provider_error";
    const cooldownAppliedMs = recordFailure(name, result, now);
    trackRetryAfter(result?.retryAfterMs || cooldownAppliedMs);
    attempts.push({
      provider: name,
      skipped: false,
      ok: false,
      reason,
      httpStatus: result?.httpStatus ?? null,
      retryAfterMs: result?.retryAfterMs || cooldownAppliedMs || null,
      latencyMs: result?.latencyMs ?? 0,
    });

    if (!isFallbackEligibleReason(reason)) {
      break;
    }
  }

  const lastFailure = [...attempts].reverse().find((a) => !a.skipped && !a.ok);
  const allMissingKeys =
    attempts.length > 0 && attempts.every((a) => a.reason === "missing_api_key");
  const allCooldown =
    attempts.length > 0 &&
    attempts.every((a) => a.reason === "cooldown_active" || a.reason === "missing_api_key");
  const finalReason =
    lastFailure?.reason ||
    (allMissingKeys
      ? "missing_api_key"
      : allCooldown
        ? "providers_unavailable"
        : "all_providers_failed");

  return {
    ok: false,
    text: null,
    provider: null,
    model: null,
    reason: finalReason,
    statusCode: 503,
    retryAfterMs: minRetryAfterMs,
    latencyMs: 0,
    attempts,
  };
};

module.exports = {
  DEFAULT_COMMENTARY_PROVIDERS,
  QUOTA_BACKOFF_STEPS_MS,
  TRANSIENT_BACKOFF_STEPS_MS,
  parseProviderList,
  isInCooldown,
  getRemainingCooldownMs,
  setProviderAdapterOverride,
  resetRouterState,
  getRouterStatus,
  generateCommentaryWithFallback,
};
