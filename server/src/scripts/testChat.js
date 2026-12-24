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
const { initDemoMatch, DEMO_MATCH_ID } = require("../services/matchService");
const { setChatBroadcastHandler } = require("../services/chatService");
const { moderateMessage } = require("../services/moderationService");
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
const Ball = require("../models/Ball");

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

  try {
    // 1. Sliding window rate limiter unit test (rolling 10s window)
    const rl = createRollingRateLimiter({ windowMs: 10000, maxMessages: 5 });
    for (let i = 0; i < 5; i += 1) {
      assert.strictEqual(rl.checkAndConsume("uA", 1000 + i * 500).allowed, true);
    }
    const blockedAt = rl.checkAndConsume("uA", 4000);
    assert.strictEqual(blockedAt.allowed, false);
    assert(blockedAt.retryAfterMs > 0);
    // Still blocked at 10999 (first message at t=1000 expires at t=11000)
    assert.strictEqual(rl.checkAndConsume("uA", 10999).allowed, false);
    // Allowed at 11001 as rolling window slides past t=1000
    assert.strictEqual(rl.checkAndConsume("uA", 11001).allowed, true);
    // Independent user not affected
    assert.strictEqual(rl.checkAndConsume("uB", 4000).allowed, true);
    record("1. Rolling 10s rate limiter unit checks", true, "5/10s enforced, slides at 11001ms, per-user isolated");

    // 2. Moderation service unit checks
    assert.strictEqual(moderateMessage("What a shot by Kohli!").allowed, true);
    assert.strictEqual(moderateMessage("You are fucking terrible").allowed, false);
    assert.strictEqual(moderateMessage("f.u.c.k this umpire").allowed, false);
    assert.strictEqual(moderateMessage("Check https://a.com and https://b.com").allowed, false);
    assert.strictEqual(moderateMessage("aaaaaaaaaaaaaaaaaa").allowed, false);
    record("2. Moderation service checks", true, "clean allowed; abuse/obfuscation/spam blocked");

    // Seed isolated match & 2 users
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

    const postMsg = (token, message, mId = matchId) =>
      fetch(`${base}/api/matches/${mId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(message === undefined ? {} : { message }),
      });

    // 3. Authentication & 404/400 validation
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
    record("3. Auth & validation (401/404/400)", true, "POST & GET chat protected and validated");

    // 4. Connect two listeners to test match room + 1 listener to `demo` room (isolation)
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

    // 5. Blocked message (422) -> NOT saved, NOT broadcasted
    chatRateLimiter.reset();
    const blockedRes = await postMsg(t1, "This umpire is fucking blind");
    assert.strictEqual(blockedRes.status, 422);
    const blockedBody = await blockedRes.json();
    assert(blockedBody.category === "abuse");
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(await Chat.countDocuments({ matchId }), 0);
    assert.strictEqual(receivedA.length, 0);
    assert.strictEqual(receivedB.length, 0);
    record("4. Moderation HTTP 422 (not saved, not broadcasted)", true, "DB count=0, room emits=0");

    // 6. Sanitization + Rate limiting (5 allowed, 6th -> 429) + user isolation
    chatRateLimiter.reset();
    const rSan = await postMsg(t1, "<b>Great</b>   bowling\n\nIND!  ");
    assert.strictEqual(rSan.status, 201);
    const sanBody = await rSan.json();
    assert.strictEqual(sanBody.chat.message, "Great bowling IND!");

    for (let i = 2; i <= 5; i += 1) {
      const rr = await postMsg(t1, `Message #${i}`);
      assert.strictEqual(rr.status, 201);
    }

    const r6 = await postMsg(t1, "Message #6 should be blocked");
    assert.strictEqual(r6.status, 429);
    assert(Number(r6.headers.get("retry-after")) >= 1);

    // User 2 can still send immediately
    const rUser2 = await postMsg(t2, "Hello from Fan 2!");
    assert.strictEqual(rUser2.status, 201);

    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(receivedA.length, 6, `Expected 6 msgs on sockA, got ${receivedA.length}`);
    assert.strictEqual(receivedB.length, 6, `Expected 6 msgs on sockB, got ${receivedB.length}`);
    assert.strictEqual(receivedOther.length, 0, "Other match room must NOT receive chat messages");

    // Verify no duplicate _ids
    assert.strictEqual(new Set(receivedA.map((m) => m._id)).size, 6);
    assert.strictEqual(new Set(receivedB.map((m) => m._id)).size, 6);
    record(
      "5. Sanitization, rate limit (5->201, 6th->429) & room isolation",
      true,
      "6/6 delivered to both room clients, 0 dupes, 0 leaked to demo room"
    );

    // 7. Chat history GET (ascending chronological + limit)
    const histRes = await fetch(`${base}/api/matches/${matchId}/chat?limit=2`, {
      headers: { Authorization: `Bearer ${t2}` },
    });
    assert.strictEqual(histRes.status, 200);
    const histBody = await histRes.json();
    assert.strictEqual(histBody.messages.length, 2);
    assert.strictEqual(histBody.messages[0].message, "Message #5");
    assert.strictEqual(histBody.messages[1].message, "Hello from Fan 2!");
    record("6. GET chat history (?limit=2 chronological)", true, '["Message #5", "Hello from Fan 2!"]');

    // 8. Verify live scoreboard `ball` event still works on the same room/socket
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
    record("7. Scoreboard ball broadcast coexists with chat", true, "ball event delivered cleanly");
  } finally {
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
