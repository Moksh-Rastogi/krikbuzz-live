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
const { calculateInningsScore, formatOvers } = require("../services/scoreboardService");
const {
  setBallBroadcastHandler,
  simulateNextDelivery,
} = require("../simulator/demoSimulator");
const {
  SOCKET_PATH,
  initSocketServer,
  broadcastBall,
  closeSocketServer,
} = require("../realtime/socketServer");
const { createReplayProcessor } = require("../realtime/replayBuffer");

const ts = Date.now();
const matchId = `replay-test-${ts}`;

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const connectExpectError = (url, query) =>
  new Promise((resolve, reject) => {
    const socket = ioClient(url, {
      path: SOCKET_PATH,
      query,
      transports: ["websocket"],
      reconnection: false,
      timeout: 5000,
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`Expected connect_error for ${JSON.stringify(query)}`));
    }, 6000);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.close();
      reject(new Error(`Unexpected connect for ${JSON.stringify(query)}`));
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      resolve(err.message);
    });
  });

const connectWithReplay = (url, { matchId: mId, since, innings = 1 }, processor) =>
  new Promise((resolve, reject) => {
    processor.beginReplay();
    const query = { matchId: mId };
    if (since !== undefined) query.since = String(since);
    if (innings !== undefined && innings !== null) query.innings = String(innings);

    const socket = ioClient(url, {
      path: SOCKET_PATH,
      query,
      transports: ["websocket"],
      reconnection: false,
      timeout: 8000,
    });

    let replayBalls = [];
    let replayMeta = null;
    let completeMeta = null;

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`Timed out waiting for replay (${JSON.stringify(query)})`));
    }, 8000);

    socket.on("ball", (event) => {
      processor.receiveLiveBall(event);
    });

    socket.once("ball:replay", (data) => {
      replayBalls = data.balls || [];
      replayMeta = data;
    });

    socket.once("ball:replay:complete", (meta) => {
      clearTimeout(timer);
      completeMeta = meta;
      const merged = processor.completeReplay(replayBalls);
      resolve({ socket, replayBalls, replayMeta, completeMeta, merged });
    });

    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
  });

const deliveryPlan = [
  { runs: 0, extras: 0, extraType: "none", isLegal: true, comment: "Dot" },          // seq 1  -> 0.1, 0/0
  { runs: 1, extras: 0, extraType: "none", isLegal: true, comment: "Single" },       // seq 2  -> 0.2, 1/0
  { runs: 0, extras: 1, extraType: "wide", isLegal: false, comment: "Wide" },        // seq 3  -> 0.2, 2/0 (illegal)
  { runs: 4, extras: 0, extraType: "none", isLegal: true, comment: "Four" },         // seq 4  -> 0.3, 6/0
  { runs: 2, extras: 1, extraType: "no_ball", isLegal: false, comment: "No ball+2" },// seq 5  -> 0.3, 9/0 (illegal)
  { runs: 0, extras: 0, extraType: "none", isLegal: true, comment: "Dot" },          // seq 6  -> 0.4, 9/0
  { runs: 6, extras: 0, extraType: "none", isLegal: true, comment: "Six" },          // seq 7  -> 0.5, 15/0
  { runs: 1, extras: 0, extraType: "none", isLegal: true, comment: "Over end" },     // seq 8  -> 1.0, 16/0
  { runs: 0, extras: 1, extraType: "wide", isLegal: false, comment: "Wide" },        // seq 9  -> 1.0, 17/0 (illegal)
  { runs: 2, extras: 0, extraType: "none", isLegal: true, comment: "Double" },       // seq 10 -> 1.1, 19/0
  { runs: 1, extras: 0, extraType: "none", isLegal: true, comment: "Single" },       // seq 11 -> 1.2, 20/0
  { runs: 4, extras: 0, extraType: "none", isLegal: true, comment: "Four" },         // seq 12 -> 1.3, 24/0
  { runs: 0, extras: 1, extraType: "no_ball", isLegal: false, comment: "No ball" },  // seq 13 -> 1.3, 25/0 (illegal)
  { runs: 0, extras: 0, extraType: "none", isLegal: true, comment: "Wicket", wicket: { isWicket: true, kind: "bowled", playerOut: "Batter 1" } }, // seq 14 -> 1.4, 25/1
  { runs: 2, extras: 0, extraType: "none", isLegal: true, comment: "Double" },       // seq 15 -> 1.5, 27/1
];

const makeFn = (spec) => () => ({
  runs: spec.runs,
  extras: spec.extras,
  extraType: spec.extraType,
  isLegal: spec.isLegal,
  wicket: spec.wicket || { isWicket: false, kind: "none", playerOut: null, fielder: null },
  commentary: spec.comment,
});

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");

  const server = http.createServer(app);
  initSocketServer(server);
  setBallBroadcastHandler(broadcastBall);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const sockets = [];

  try {
    await Match.create({
      _id: matchId,
      title: "Replay Validation T20",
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

    // Validation & empty history checks
    const badSince = await connectExpectError(baseUrl, { matchId, since: "-1" });
    assert(badSince.includes("INVALID_SINCE"));
    const alphaSince = await connectExpectError(baseUrl, { matchId, since: "ten" });
    assert(alphaSince.includes("INVALID_SINCE"));
    const badMatch = await connectExpectError(baseUrl, { matchId: `missing-${ts}`, since: "0" });
    assert(badMatch.includes("MATCH_NOT_FOUND"));

    const emptyProc = createReplayProcessor({ initialLastSeq: 0, innings: 1, onBall: () => {} });
    const emptyConn = await connectWithReplay(baseUrl, { matchId, since: 0, innings: 1 }, emptyProc);
    sockets.push(emptyConn.socket);
    assert.deepStrictEqual(emptyConn.replayBalls, []);
    assert.strictEqual(emptyConn.replayMeta.replayComplete, true);
    assert.strictEqual(emptyConn.completeMeta.count, 0);
    assert.strictEqual(await Ball.countDocuments({ matchId }), 0);
    emptyConn.socket.close();
    record("0. Validation & empty replay (no balls generated)", true, "invalid since/matchId rejected, empty->{balls:[],count:0}");

    // Seed first 10 balls
    for (let i = 0; i < 10; i++) {
      await simulateNextDelivery(matchId, { deliveryFn: makeFn(deliveryPlan[i]), allowReset: false });
    }

    // Test case 3 (setup): Client connects before disconnect, receives live balls? Actually set initial seq=10 after verifying since=0
    // Test case 1: Connect with since=0 (10 balls exist)
    const seq1 = [];
    const p1 = createReplayProcessor({
      initialLastSeq: 0,
      innings: 1,
      onBall: (b) => seq1.push(b.seq),
    });
    const c1 = await connectWithReplay(baseUrl, { matchId, since: 0, innings: 1 }, p1);
    sockets.push(c1.socket);
    assert.deepStrictEqual(seq1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.strictEqual(c1.completeMeta.lastSeq, 10);
    assert.strictEqual(await Ball.countDocuments({ matchId }), 10); // replay generated NO new balls
    record("1. Connect with since=0", true, "replayed [1..10], count=10, no new balls generated");

    // Test case 3: Disconnect after seq=10 while simulator generates balls 11..15
    c1.socket.disconnect();
    for (let i = 10; i < 15; i++) {
      await simulateNextDelivery(matchId, { deliveryFn: makeFn(deliveryPlan[i]), allowReset: false });
    }
    record("3. Disconnect after seq=10 while simulator continues", true, "balls 11..15 persisted while offline");

    // Test case 2 & 4: Reconnect with since=10 when 15 balls exist -> verify seq=11..15
    const c1Reconnect = await connectWithReplay(baseUrl, { matchId, since: p1.getLastSeq(1), innings: 1 }, p1);
    sockets.push(c1Reconnect.socket);
    assert.deepStrictEqual(c1Reconnect.replayBalls.map((b) => b.seq), [11, 12, 13, 14, 15]);
    assert.deepStrictEqual(seq1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    assert.strictEqual(c1Reconnect.completeMeta.lastSeq, 15);
    record("2 & 4. Reconnect with since=10 (15 balls exist)", true, "received [11..15], full history [1..15] strictly ordered");

    // Verify also fresh client connecting with since=10
    const seq2 = [];
    const p2 = createReplayProcessor({ initialLastSeq: 10, innings: 1, onBall: (b) => seq2.push(b.seq) });
    const c2 = await connectWithReplay(baseUrl, { matchId, since: 10, innings: 1 }, p2);
    sockets.push(c2.socket);
    assert.deepStrictEqual(seq2, [11, 12, 13, 14, 15]);
    assert.strictEqual(await Ball.countDocuments({ matchId }), 15);

    // Test case 5 & 6: Race condition — generate a new ball DURING replay + merge buffer & duplicate protection
    const raceSeqs = [];
    const raceSources = [];
    const raceProc = createReplayProcessor({
      initialLastSeq: 10,
      innings: 1,
      onBall: (b, src) => {
        raceSeqs.push(b.seq);
        raceSources.push(`${b.seq}:${src}`);
      },
    });
    raceProc.beginReplay();
    // Simulate historical replay returning [11..15] while live balls 15 (duplicate) and 16 arrive mid-replay
    raceProc.receiveLiveBall({ innings: 1, seq: 15, runs: 2 });
    raceProc.receiveLiveBall({ innings: 1, seq: 16, runs: 4 });
    // Also inject an out-of-order stale ball seq=9
    raceProc.receiveLiveBall({ innings: 1, seq: 9, runs: 0 });
    raceProc.completeReplay([
      { innings: 1, seq: 11 },
      { innings: 1, seq: 12 },
      { innings: 1, seq: 13 },
      { innings: 1, seq: 14 },
      { innings: 1, seq: 15 },
    ]);
    // After replay completes, normal live ball 16 (dup) ignored and 17 accepted
    assert.strictEqual(raceProc.receiveLiveBall({ innings: 1, seq: 16, runs: 4 }), "ignored");
    assert.strictEqual(raceProc.receiveLiveBall({ innings: 1, seq: 17, runs: 1 }), "processed");
    assert.deepStrictEqual(raceSeqs, [11, 12, 13, 14, 15, 16, 17]);

    // Also test LIVE race against real Socket.IO + MongoDB Atlas (trigger seq=16 right as reconnect opens)
    const liveRaceSeqs = [];
    const liveRaceProc = createReplayProcessor({
      initialLastSeq: 10,
      innings: 1,
      onBall: (b) => liveRaceSeqs.push(b.seq),
    });
    liveRaceProc.beginReplay();
    const liveRaceSock = ioClient(baseUrl, {
      path: SOCKET_PATH,
      query: { matchId, since: "10", innings: "1" },
      transports: ["websocket"],
      reconnection: false,
    });
    sockets.push(liveRaceSock);
    const liveRaceDone = new Promise((resolve, reject) => {
      let replayBalls = [];
      const timer = setTimeout(() => reject(new Error("Live race timeout")), 8000);
      liveRaceSock.on("ball", (ev) => liveRaceProc.receiveLiveBall(ev));
      liveRaceSock.once("ball:replay", (d) => {
        replayBalls = d.balls || [];
      });
      liveRaceSock.once("ball:replay:complete", () => {
        clearTimeout(timer);
        liveRaceProc.completeReplay(replayBalls);
        resolve();
      });
    });
    // Fire ball 16 immediately after socket connect event while replay query is in flight
    let liveRaceSimPromise = Promise.resolve();
    liveRaceSock.once("connect", () => {
      liveRaceSimPromise = simulateNextDelivery(matchId, {
        deliveryFn: makeFn({ runs: 1, extras: 0, extraType: "none", isLegal: true, comment: "Race ball 16" }),
        allowReset: false,
      });
    });
    await liveRaceDone;
    await liveRaceSimPromise;
    // Wait up to 2s only until the already-persisted seq=16 packet finishes arriving over loopback
    const waitStart = Date.now();
    while (!liveRaceSeqs.includes(16) && Date.now() - waitStart < 2000) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepStrictEqual(liveRaceSeqs, [11, 12, 13, 14, 15, 16]);
    record("5 & 6. Live ball during replay (unit + live Atlas)", true, `no gaps/dups/out-of-order -> ${JSON.stringify(liveRaceSeqs)}`);

    // Test case 7: Reconnect multiple times consecutively
    const multiSeqs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const multiProc = createReplayProcessor({ initialLastSeq: 10, innings: 1, onBall: (b) => multiSeqs.push(b.seq) });

    // Reconnect #1 -> receives [11..16]
    const r1 = await connectWithReplay(baseUrl, { matchId, since: multiProc.getLastSeq(1), innings: 1 }, multiProc);
    assert.deepStrictEqual(r1.replayBalls.map((b) => b.seq), [11, 12, 13, 14, 15, 16]);
    r1.socket.disconnect();

    // Generate seq 17, 18 while offline
    await simulateNextDelivery(matchId, { deliveryFn: makeFn({ runs: 0, extras: 1, extraType: "wide", isLegal: false, comment: "Wide 17" }), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeFn({ runs: 4, extras: 0, extraType: "none", isLegal: true, comment: "Four 18" }), allowReset: false });

    // Reconnect #2 -> receives [17, 18]
    const r2 = await connectWithReplay(baseUrl, { matchId, since: multiProc.getLastSeq(1), innings: 1 }, multiProc);
    assert.deepStrictEqual(r2.replayBalls.map((b) => b.seq), [17, 18]);
    r2.socket.disconnect();

    // Reconnect #3 with no new balls -> empty replay
    const r3 = await connectWithReplay(baseUrl, { matchId, since: multiProc.getLastSeq(1), innings: 1 }, multiProc);
    assert.deepStrictEqual(r3.replayBalls, []);
    r3.socket.disconnect();

    // Verify strictly increasing 1..18 with zero duplicates or gaps
    assert.deepStrictEqual(multiSeqs, Array.from({ length: 18 }, (_, i) => i + 1));
    record("7. Multiple consecutive reconnects", true, "r1=[11..16], r2=[17,18], r3=[], final=[1..18]");

    // Cricket Validation: verify wides & no-balls do NOT increment legalBalls, overs & runRate exact
    // Plan (18 deliveries):
    //   seq 1..15: 27 runs, 1 wicket, 11 legal balls, 2 wides, 2 no-balls, 4 extras
    //   seq 16: +1 run, legal -> 28 runs, 12 legal
    //   seq 17: +1 wide, illegal -> 29 runs, 12 legal, 3 wides, 5 extras
    //   seq 18: +4 runs, legal -> 33 runs, 13 legal, 2.1 overs, runRate = (33/13)*6 = 15.23
    const score = await calculateInningsScore(matchId, 1);
    assert.strictEqual(score.totalDeliveries, 18);
    assert.strictEqual(score.wides, 3);
    assert.strictEqual(score.noBalls, 2);
    assert.strictEqual(score.extras, 5);
    assert.strictEqual(score.legalBalls, 13);
    assert.strictEqual(score.runs, 33);
    assert.strictEqual(score.wickets, 1);
    assert.strictEqual(score.overs, "2.1");
    assert.strictEqual(formatOvers(13), "2.1");
    assert.strictEqual(score.runRate, 15.23);
    record(
      "8. Cricket validation (wides/no-balls/legal/overs/RR)",
      true,
      `18 deliv (3W, 2NB) -> 13 legal, 33/1 in ${score.overs} ov, RR=${score.runRate}`
    );
  } finally {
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

  console.log(`REPLAY SUMMARY: ${results.filter((r) => r.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("REPLAY TEST FAILURE:", err);
  process.exit(1);
});
