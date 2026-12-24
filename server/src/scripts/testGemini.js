const path = require("path");
const assert = require("assert");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const {
  getGeminiConfig,
  classifyGeminiError,
  redactSecrets,
  generateText,
  testGeminiConnectivity,
} = require("../services/geminiService");

const run = async () => {
  const origKey = process.env.GEMINI_API_KEY;

  // 1. Verify configuration without logging secret values
  const cfg = getGeminiConfig();
  console.log(`CONFIG | hasApiKey=${cfg.hasApiKey} model=${cfg.model} defaultTimeoutMs=${cfg.defaultTimeoutMs}`);
  assert(cfg.hasApiKey, "GEMINI_API_KEY is missing in server/.env");

  // 2. Unit checks for secret redaction and error classification
  const fakeSecret = "AIzaSyFakeKeyForUnitTesting1234567890";
  assert(!redactSecrets(`failed with key=${fakeSecret}`).includes(fakeSecret));
  assert.strictEqual(classifyGeminiError({ status: 429, message: "RESOURCE_EXHAUSTED" }).reason, "quota_exceeded");
  assert.strictEqual(classifyGeminiError({ status: 403, message: "API_KEY_INVALID" }).reason, "invalid_api_key");
  assert.strictEqual(classifyGeminiError({ status: 404, message: "model not found" }).reason, "model_not_found");
  assert.strictEqual(classifyGeminiError({ name: "TimeoutError", message: "timed out" }).reason, "timeout");
  assert.strictEqual(classifyGeminiError({ message: "fetch failed" }).reason, "network_error");
  console.log("PASS | Error classification & secret redaction checks");

  // 3. Verify missing key fails safely without throwing
  delete process.env.GEMINI_API_KEY;
  const missingRes = await generateText({ prompt: "Hello" });
  assert.strictEqual(missingRes.ok, false);
  assert.strictEqual(missingRes.reason, "missing_api_key");
  assert.strictEqual(missingRes.statusCode, 503);
  console.log("PASS | Missing GEMINI_API_KEY handled safely (503 missing_api_key)");

  // 4. Live connectivity test with configured key and model
  process.env.GEMINI_API_KEY = origKey;
  const conn = await testGeminiConnectivity({ timeoutMs: 10000 });
  console.log(
    `${conn.ok ? "PASS" : "FAIL"} | Live Gemini connectivity (model=${conn.model}, latencyMs=${conn.latencyMs}, httpStatus=${conn.httpStatus})`
  );
  if (conn.ok) {
    console.log(`REPLY | "${conn.reply}"`);
  } else {
    console.log(`DETAIL | reason=${conn.reason} statusCode=${conn.statusCode} message="${conn.message}"`);
  }

  // 5. Verify invalid API key is classified cleanly without leaking key
  process.env.GEMINI_API_KEY = "AIzaSyInvalidKeyTest00000000000000000";
  const badKeyRes = await generateText({ prompt: "Reply OK", timeoutMs: 8000 });
  process.env.GEMINI_API_KEY = origKey;
  assert.strictEqual(badKeyRes.ok, false);
  assert(!JSON.stringify(badKeyRes).includes("AIzaSyInvalidKeyTest"));
  console.log(
    `PASS | Invalid API key handled safely (reason=${badKeyRes.reason}, statusCode=${badKeyRes.statusCode}, no secret leaked)`
  );

  if (!conn.ok) {
    process.exitCode = 1;
  }
};

run().catch((err) => {
  console.error("GEMINI TEST FAILURE:", redactSecrets(err?.message || String(err)));
  process.exit(1);
});
