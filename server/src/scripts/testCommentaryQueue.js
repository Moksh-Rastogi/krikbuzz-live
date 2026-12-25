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
const CommentaryJob = require("../models/CommentaryJob");
const {
  setCommentaryBroadcastHandler,
  setCommentaryProviderOverride,
  commitAndBroadcastCommentary,
} = require("../services/aiCommentaryService");
const {
  setProviderAdapterOverride,
  resetRouterState,
} = require("../services/ai/commentaryProviderRouter");
const {
  computeRetryDelayMs,
  enqueueCommentaryJob,
  cleanupMatchCommentaryJobs,
  claimNextJob,
  processClaimedJob,
  requeueFailedJobs,
  resetWorkerMetrics,
} = require("../services/commentaryQueueWorker");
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
const matchId = `qtest-${ts}`;

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const makeDelivery = (runs = 1, extras = 0, extraType = "none", isLegal = true, wicket = null) => () => ({
  runs,
  extras,
  extraType,
  isLegal,
  wicket: wicket || { isWicket: false, kind: "none", playerOut: null, fielder: null },
  commentary: "Initial fallback line.",
});

const connectSock = (url, mId) =>
  new Promise((resolve, reject) => {
    const s = ioClient(url, {
      path: SOCKET_PATH,
      query: { matchId: mId },
      transports: ["websocket"],
      reconnection: false,
      timeout: 6000,
    });
    const t = setTimeout(() => { s.close(); reject(new Error("socket timeout")); }, 7000);
    s.once("connect", () => { clearTimeout(t); resolve(s); });
    s.once("connect_error", (err) => { clearTimeout(t); s.close(); reject(err); });
  });

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");
  resetWorkerMetrics();
  resetRouterState();

  const server = http.createServer(app);
  initSocketServer(server);
  setBallBroadcastHandler(broadcastBall);
  setCommentaryBroadcastHandler(broadcastCommentary);
  setCommentaryHandler(enqueueCommentaryJob);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;

  let sock;

  try {
    // 1. Unique index verified in MongoDB Atlas
    await CommentaryJob.init();
    const idxs = await CommentaryJob.collection.indexes();
    assert(idxs.some((i) => i.unique === true && i.key.ballId === 1), "Missing unique ballId index");
    record("1. Unique index uniq_commentary_ball_id exists in Atlas", true);

    await Match.create({
      _id: matchId,
      title: "Queue Test T20",
      format: "T20",
      oversPerInnings: 20,
      teams: { teamA: { name: "Alpha", shortName: "ALP" }, teamB: { name: "Beta", shortName: "BET" } },
      status: "live",
      currentInnings: 1,
      battingTeam: "ALP",
      bowlingTeam: "BET",
    });

    sock = await connectSock(base, matchId);
    await new Promise((r) => setTimeout(r, 80));

    const ballEvents = [];
    const commentaryEvents = [];
    sock.on("ball", (b) => ballEvents.push(b));
    sock.on("ball:commentary", (c) => commentaryEvents.push(c));

    // 2. Every persisted ball creates 1 job + broadcast is NOT delayed by AI + duplicate enqueue ignored
    setCommentaryProviderOverride(null);
    const simStart = Date.now();
    const sim1 = await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(4, 0, "none", true),
      allowReset: false,
    });
    const simElapsed = Date.now() - simStart;
    await new Promise((r) => setTimeout(r, 150));

    assert.strictEqual(ballEvents.length, 1);
    assert.strictEqual(ballEvents[0].type, "ball");
    assert.strictEqual(await CommentaryJob.countDocuments({ matchId }), 1);

    // Duplicate enqueue for same Ball._id must NOT create a second job
    await enqueueCommentaryJob({ ball: sim1.ball, match: { battingTeam: "ALP", bowlingTeam: "BET" } });
    assert.strictEqual(await CommentaryJob.countDocuments({ matchId }), 1);
    record("2. Ball enqueues 1 durable job, dup enqueue ignored, broadcast immediate", true, `sim=${simElapsed}ms, jobs=1`);

    // 3. Gemini primary success via router commits commentarySource="ai" & emits ball:commentary ONCE
    resetRouterState();
    setProviderAdapterOverride("gemini", async (params) => {
      assert(params.prompt.includes('"runsOffBat":4'), "Prompt must reflect exact single-ball snapshot");
      assert(params.prompt.includes('"battingTeam":"ALP"'));
      return { ok: true, text: "Cracking four pierced right through cover!", provider: "gemini", model: "gemini-3.5-flash-lite", latencyMs: 50 };
    });
    setProviderAdapterOverride("groq", async () => {
      throw new Error("Groq should not be called when Gemini succeeds");
    });

    const job1 = await claimNextJob({ matchId });
    const res1 = await processClaimedJob(job1);
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(res1.outcome, "completed");
    assert.strictEqual(res1.provider, "gemini");
    assert.strictEqual(res1.committed, true);
    assert.strictEqual(commentaryEvents.length, 1);
    assert.strictEqual(commentaryEvents[0].seq, 1);
    const b1 = await Ball.findById(sim1.ball._id).lean();
    assert.strictEqual(b1.commentarySource, "ai");
    assert.strictEqual(b1.commentary, "Cracking four pierced right through cover!");
    record("3. Gemini primary success commits & emits exactly once", true, "provider=gemini, emits=1");

    // 4. Gemini 429 automatically triggers Groq fallback
    const sim2 = await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(6, 0, "none", true),
      allowReset: false,
    });
    await new Promise((r) => setTimeout(r, 100));
    resetRouterState();
    setProviderAdapterOverride("gemini", async () => ({ ok: false, reason: "quota_exceeded", httpStatus: 429, retryAfterMs: 30000 }));
    setProviderAdapterOverride("groq", async () => ({ ok: true, text: "Huge six soaring straight down the ground!", provider: "groq", model: "openai/gpt-oss-20b", latencyMs: 80 }));
    const job2 = await claimNextJob({ matchId });
    const res2 = await processClaimedJob(job2);
    assert.strictEqual(res2.outcome, "completed");
    assert.strictEqual(res2.provider, "groq");
    assert.strictEqual(res2.committed, true);
    const b2 = await Ball.findById(sim2.ball._id).lean();
    assert.strictEqual(b2.commentarySource, "ai");
    record("4. Gemini 429 falls back cleanly to Groq", true, "provider=groq, model=openai/gpt-oss-20b");

    // 5. Gemini 503 triggers Groq fallback
    const sim3 = await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(2, 0, "none", true),
      allowReset: false,
    });
    await new Promise((r) => setTimeout(r, 100));
    resetRouterState();
    setProviderAdapterOverride("gemini", async () => ({ ok: false, reason: "provider_http_503", httpStatus: 503 }));
    setProviderAdapterOverride("groq", async () => ({ ok: true, text: "Quick two runs tucked into the leg side.", provider: "groq", model: "openai/gpt-oss-20b", latencyMs: 70 }));
    const job3 = await claimNextJob({ matchId });
    const res3 = await processClaimedJob(job3);
    assert.strictEqual(res3.outcome, "completed");
    assert.strictEqual(res3.provider, "groq");
    const b3 = await Ball.findById(sim3.ball._id).lean();
    assert.strictEqual(b3.commentarySource, "ai");
    record("5. Gemini 503 falls back cleanly to Groq", true, "provider=groq");

    // 6. Both providers unavailable -> job stays recoverable (retry_scheduled -> failed -> requeueFailedJobs), Retry-After & backoff exact
    assert(computeRetryDelayMs(1, null) === 2000);
    assert(computeRetryDelayMs(2, null) === 5000);
    assert(computeRetryDelayMs(1, 25000) === 25000);

    const sim4 = await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(1, 0, "none", true),
      allowReset: false,
    });
    await new Promise((r) => setTimeout(r, 100));
    resetRouterState();
    setProviderAdapterOverride("gemini", async () => ({ ok: false, reason: "quota_exceeded", httpStatus: 429, retryAfterMs: 12000 }));
    setProviderAdapterOverride("groq", async () => ({ ok: false, reason: "quota_exceeded", httpStatus: 429, retryAfterMs: 8000 }));
    const job4 = await claimNextJob({ matchId });
    const res4 = await processClaimedJob(job4, { now: 100000 });
    assert.strictEqual(res4.outcome, "retry_scheduled");
    assert.strictEqual(res4.retryDelayMs, 8000);
    const b4Check = await Ball.findById(sim4.ball._id).lean();
    assert.notStrictEqual(b4Check.commentarySource, "ai");

    // Exhaust attempts -> status="failed" (recoverable via requeueFailedJobs)
    await CommentaryJob.updateOne({ _id: job4._id }, { $set: { attempts: 6, maxAttempts: 6, status: "processing", lockedUntil: new Date(0) } });
    const job4Final = await claimNextJob({ matchId });
    const res4Final = await processClaimedJob(job4Final);
    assert.strictEqual(res4Final.outcome, "failed_recoverable");
    const dbFailedJob = await CommentaryJob.findById(job4._id).lean();
    assert.strictEqual(dbFailedJob.status, "failed");
    assert.strictEqual(await requeueFailedJobs({ matchId }), 1);
    const dbRequeued = await CommentaryJob.findById(job4._id).lean();
    assert.strictEqual(dbRequeued.status, "pending");
    assert.strictEqual(dbRequeued.attempts, 0);
    record("6. Both providers down -> backoff/Retry-After + recoverable failed job", true, "requeued cleanly");

    // 7. Server restart / stale lease recovery (expired lockedUntil is reclaimed automatically)
    await CommentaryJob.updateOne(
      { _id: job4._id },
      { $set: { status: "processing", lockedUntil: new Date(Date.now() - 5000) } }
    );
    resetRouterState();
    setProviderAdapterOverride("gemini", async () => ({ ok: true, text: "Recovered single after restart!", provider: "gemini", model: "gemini-3.5-flash-lite" }));
    const reclaimed = await claimNextJob({ matchId });
    assert(reclaimed && reclaimed._id.toString() === job4._id.toString(), "Stale job must be reclaimed");
    const resRec = await processClaimedJob(reclaimed);
    assert.strictEqual(resRec.outcome, "completed");
    assert.strictEqual(resRec.committed, true);
    record("7. Crash/restart stale-lease recovery", true, "expired processing job reclaimed & completed");

    // 8. Concurrent commit race cannot emit duplicate ball:commentary
    const sim5 = await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(0, 0, "none", true),
      allowReset: false,
    });
    await new Promise((r) => setTimeout(r, 100));
    const beforeEmits = commentaryEvents.length;
    const [cA, cB] = await Promise.all([
      commitAndBroadcastCommentary({ ballId: sim5.ball._id, matchId, innings: 1, seq: sim5.ball.seq, over: sim5.ball.over, ball: sim5.ball.ball, commentary: "Dot ball line A." }),
      commitAndBroadcastCommentary({ ballId: sim5.ball._id, matchId, innings: 1, seq: sim5.ball.seq, over: sim5.ball.over, ball: sim5.ball.ball, commentary: "Dot ball line B." }),
    ]);
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual([cA.committed, cB.committed].filter(Boolean).length, 1, "Exactly one concurrent commit must win");
    assert.strictEqual(commentaryEvents.length - beforeEmits, 1, "Exactly one ball:commentary event must be emitted");
    record("8. Concurrent commit race emits strictly 1 ball:commentary", true, "winners=1, emits=1");

    // 9. Demo reset safety: old-cycle job referencing deleted ballId CANNOT overwrite new-cycle ball with same seq=1!
    const oldCycleBallId = sim1.ball._id;
    const oldJob = await CommentaryJob.create({
      ballId: new mongoose.Types.ObjectId(),
      matchId,
      innings: 1,
      seq: 1,
      ballSnapshot: { battingTeam: "ALP", bowlingTeam: "BET", innings: 1, over: 0, ball: 1, runs: 0, extras: 0, extraType: "none", isLegal: true, wicket: { isWicket: false, kind: "none" } },
      status: "processing",
      attempts: 1,
      lockedUntil: new Date(Date.now() + 30000),
    });
    // Simulate demo reset deleting old balls + jobs, then inserting a fresh ball with seq=1
    await Ball.deleteMany({ matchId });
    const deletedOldJobs = await cleanupMatchCommentaryJobs(matchId);
    assert(deletedOldJobs >= 1);
    const freshBall = await Ball.create({
      matchId,
      innings: 1,
      seq: 1,
      over: 0,
      ball: 1,
      runs: 6,
      extras: 0,
      extraType: "none",
      isLegal: true,
      commentary: "Fresh cycle ball",
      commentarySource: "pending",
    });
    // Even if an in-flight old-cycle worker tries to commit using oldCycleBallId, freshBall MUST stay untouched!
    const staleAttempt = await commitAndBroadcastCommentary({
      ballId: oldCycleBallId,
      matchId,
      innings: 1,
      seq: 1,
      over: 0,
      ball: 1,
      commentary: "STALE OLD CYCLE OVERWRITE",
    });
    assert.strictEqual(staleAttempt.committed, false);
    const freshCheck = await Ball.findById(freshBall._id).lean();
    assert.strictEqual(freshCheck.commentary, "Fresh cycle ball");
    assert.strictEqual(freshCheck.commentarySource, "pending");
    void oldJob;
    record("9. Demo reset & ballId guard prevent cross-cycle overwrite", true, `cleaned=${deletedOldJobs}, fresh ball untouched`);
  } finally {
    resetRouterState();
    setCommentaryProviderOverride(null);
    if (sock) sock.close();
    await CommentaryJob.deleteMany({ matchId });
    await Ball.deleteMany({ matchId });
    await Match.deleteOne({ _id: matchId });
    await closeSocketServer();
    await new Promise((r) => server.close(() => r()));
    await mongoose.connection.close();
  }

  console.log(`COMMENTARY QUEUE SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("COMMENTARY QUEUE TEST FAILURE:", err);
  process.exit(1);
});
