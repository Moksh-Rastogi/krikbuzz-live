const http = require("http");
const path = require("path");
const assert = require("assert");

const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const { io: ioClient } = require("socket.io-client");

const app = require("../app");
const connectDB = require("../config/db");
const Match = require("../models/Match");
const Ball = require("../models/Ball");
const {
  setCommentaryBroadcastHandler,
  setCommentaryProviderOverride,
  buildGroundedPrompt,
  sanitizeCommentary,
  passesGroundingCheck,
  generateCommentaryForBall,
  handlePostBallCommentary,
} = require("./../services/aiCommentaryService");
const {
  setBallBroadcastHandler,
  setCommentaryHandler,
  simulateNextDelivery,
} = require("../simulator/demoSimulator");
const {
  SOCKET_PATH,
  initSocketServer,
  broadcastBall,
  broadcastCommentary,
  closeSocketServer,
} = require("../realtime/socketServer");

const ts = Date.now();
const matchId = `ai-test-${ts}`;

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const connectSocket = (url, mId) =>
  new Promise((resolve, reject) => {
    const s = ioClient(url, {
      path: SOCKET_PATH,
      query: { matchId: mId },
      transports: ["websocket"],
      reconnection: false,
      timeout: 6000,
    });
    const timer = setTimeout(() => {
      s.close();
      reject(new Error(`Socket timeout for ${mId}`));
    }, 7000);
    s.once("connect", () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once("connect_error", (err) => {
      clearTimeout(timer);
      s.close();
      reject(err);
    });
  });

const makeDelivery = (runs = 0, extras = 0, extraType = "none", isLegal = true, wicket = null) => () => ({
  runs,
  extras,
  extraType,
  isLegal,
  wicket: wicket || { isWicket: false, kind: "none", playerOut: null, fielder: null },
  commentary: "Fallback factual commentary.",
});

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");

  const server = http.createServer(app);
  initSocketServer(server);
  setBallBroadcastHandler(broadcastBall);
  setCommentaryBroadcastHandler(broadcastCommentary);
  setCommentaryHandler(handlePostBallCommentary);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const sockets = [];
  const origApiKey = process.env.GEMINI_API_KEY;
  const origGroqKey = process.env.GROQ_API_KEY;
  const origTimeout = process.env.AI_COMMENTARY_TIMEOUT_MS;

  try {
    // 1. Prompt grounding & sanitizer/validator unit checks
    const sampleBall = {
      matchId,
      innings: 1,
      seq: 1,
      over: 0,
      ball: 1,
      runs: 1,
      extras: 0,
      extraType: "none",
      isLegal: true,
      wicket: { isWicket: false, kind: "none", playerOut: null, fielder: null },
    };
    const prompt = buildGroundedPrompt({
      ball: sampleBall,
      battingTeam: "ALP",
      bowlingTeam: "BET",
    });
    assert(prompt.includes('"runsOffBat":1') && prompt.includes('"battingTeam":"ALP"'));
    assert(prompt.includes("NEVER invent runs, extras, wickets, player names"));
    assert.strictEqual(sanitizeCommentary('  "Crisp\nsingle taken."  '), "Crisp single taken.");
    assert.strictEqual(sanitizeCommentary(""), null);
    assert.strictEqual(sanitizeCommentary("x".repeat(250)), null);
    assert.strictEqual(passesGroundingCheck("Neat single pushed into the gap.", sampleBall), true);
    assert.strictEqual(passesGroundingCheck("What a massive six!", sampleBall), false);
    assert.strictEqual(passesGroundingCheck("Massive four to the boundary!", sampleBall), false);
    assert.strictEqual(passesGroundingCheck("WICKET! Batter dismissed!", sampleBall), false);
    assert.strictEqual(passesGroundingCheck("Wide ball down leg.", sampleBall), false);
    record("1. Grounded prompt, sanitizer & hallucination validator", true, "contradictions rejected");

    // 2. Missing API keys (both Gemini & Groq) skips gracefully
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    setCommentaryProviderOverride(null);
    const noKeyRes = await generateCommentaryForBall({
      ball: sampleBall,
      match: { battingTeam: "ALP", bowlingTeam: "BET" },
    });
    assert.strictEqual(noKeyRes.status, "skipped");
    assert.strictEqual(noKeyRes.reason, "missing_api_key");
    assert.strictEqual(noKeyRes.commentary, null);
    record("2. Missing API keys (Gemini + Groq) skips safely", true, "status=skipped, commentary=null");

    // 3. Timeout, quota, exception, invalid & hallucinated provider handling
    process.env.AI_COMMENTARY_TIMEOUT_MS = "120";
    setCommentaryProviderOverride(
      () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, text: "Too late" }), 400))
    );
    const timeoutRes = await generateCommentaryForBall({
      ball: sampleBall,
      match: { battingTeam: "ALP", bowlingTeam: "BET" },
    });
    assert.strictEqual(timeoutRes.status, "error");
    assert.strictEqual(timeoutRes.reason, "timeout");

    setCommentaryProviderOverride(async () => ({ ok: false, reason: "quota_exceeded", text: null }));
    assert.strictEqual(
      (await generateCommentaryForBall({ ball: sampleBall, match: { battingTeam: "ALP" } })).reason,
      "quota_exceeded"
    );

    setCommentaryProviderOverride(async () => {
      throw new Error("boom");
    });
    assert.strictEqual(
      (await generateCommentaryForBall({ ball: sampleBall, match: { battingTeam: "ALP" } })).reason,
      "provider_exception"
    );

    setCommentaryProviderOverride(async () => ({ ok: true, text: "   " }));
    assert.strictEqual(
      (await generateCommentaryForBall({ ball: sampleBall, match: { battingTeam: "ALP" } })).reason,
      "invalid_response"
    );

    setCommentaryProviderOverride(async () => ({ ok: true, text: "HUGE SIX over long on!" }));
    assert.strictEqual(
      (await generateCommentaryForBall({ ball: sampleBall, match: { battingTeam: "ALP" } })).reason,
      "grounding_rejected"
    );
    record("3. Timeout/quota/exception/invalid/hallucination safety", true, "all 5 handled safely");

    // Seed isolated match & connect Socket.IO client
    await Match.create({
      _id: matchId,
      title: "AI Commentary Test T20",
      format: "T20",
      oversPerInnings: 20,
      teams: {
        teamA: { name: "Alpha", shortName: "ALP" },
        teamB: { name: "Beta", shortName: "BET" },
      },
      status: "live",
      currentInnings: 1,
      battingTeam: "ALP",
      bowlingTeam: "BET",
    });

    const sock = await connectSocket(base, matchId);
    sockets.push(sock);
    await new Promise((r) => setTimeout(r, 80));

    // 4. Slow AI provider MUST NOT block `ball` delivery or simulator return
    process.env.AI_COMMENTARY_TIMEOUT_MS = "3000";
    let aiFinished = false;
    setCommentaryProviderOverride(async () => {
      await new Promise((r) => setTimeout(r, 700));
      aiFinished = true;
      return { ok: true, text: "Clean single tapped into the off side gap." };
    });

    const ballReceived = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("ball event delayed/missing")), 2000);
      sock.once("ball", (payload) => {
        clearTimeout(t);
        resolve({ payload, at: Date.now(), aiFinishedWhenBallArrived: aiFinished });
      });
    });

    const commentaryReceived = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("ball:commentary missing")), 3000);
      sock.once("ball:commentary", (payload) => {
        clearTimeout(t);
        resolve({ payload, at: Date.now() });
      });
    });

    const simStartAt = Date.now();
    const simResult = await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(1, 0, "none", true),
      allowReset: false,
    });
    const simReturnMs = Date.now() - simStartAt;
    assert.strictEqual(aiFinished, false, "Simulator MUST return before slow AI finishes!");

    const ballEv = await ballReceived;
    assert.strictEqual(ballEv.aiFinishedWhenBallArrived, false, "ball event arrived before AI finished");
    assert.strictEqual(ballEv.payload.seq, 1);

    const commEv = await commentaryReceived;
    assert.strictEqual(commEv.payload.matchId, matchId);
    assert.strictEqual(commEv.payload.innings, 1);
    assert.strictEqual(commEv.payload.seq, simResult.ball.seq);
    assert.strictEqual(commEv.payload.source, "ai");
    assert.strictEqual(commEv.payload.commentary, "Clean single tapped into the off side gap.");
    assert(commEv.at >= ballEv.at, "ball:commentary must arrive after ball");

    // Verify commentary persisted softly to Ball doc
    await new Promise((r) => setTimeout(r, 100));
    const persistedBall = await Ball.findOne({ matchId, innings: 1, seq: 1 }).lean();
    assert.strictEqual(persistedBall.commentary, "Clean single tapped into the off side gap.");
    record(
      "4. Non-blocking async AI commentary & separate WS event",
      true,
      `sim returned in ${simReturnMs}ms while AI took 700ms; ball:commentary matched seq=1`
    );

    // 5. Failing AI provider still delivers `ball` cleanly with zero commentary event
    let unexpectedCommentary = 0;
    sock.on("ball:commentary", () => {
      unexpectedCommentary += 1;
    });
    setCommentaryProviderOverride(async () => {
      throw new Error("Simulated LLM outage");
    });

    const ball2Promise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("ball #2 missing during AI outage")), 2000);
      sock.once("ball", (p) => {
        clearTimeout(t);
        resolve(p);
      });
    });
    await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(4, 0, "none", true),
      allowReset: false,
    });
    const ball2 = await ball2Promise;
    assert.strictEqual(ball2.seq, 2);
    assert.strictEqual(ball2.runs, 4);
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(unexpectedCommentary, 0);
    record("5. AI outage does not block or crash ball delivery", true, "ball seq=2 delivered, 0 bad emits");

    // 6. Verify 10th wicket preserves pre-transition battingTeam ("ALP") in AI prompt
    let capturedPrompt = "";
    setCommentaryProviderOverride(async (promptText) => {
      capturedPrompt = promptText;
      return { ok: true, text: "Bowled! That wicket ends the innings right there." };
    });
    for (let w = 0; w < 10; w += 1) {
      await simulateNextDelivery(matchId, {
        deliveryFn: makeDelivery(0, 0, "none", true, {
          isWicket: true,
          kind: "bowled",
          playerOut: `Batter ${w + 1}`,
          fielder: null,
        }),
        allowReset: false,
      });
    }
    await new Promise((r) => setTimeout(r, 250));
    assert(capturedPrompt.includes('"battingTeam":"ALP"'), `Expected ALP in prompt: ${capturedPrompt}`);
    assert(capturedPrompt.includes('"isWicket":true'));
    record("6. Innings transition preserves actual battingTeam in prompt", true, "10th wicket grounded to ALP");
  } finally {
    setCommentaryProviderOverride(null);
    if (origApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origApiKey;
    if (origGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroqKey;
    if (origTimeout === undefined) delete process.env.AI_COMMENTARY_TIMEOUT_MS;
    else process.env.AI_COMMENTARY_TIMEOUT_MS = origTimeout;

    for (const s of sockets) {
      try {
        s.close();
      } catch {}
    }
    await Ball.deleteMany({ matchId });
    await Match.deleteOne({ _id: matchId });
    await closeSocketServer();
    await new Promise((resolve) => server.close(() => resolve()));
    await mongoose.connection.close();
  }

  console.log(`AI COMMENTARY SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("AI COMMENTARY TEST FAILURE:", err);
  process.exit(1);
});
