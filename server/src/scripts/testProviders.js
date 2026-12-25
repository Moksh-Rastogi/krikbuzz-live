const path = require("path");
const assert = require("assert");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const geminiProvider = require("../services/ai/providers/geminiProvider");
const groqProvider = require("../services/ai/providers/groqProvider");
const {
  parseProviderList,
  isInCooldown,
  getRemainingCooldownMs,
  setProviderAdapterOverride,
  resetRouterState,
  getRouterStatus,
  generateCommentaryWithFallback,
} = require("../services/ai/commentaryProviderRouter");

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const makeMockHeaders = (map = {}) => ({
  get: (key) => map[String(key).toLowerCase()] ?? null,
});

const run = async () => {
  const origGroqKey = process.env.GROQ_API_KEY;
  const origGeminiKey = process.env.GEMINI_API_KEY;
  const origProviders = process.env.COMMENTARY_PROVIDERS;

  try {
    // 1. Provider list parsing & env configurability
    assert.deepStrictEqual(parseProviderList(""), ["gemini", "groq"]);
    assert.deepStrictEqual(parseProviderList(" groq , gemini , unknown , groq "), ["groq", "gemini"]);
    record("1. COMMENTARY_PROVIDERS parsing & deduplication", true, "gemini,groq default & custom order");

    // 2. Groq adapter unit tests (missing key, success, 429+Retry-After, 503, 401 secret redaction, malformed JSON, timeout)
    delete process.env.GROQ_API_KEY;
    const groqMissing = await groqProvider.generateText({ prompt: "hi" });
    assert.strictEqual(groqMissing.ok, false);
    assert.strictEqual(groqMissing.reason, "missing_api_key");
    assert.strictEqual(groqMissing.provider, "groq");

    process.env.GROQ_API_KEY = "gsk_FakeUnitTestSecretKey1234567890";
    assert(!groqProvider.redactSecrets(`Bearer ${process.env.GROQ_API_KEY}`).includes(process.env.GROQ_API_KEY));

    const groqOk = await groqProvider.generateText({
      prompt: "One line commentary",
      maxOutputTokens: 40,
      temperature: 0.4,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: makeMockHeaders(),
        json: async () => ({ choices: [{ message: { content: "Crisp single into the gap!" } }] }),
      }),
    });
    assert.strictEqual(groqOk.ok, true);
    assert.strictEqual(groqOk.provider, "groq");
    assert.strictEqual(groqOk.text, "Crisp single into the gap!");

    const groq429 = await groqProvider.generateText({
      prompt: "One line",
      fetchImpl: async () => ({
        ok: false,
        status: 429,
        headers: makeMockHeaders({ "retry-after": "12" }),
      }),
    });
    assert.strictEqual(groq429.ok, false);
    assert.strictEqual(groq429.reason, "quota_exceeded");
    assert.strictEqual(groq429.retryAfterMs, 12000);

    const groq503 = await groqProvider.generateText({
      prompt: "One line",
      fetchImpl: async () => ({ ok: false, status: 503, headers: makeMockHeaders() }),
    });
    assert.strictEqual(groq503.ok, false);
    assert.strictEqual(groq503.reason, "provider_http_503");

    const groqBadJson = await groqProvider.generateText({
      prompt: "One line",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: makeMockHeaders(),
        json: async () => { throw new SyntaxError("bad json"); },
      }),
    });
    assert.strictEqual(groqBadJson.ok, false);
    assert.strictEqual(groqBadJson.reason, "invalid_response");

    const groqTimeout = await groqProvider.generateText({
      prompt: "One line",
      timeoutMs: 60,
      fetchImpl: () => new Promise((res) => setTimeout(() => res({ ok: true, status: 200, headers: makeMockHeaders(), json: async () => ({}) }), 300)),
    });
    assert.strictEqual(groqTimeout.ok, false);
    assert.strictEqual(groqTimeout.reason, "timeout");
    assert(!JSON.stringify(groqTimeout).includes("gsk_FakeUnitTestSecretKey"));
    record("2. Groq OpenAI-compatible adapter (missing/ok/429+Retry-After/503/badJSON/timeout/redaction)", true, "all 7 paths verified");

    // 3. Gemini adapter missing-key safety
    delete process.env.GEMINI_API_KEY;
    const gemMissing = await geminiProvider.generateText({ prompt: "hi" });
    assert.strictEqual(gemMissing.ok, false);
    assert.strictEqual(gemMissing.reason, "missing_api_key");
    assert.strictEqual(gemMissing.provider, "gemini");
    process.env.GEMINI_API_KEY = origGeminiKey;
    record("3. Gemini adapter missing-key safety", true, "missing_api_key without throw");

    // 4. Router: Gemini success -> Groq NOT called
    resetRouterState();
    let geminiCalls = 0;
    let groqCalls = 0;
    setProviderAdapterOverride("gemini", async () => {
      geminiCalls += 1;
      return { ok: true, text: "Four through cover!", provider: "gemini", model: "gemini-3.5-flash-lite", latencyMs: 120 };
    });
    setProviderAdapterOverride("groq", async () => {
      groqCalls += 1;
      return { ok: true, text: "Groq line", provider: "groq", model: "llama-3.1-8b-instant", latencyMs: 80 };
    });
    const rPrimary = await generateCommentaryWithFallback({ prompt: "test" }, { now: 1000 });
    assert.strictEqual(rPrimary.ok, true);
    assert.strictEqual(rPrimary.provider, "gemini");
    assert.strictEqual(geminiCalls, 1);
    assert.strictEqual(groqCalls, 0);
    record("4. Router prefers Gemini & skips Groq on success", true, "gemini=1, groq=0");

    // 5. Router: Gemini 429 -> falls back to Groq + cooldown skips Gemini on next call!
    resetRouterState();
    geminiCalls = 0;
    groqCalls = 0;
    setProviderAdapterOverride("gemini", async () => {
      geminiCalls += 1;
      return { ok: false, reason: "quota_exceeded", httpStatus: 429, retryAfterMs: 45000 };
    });
    setProviderAdapterOverride("groq", async () => {
      groqCalls += 1;
      return { ok: true, text: "Groq fallback line!", provider: "groq", model: "llama-3.1-8b-instant", latencyMs: 90 };
    });
    const rFallback = await generateCommentaryWithFallback({ prompt: "ball 1" }, { now: 10000 });
    assert.strictEqual(rFallback.ok, true);
    assert.strictEqual(rFallback.provider, "groq");
    assert.strictEqual(geminiCalls, 1);
    assert.strictEqual(groqCalls, 1);
    assert.strictEqual(isInCooldown("gemini", 10000), true);
    assert.strictEqual(getRemainingCooldownMs("gemini", 10000), 45000);

    // Next ball 5s later -> Gemini MUST be skipped cleanly (not hammered!)
    const rCooldown = await generateCommentaryWithFallback({ prompt: "ball 2" }, { now: 15000 });
    assert.strictEqual(rCooldown.ok, true);
    assert.strictEqual(rCooldown.provider, "groq");
    assert.strictEqual(geminiCalls, 1, "Gemini in cooldown must NOT be called again");
    assert.strictEqual(groqCalls, 2);
    assert.strictEqual(rCooldown.attempts[0].reason, "cooldown_active");
    record("5. Gemini 429 fallback to Groq + cooldown circuit breaker", true, "retryAfter=45s, next call skipped Gemini");

    // 6. Router: Cooldown expires -> Gemini retried & resets state on success
    setProviderAdapterOverride("gemini", async () => {
      geminiCalls += 1;
      return { ok: true, text: "Gemini recovered!", provider: "gemini", model: "gemini-3.5-flash-lite", latencyMs: 110 };
    });
    const rRecovered = await generateCommentaryWithFallback({ prompt: "ball 3" }, { now: 56000 });
    assert.strictEqual(rRecovered.ok, true);
    assert.strictEqual(rRecovered.provider, "gemini");
    assert.strictEqual(geminiCalls, 2);
    assert.strictEqual(isInCooldown("gemini", 56000), false);
    record("6. Router recovers primary Gemini after cooldown expiry", true, "cooldown cleared on success");

    // 7. Router: Gemini 503, timeout, network error all fall back to Groq
    for (const reason of ["provider_http_503", "timeout", "network_error"]) {
      resetRouterState();
      setProviderAdapterOverride("gemini", async () => ({ ok: false, reason, httpStatus: reason === "provider_http_503" ? 503 : null }));
      setProviderAdapterOverride("groq", async () => ({ ok: true, text: `Fallback on ${reason}`, provider: "groq", model: "llama-3.1-8b-instant" }));
      const rf = await generateCommentaryWithFallback({ prompt: "test" }, { now: 2000 });
      assert.strictEqual(rf.ok, true, `Failed fallback on ${reason}`);
      assert.strictEqual(rf.provider, "groq");
    }
    record("7. Gemini 503 / timeout / network errors trigger Groq fallback", true, "3/3 fallback paths verified");

    // 8. Router: Both providers unavailable -> ok:false with shortest retryAfterMs exposed
    resetRouterState();
    setProviderAdapterOverride("gemini", async () => ({ ok: false, reason: "quota_exceeded", httpStatus: 429, retryAfterMs: 30000 }));
    setProviderAdapterOverride("groq", async () => ({ ok: false, reason: "quota_exceeded", httpStatus: 429, retryAfterMs: 10000 }));
    const rBothDown = await generateCommentaryWithFallback({ prompt: "test" }, { now: 5000 });
    assert.strictEqual(rBothDown.ok, false);
    assert.strictEqual(rBothDown.statusCode, 503);
    assert.strictEqual(rBothDown.retryAfterMs, 10000);
    record("8. Both providers unavailable returns recoverable failure + min retryAfterMs", true, "retryAfterMs=10000");

    // 9. Honest diagnostic of real configured providers (no secrets logged)
    resetRouterState();
    if (origGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroqKey;
    console.log("INFO | Real router config:", JSON.stringify(getRouterStatus()));
  } finally {
    resetRouterState();
    if (origGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroqKey;
    if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origGeminiKey;
    if (origProviders === undefined) delete process.env.COMMENTARY_PROVIDERS;
    else process.env.COMMENTARY_PROVIDERS = origProviders;
  }

  console.log(`PROVIDERS SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("PROVIDER TEST FAILURE:", err);
  process.exit(1);
});
