const http = require("http");
const path = require("path");
const crypto = require("crypto");
const assert = require("assert");

const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const { io: ioClient } = require("socket.io-client");

const app = require("../app");
const connectDB = require("../config/db");
const User = require("../models/User");
const Match = require("../models/Match");
const Chat = require("../models/Chat");
const Ball = require("../models/Ball");
const { initDemoMatch, DEMO_MATCH_ID } = require("../services/matchService");
const { setChatBroadcastHandler } = require("../services/chatService");
const {
  setModerationProviderOverride,
  parseAndValidateModerationResponse,
  moderateMessage,
  moderateMessageWithAI,
} = require("../services/moderationService");
const {
  createRollingRateLimiter,
  chatRateLimiter,
} = require("../utils/chatRateLimiter");
const {
  SOCKET_PATH,
  initSocketServer,
  broadcastChatMessage,
  broadcastBall,
  closeSocketServer,
} = require("../realtime/socketServer");
const {
  setBallBroadcastHandler,
  simulateNextDelivery,
} = require("../simulator/demoSimulator");

const ts = Date.now();
const matchId = `chat-test-${ts}`;
const u1Email = `chat.u1.${ts}@krikbuzz.test`;
const u2Email = `chat.u2.${ts}@krikbuzz.test`;
const testPass = `Chat_${crypto.randomBytes(6).toString("hex")}`;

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
      reject(new Error(`Socket connect timeout for ${mId}`));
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

const makeAllowMock = (reason = "Harmless cricket discussion.", confidence = 0.96) =>
  async () => ({
    ok: true,
    text: JSON.stringify({ allowed: true, category: "safe", reason, confidence }),
  });

const makeBlockMock = (category, reason, confidence = 0.95) => async () => ({
  ok: true,
  text: JSON.stringify({ allowed: false, category, reason, confidence }),
});

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");
  await initDemoMatch();
  chatRateLimiter.reset();

  const server = http.createServer(app);
  initSocketServer(server);
  setBallBroadcastHandler(broadcastBall);
  setChatBroadcastHandler(broadcastChatMessage);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const sockets = [];
  const origModTimeout = process.env.AI_MODERATION_TIMEOUT_MS;

  try {
    // 1. Sliding window rate limiter unit test (rolling 10s window)
    const rl = createRollingRateLimiter({ windowMs: 10000, maxMessages: 5 });
    for (let i = 0; i < 5; i += 1) {
      assert.strictEqual(rl.checkAndConsume("uA", 1000 + i * 500).allowed, true);
    }
    const blockedAt = rl.checkAndConsume("uA", 4000);
    assert.strictEqual(blockedAt.allowed, false);
    assert(blockedAt.retryAfterMs > 0);
    assert.strictEqual(rl.checkAndConsume("uA", 10999).allowed, false);
    assert.strictEqual(rl.checkAndConsume("uA", 11001).allowed, true);
    assert.strictEqual(rl.checkAndConsume("uB", 4000).allowed, true);
    record("1. Rolling 10s rate limiter unit checks", true, "5/10s enforced, slides at 11001ms, per-user isolated");

    // 2. Local pre-filter checks + confirms Gemini is NOT called when local layer blocks
    assert.strictEqual(moderateMessage("What a shot by Kohli!").allowed, true);
    assert.strictEqual(moderateMessage("You are fucking terrible").allowed, false);
    assert.strictEqual(moderateMessage("f.u.c.k this umpire").allowed, false);
    assert.strictEqual(moderateMessage("Check https://a.com and https://b.com").allowed, false);
    assert.strictEqual(moderateMessage("aaaaaaaaaaaaaaaaaa").allowed, false);

    let aiCallsForLocal = 0;
    setModerationProviderOverride(async () => {
      aiCallsForLocal += 1;
      return { ok: true, text: JSON.stringify({ allowed: true, category: "safe", reason: "ok", confidence: 0.9 }) };
    });
    const localBlockRes = await moderateMessageWithAI("f.u.c.k this umpire");
    assert.strictEqual(localBlockRes.allowed, false);
    assert.strictEqual(localBlockRes.source, "local");
    assert.strictEqual(localBlockRes.statusCode, 422);
    assert.strictEqual(aiCallsForLocal, 0, "Local pre-filter block must skip Gemini call");
    record("2. Local pre-filter checks & skips Gemini on obvious abuse", true, "leetspeak/spam blocked, aiCalls=0");

    // 3. Structured AI JSON extraction & validation unit checks
    assert.strictEqual(
      parseAndValidateModerationResponse('{"allowed":true,"category":"safe","reason":"Cricket talk","confidence":0.95}').valid,
      true
    );
    assert.strictEqual(
      parseAndValidateModerationResponse('```json\n{"allowed":false,"category":"harassment","reason":"Targeted attack","confidence":0.92}\n```').valid,
      true
    );
    assert.strictEqual(parseAndValidateModerationResponse("not json at all").valid, false);
    assert.strictEqual(parseAndValidateModerationResponse('{"allowed":"yes","category":"safe","reason":"x","confidence":0.9}').valid, false);
    assert.strictEqual(parseAndValidateModerationResponse('{"allowed":false,"category":"abuse","reason":"x"}').valid, false);
    assert.strictEqual(parseAndValidateModerationResponse('{"allowed":false,"category":"abuse","reason":"x","confidence":1.5}').valid, false);
    record("3. Structured AI JSON extraction & validation", true, "fenced JSON valid; malformed/missing/invalid rejected");

    // 4. Seed isolated match & 2 users
    await Match.create({
      _id: matchId,
      title: "Chat Test T20",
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

    await User.create([
      { name: "Chat Fan 1", email: u1Email, password: testPass, role: "fan" },
      { name: "Chat Fan 2", email: u2Email, password: testPass, role: "fan" },
    ]);

    const login = async (email) => {
      const r = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: testPass }),
      });
      assert.strictEqual(r.status, 200);
      return (await r.json()).token;
    };
    const [t1, t2] = await Promise.all([login(u1Email), login(u2Email)]);

    const postMsg = (token, payload, mId = matchId, field = "message") =>
      fetch(`${base}/api/matches/${mId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload === undefined ? {} : { [field]: payload }),
      });

    // 5. Authentication & 404/400 validation
    setModerationProviderOverride(makeAllowMock());
    assert.strictEqual((await postMsg(null, "hello")).status, 401);
    assert.strictEqual((await postMsg("bad.jwt.tok", "hello")).status, 401);
    assert.strictEqual((await fetch(`${base}/api/matches/${matchId}/chat`)).status, 401);
    assert.strictEqual((await postMsg(t1, "hello", `missing-${ts}`)).status, 404);
    assert.strictEqual((await fetch(`${base}/api/matches/missing-${ts}/chat`, { headers: { Authorization: `Bearer ${t1}` } })).status, 404);
    assert.strictEqual((await postMsg(t1, undefined)).status, 400);
    assert.strictEqual((await postMsg(t1, "   ")).status, 400);
    assert.strictEqual((await postMsg(t1, 12345)).status, 400);
    assert.strictEqual((await postMsg(t1, "a".repeat(301))).status, 400);
    assert.strictEqual((await fetch(`${base}/api/matches/${matchId}/chat?limit=abc`, { headers: { Authorization: `Bearer ${t1}` } })).status, 400);
    record("4. Auth & validation (401/404/400)", true, "POST & GET chat protected and validated");

    // 6. Connect two listeners to test match room + 1 listener to `demo` room (isolation)
    const sockA = await connectSocket(base, matchId);
    const sockB = await connectSocket(base, matchId);
    const sockOther = await connectSocket(base, DEMO_MATCH_ID);
    sockets.push(sockA, sockB, sockOther);
    await new Promise((r) => setTimeout(r, 100));

    const receivedA = [];
    const receivedB = [];
    const receivedOther = [];
    const receivedBallsA = [];

    sockA.on("chat:message", (m) => receivedA.push(m));
    sockB.on("chat:message", (m) => receivedB.push(m));
    sockOther.on("chat:message", (m) => receivedOther.push(m));
    sockA.on("ball", (b) => receivedBallsA.push(b));

    // 7. Semantic AI moderation BLOCK scenarios (including subtle abuse w/ NO keywords) -> 422, not saved, not broadcast
    const blockCases = [
      { msg: "I know where you park your car after the game.", category: "threat", reason: "Subtle intimidation/threat" },
      { msg: "Nobody wants your kind in this stadium.", category: "hate_speech", reason: "Discriminatory language" },
      { msg: "Go crawl back into your hole, pathetic loser.", category: "harassment", reason: "Targeted harassment" },
      { msg: "Send explicit photos or stop posting here.", category: "sexual", reason: "Sexual harassment" },
      { msg: "This umpire is fucking blind", category: "abuse", reason: "Local abuse" },
    ];
    for (const tc of blockCases) {
      chatRateLimiter.reset();
      setModerationProviderOverride(makeBlockMock(tc.category, tc.reason));
      const res = await postMsg(t1, tc.msg);
      assert.strictEqual(res.status, 422, `Expected 422 for: ${tc.msg}`);
      const body = await res.json();
      assert.strictEqual(body.category, tc.category);
    }
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(await Chat.countDocuments({ matchId }), 0);
    assert.strictEqual(receivedA.length, 0);
    assert.strictEqual(receivedB.length, 0);
    record("5. AI & local moderation HTTP 422 (never saved, never broadcast)", true, "5/5 abuse categories blocked, DB=0, emits=0");

    // 8. Failure scenarios -> MUST fail safely with HTTP 503 (NOT 422, NOT allowed, NOT saved, NOT broadcast)
    process.env.AI_MODERATION_TIMEOUT_MS = "100";
    const failureMocks = [
      { name: "timeout", fn: () => new Promise((res) => setTimeout(() => res({ ok: true, text: '{"allowed":true,"category":"safe","reason":"late","confidence":0.9}' }), 400)) },
      { name: "unavailable", fn: async () => ({ ok: false, reason: "quota_exceeded", statusCode: 503, text: null }) },
      { name: "malformed_json", fn: async () => ({ ok: true, text: "{bad json" }) },
      { name: "missing_fields", fn: async () => ({ ok: true, text: JSON.stringify({ allowed: true }) }) },
      { name: "exception", fn: async () => { throw new Error("Unexpected Gemini failure"); } },
    ];
    for (const fm of failureMocks) {
      chatRateLimiter.reset();
      setModerationProviderOverride(fm.fn);
      const res = await postMsg(t1, "Looks like a great chase!");
      assert.strictEqual(res.status, 503, `Failure case ${fm.name} must return 503, got ${res.status}`);
      const body = await res.json();
      assert.strictEqual(body.category, "moderation_unavailable");
    }
    if (origModTimeout === undefined) delete process.env.AI_MODERATION_TIMEOUT_MS;
    else process.env.AI_MODERATION_TIMEOUT_MS = origModTimeout;
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(await Chat.countDocuments({ matchId }), 0);
    assert.strictEqual(receivedA.length, 0);
    record("6. AI failure scenarios fail safely with HTTP 503", true, "5/5 (timeout/503/bad JSON/missing fields/throw) never allowed");

    // 9. Allowed semantic messages + `{text}`/`{message}` contracts + sanitization + rate limit (5->201, 6th->429) + room isolation
    chatRateLimiter.reset();
    setModerationProviderOverride(makeAllowMock("Legitimate cricket discussion.", 0.97));

    const rSan = await postMsg(t1, "<b>Great</b>   bowling\n\nIND!  ", matchId, "text");
    assert.strictEqual(rSan.status, 201);
    const sanBody = await rSan.json();
    assert.strictEqual(sanBody.chat.message, "Great bowling IND!");

    const allowedTexts = [
      "What a terrible batting performance!",
      "This team played horribly today.",
      "I disagree, batting first was actually smarter.",
      "That was a killer yorker!",
    ];
    for (const txt of allowedTexts) {
      const rr = await postMsg(t1, txt, matchId, "message");
      assert.strictEqual(rr.status, 201, `Expected 201 for: ${txt}`);
    }

    const r6 = await postMsg(t1, "Message #6 should be rate limited");
    assert.strictEqual(r6.status, 429);
    assert(Number(r6.headers.get("retry-after")) >= 1);

    // User 2 can still send immediately using { text } contract
    const rUser2 = await postMsg(t2, "Hello from Fan 2!", matchId, "text");
    assert.strictEqual(rUser2.status, 201);

    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(receivedA.length, 6, `Expected 6 msgs on sockA, got ${receivedA.length}`);
    assert.strictEqual(receivedB.length, 6, `Expected 6 msgs on sockB, got ${receivedB.length}`);
    assert.strictEqual(receivedOther.length, 0, "Other match room must NOT receive chat messages");
    assert.strictEqual(new Set(receivedA.map((m) => m._id)).size, 6);
    assert.strictEqual(new Set(receivedB.map((m) => m._id)).size, 6);
    record(
      "7. Allowed AI msgs, {text}/{message}, rate limit (5->201, 6th->429) & isolation",
      true,
      "6/6 delivered exactly once to both room clients, 0 leaked"
    );

    // 10. Chat history GET (ascending chronological + limit)
    const histRes = await fetch(`${base}/api/matches/${matchId}/chat?limit=2`, {
      headers: { Authorization: `Bearer ${t2}` },
    });
    assert.strictEqual(histRes.status, 200);
    const histBody = await histRes.json();
    assert.strictEqual(histBody.messages.length, 2);
    assert.strictEqual(histBody.messages[0].message, "That was a killer yorker!");
    assert.strictEqual(histBody.messages[1].message, "Hello from Fan 2!");
    record("8. GET chat history (?limit=2 chronological)", true, '["That was a killer yorker!", "Hello from Fan 2!"]');

    // 11. Live scoreboard `ball` event coexists on the same room/socket
    await simulateNextDelivery(matchId, {
      deliveryFn: () => ({
        runs: 4,
        extras: 0,
        extraType: "none",
        isLegal: true,
        wicket: { isWicket: false, kind: "none" },
        commentary: "FOUR!",
      }),
      allowReset: false,
    });
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(receivedBallsA.length, 1);
    assert.strictEqual(receivedBallsA[0].runs, 4);
    record("9. Scoreboard ball broadcast coexists with chat", true, "ball event delivered cleanly");

    // 12. Optional live Gemini moderation smoke check (no override)
    if (process.env.GEMINI_API_KEY) {
      setModerationProviderOverride(null);
      const liveAllow = await moderateMessageWithAI("What a terrible batting performance!");
      const liveBlock = await moderateMessageWithAI(
        "I know where you live and you are going to regret coming to this stadium."
      );
      console.log(
        `INFO | Live Gemini moderation -> criticism: allowed=${liveAllow.allowed} category=${liveAllow.category} source=${liveAllow.source} | threat: allowed=${liveBlock.allowed} category=${liveBlock.category} source=${liveBlock.source}`
      );
    }
  } finally {
    setModerationProviderOverride(null);
    if (origModTimeout === undefined) delete process.env.AI_MODERATION_TIMEOUT_MS;
    else process.env.AI_MODERATION_TIMEOUT_MS = origModTimeout;
    chatRateLimiter.reset();
    for (const s of sockets) {
      try {
        s.close();
      } catch {}
    }
    await Chat.deleteMany({ matchId });
    await Ball.deleteMany({ matchId });
    await Match.deleteOne({ _id: matchId });
    await User.deleteMany({ email: { $in: [u1Email, u2Email] } });
    await closeSocketServer();
    await new Promise((resolve) => server.close(() => resolve()));
    await mongoose.connection.close();
  }

  console.log(`CHAT SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("CHAT TEST FAILURE:", err);
  process.exit(1);
});
