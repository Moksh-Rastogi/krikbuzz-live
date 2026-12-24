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
const Ball = require("../models/Ball");
const { DEMO_MATCH_ID, initDemoMatch } = require("../services/matchService");
const {
  setBallBroadcastHandler,
  startDemoSimulator,
  stopDemoSimulator,
  getSimulatorStatus,
} = require("../simulator/demoSimulator");
const {
  SOCKET_PATH,
  initSocketServer,
  broadcastBall,
  getRoomClientCount,
  getLatencyMetrics,
  clearLatencyMetrics,
  closeSocketServer,
} = require("../realtime/socketServer");

const CLIENT_COUNT = Number(process.env.LOAD_TEST_CLIENTS) || 50;
const DELIVERIES_TO_OBSERVE = Number(process.env.LOAD_TEST_BALLS) || 5;
const SIM_INTERVAL_MS = Number(process.env.LOAD_TEST_INTERVAL_MS) || 1500;
const LATENCY_THRESHOLD_MS = 1000;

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
      socket.disconnect();
      reject(new Error(`Expected handshake error for ${JSON.stringify(query)}`));
    }, 6000);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.disconnect();
      reject(new Error(`Unexpected successful connection for ${JSON.stringify(query)}`));
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      resolve(err.message);
    });
  });

const connectClient = (url, query) =>
  new Promise((resolve, reject) => {
    const socket = ioClient(url, {
      path: SOCKET_PATH,
      query,
      transports: ["websocket"],
      reconnection: false,
      timeout: 10000,
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`Timed out connecting socket for ${JSON.stringify(query)}`));
    }, 12000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
  });

const calcStats = (values) => {
  if (!values.length) {
    return { min: 0, avg: 0, p95: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    min: Number(sorted[0].toFixed(2)),
    avg: Number((sum / sorted.length).toFixed(2)),
    p95: Number(sorted[p95Index].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
  };
};

const runLoadTest = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");

  await initDemoMatch();
  clearLatencyMetrics();

  const server = http.createServer(app);
  initSocketServer(server);
  setBallBroadcastHandler(broadcastBall);

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const clients = [];
  const tempAdminEmail = `ws.admin.${Date.now()}@krikbuzz.test`;
  const tempAdminPass = `Ws_${crypto.randomBytes(6).toString("hex")}`;

  try {
    // 1. Handshake validation checks
    const errMissing = await connectExpectError(baseUrl, {});
    assert(errMissing.includes("INVALID_MATCH_ID"), errMissing);
    const errNotFound = await connectExpectError(baseUrl, { matchId: `missing-${Date.now()}` });
    assert(errNotFound.includes("MATCH_NOT_FOUND"), errNotFound);
    const errBadSince = await connectExpectError(baseUrl, { matchId: DEMO_MATCH_ID, since: "-5" });
    assert(errBadSince.includes("INVALID_SINCE"), errBadSince);
    const errAlphaSince = await connectExpectError(baseUrl, { matchId: DEMO_MATCH_ID, since: "abc" });
    assert(errAlphaSince.includes("INVALID_SINCE"), errAlphaSince);
    const errOverflowSince = await connectExpectError(baseUrl, {
      matchId: DEMO_MATCH_ID,
      since: "99999999999999999999",
    });
    assert(errOverflowSince.includes("INVALID_SINCE"), errOverflowSince);
    const errBadInnings = await connectExpectError(baseUrl, {
      matchId: DEMO_MATCH_ID,
      innings: "3",
    });
    assert(errBadInnings.includes("INVALID_INNINGS"), errBadInnings);
    console.log("PASS | 1. Handshake validation — missing/not-found/bad-since/overflow/bad-innings rejected");

    // 2. Connect 50 simultaneous clients to match:demo
    const connectStart = Date.now();
    const connectedSockets = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () =>
        connectClient(baseUrl, { matchId: DEMO_MATCH_ID })
      )
    );
    clients.push(...connectedSockets);
    const connectDurationMs = Date.now() - connectStart;

    // Allow adapter room join sync
    await new Promise((r) => setTimeout(r, 100));
    const roomCount = getRoomClientCount(DEMO_MATCH_ID);
    assert.strictEqual(roomCount, CLIENT_COUNT, `Expected ${CLIENT_COUNT} in room, got ${roomCount}`);
    console.log(
      `PASS | 2. Connected ${roomCount}/${CLIENT_COUNT} clients to match:${DEMO_MATCH_ID} in ${connectDurationMs}ms`
    );

    // Prepare per-client tracking
    const perClient = clients.map(() => ({
      events: [],
      seen: new Set(),
      duplicates: 0,
      outOfOrder: 0,
      invalidContract: 0,
      lastSeqByInnings: {},
    }));

    const eventKeysOrder = [];
    const seenEventKeys = new Set();
    let samplePayloadBytes = 0;
    let firstPersistenceCheck = null;
    let doneCollecting = false;
    let resolveAllBalls;

    const allBallsPromise = new Promise((resolve) => {
      resolveAllBalls = resolve;
    });

    const targetEventMap = new Map(); // eventKey -> receivedCount

    clients.forEach((socket, idx) => {
      socket.on("ball", (payload) => {
        const receivedAt = Date.now();
        const key = `${payload.innings}:${payload.seq}`;

        if (samplePayloadBytes === 0) {
          samplePayloadBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
        }

        // Send non-blocking ack so server-side telemetry captures RTT
        socket.emit("ball:ack", {
          matchId: payload.matchId,
          innings: payload.innings,
          seq: payload.seq,
          receivedAt,
        });

        const record = perClient[idx];
        if (payload.type !== "ball" || !Number.isInteger(payload.seq) || payload.seq < 1) {
          record.invalidContract += 1;
        }
        if (record.seen.has(key)) {
          record.duplicates += 1;
        } else {
          record.seen.add(key);
        }

        const prevSeq = record.lastSeqByInnings[payload.innings] ?? 0;
        if (payload.seq <= prevSeq) {
          record.outOfOrder += 1;
        }
        record.lastSeqByInnings[payload.innings] = payload.seq;

        const deliveryLatencyMs = Math.max(0, receivedAt - payload.broadcastAt);
        const persistToClientMs = Math.max(0, receivedAt - payload.persistedAt);

        record.events.push({
          key,
          innings: payload.innings,
          seq: payload.seq,
          broadcastAt: payload.broadcastAt,
          persistedAt: payload.persistedAt,
          generatedAt: payload.generatedAt,
          receivedAt,
          deliveryLatencyMs,
          persistToClientMs,
        });

        // On very first event, verify it is ALREADY persisted in MongoDB Atlas
        if (idx === 0 && firstPersistenceCheck === null) {
          firstPersistenceCheck = Ball.findOne({
            matchId: payload.matchId,
            innings: payload.innings,
            seq: payload.seq,
          })
            .lean()
            .then((doc) => ({ exists: Boolean(doc), key, persistedAt: payload.persistedAt, broadcastAt: payload.broadcastAt }));
        }

        if (!seenEventKeys.has(key) && eventKeysOrder.length < DELIVERIES_TO_OBSERVE) {
          seenEventKeys.add(key);
          eventKeysOrder.push(key);
        }

        if (seenEventKeys.has(key)) {
          targetEventMap.set(key, (targetEventMap.get(key) || 0) + 1);
          if (
            !doneCollecting &&
            eventKeysOrder.length === DELIVERIES_TO_OBSERVE &&
            eventKeysOrder.every((k) => (targetEventMap.get(k) || 0) >= CLIENT_COUNT)
          ) {
            doneCollecting = true;
            resolveAllBalls();
          }
        }
      });
    });

    // 3. Start real demo simulator and collect DELIVERIES_TO_OBSERVE live deliveries
    const simStart = startDemoSimulator({ intervalMs: SIM_INTERVAL_MS });
    assert.strictEqual(simStart.started, true);

    await Promise.race([
      allBallsPromise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Timed out waiting for live deliveries across 50 clients")), 30000)
      ),
    ]);

    stopDemoSimulator();
    while (getSimulatorStatus().isTicking) {
      await new Promise((r) => setTimeout(r, 50));
    }

    // Allow final acks to arrive at server
    await new Promise((r) => setTimeout(r, 250));

    // Verify DB persistence strictly happened before broadcast
    const persistResult = await firstPersistenceCheck;
    assert(persistResult && persistResult.exists, "Broadcasted ball was not persisted in MongoDB!");
    assert(persistResult.broadcastAt >= persistResult.persistedAt, "broadcastAt must be >= persistedAt");
    console.log(
      `PASS | 3. Persistence before broadcast — ${persistResult.key} exists in Atlas (broadcast-persisted=${persistResult.broadcastAt - persistResult.persistedAt}ms)`
    );

    // 4. Analyze delivery completeness, ordering, duplicates & latency across all 50 clients
    let totalReceived = 0;
    let totalDuplicates = 0;
    let totalOutOfOrder = 0;
    let totalInvalidContract = 0;
    const allDeliveryLatencies = [];
    const allPersistToClientLatencies = [];
    const targetKeySet = new Set(eventKeysOrder);

    for (const c of perClient) {
      totalDuplicates += c.duplicates;
      totalOutOfOrder += c.outOfOrder;
      totalInvalidContract += c.invalidContract;
      for (const e of c.events) {
        if (targetKeySet.has(e.key)) {
          totalReceived += 1;
          allDeliveryLatencies.push(e.deliveryLatencyMs);
          allPersistToClientLatencies.push(e.persistToClientMs);
        }
      }
    }

    const expectedTotal = CLIENT_COUNT * DELIVERIES_TO_OBSERVE;
    const missingCount = expectedTotal - totalReceived;
    const within1000Total = allDeliveryLatencies.filter((l) => l <= LATENCY_THRESHOLD_MS).length;
    const deliveryStats = calcStats(allDeliveryLatencies);
    const persistToClientStats = calcStats(allPersistToClientLatencies);

    assert.strictEqual(totalInvalidContract, 0, `Detected ${totalInvalidContract} ball events violating {type:"ball", seq:int}`);
    assert.strictEqual(missingCount, 0, `Missing ${missingCount} client deliveries`);
    assert.strictEqual(totalDuplicates, 0, `Detected ${totalDuplicates} duplicate events`);
    assert.strictEqual(totalOutOfOrder, 0, `Detected ${totalOutOfOrder} out-of-order events`);
    assert.strictEqual(within1000Total, expectedTotal, `Only ${within1000Total}/${expectedTotal} arrived within 1000ms`);

    const serverMetrics = getLatencyMetrics(DEMO_MATCH_ID).filter((m) =>
      targetKeySet.has(`${m.innings}:${m.seq}`)
    );

    console.log(
      `PASS | 4. 50-client live broadcast — ${totalReceived}/${expectedTotal} delivered, type="ball" & int seq valid, 0 missing, 0 duplicates, 0 out-of-order, payload=${samplePayloadBytes}B`
    );
    console.log(
      `PASS | 5. Delivery latency (broadcast->client) — min=${deliveryStats.min}ms avg=${deliveryStats.avg}ms p95=${deliveryStats.p95}ms max=${deliveryStats.max}ms within1000ms=${within1000Total}/${expectedTotal}`
    );
    console.log(
      `INFO |    persist->client latency — min=${persistToClientStats.min}ms avg=${persistToClientStats.avg}ms p95=${persistToClientStats.p95}ms max=${persistToClientStats.max}ms`
    );
    console.log("INFO |    Per-ball server ack telemetry:");
    for (const m of serverMetrics) {
      console.log(
        `          inn=${m.innings} seq=${m.seq} room=${m.roomSize} acks=${m.ackCount}/${m.roomSize} within1s=${m.within1000msCount}/${m.roomSize} avgRtt=${m.avgAckRttMs}ms maxRtt=${m.maxAckRttMs}ms persistDb=${m.persistDurationMs}ms`
      );
    }

    // 5. Disconnect & reconnect replay test (with live events firing while disconnected)
    const testClientIdx = 0;
    const oldSocket = clients[testClientIdx];
    const lastEv = perClient[testClientIdx].events[perClient[testClientIdx].events.length - 1];
    const disconnectInnings = lastEv.innings;
    const disconnectSeq = lastEv.seq;

    oldSocket.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(getRoomClientCount(DEMO_MATCH_ID), CLIENT_COUNT - 1);

    // Create temp admin user to trigger exact deterministic deliveries via REST endpoint
    await User.create({
      name: "WS Test Admin",
      email: tempAdminEmail,
      password: tempAdminPass,
      role: "admin",
    });
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: tempAdminEmail, password: tempAdminPass }),
    });
    const adminToken = (await loginRes.json()).token;

    // Trigger 2 manual deliveries while client #0 is disconnected; healthy client #1 receives both live
    const healthyRecs = [];
    const onHealthyBall = (p) => healthyRecs.push(p);
    clients[1].on("ball", onHealthyBall);

    const sim1 = await fetch(`${baseUrl}/api/matches/${DEMO_MATCH_ID}/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(sim1.status, 201);
    const sim1Body = await sim1.json();

    const sim2 = await fetch(`${baseUrl}/api/matches/${DEMO_MATCH_ID}/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(sim2.status, 201);
    const sim2Body = await sim2.json();

    await new Promise((r) => setTimeout(r, 200));
    clients[1].off("ball", onHealthyBall);
    assert(healthyRecs.length >= 2, `Healthy client should receive 2 manual deliveries, got ${healthyRecs.length}`);

    // Reconnect client #0 with since=disconnectSeq & innings=disconnectInnings
    const replaySocket = await connectClient(baseUrl, {
      matchId: DEMO_MATCH_ID,
      since: String(disconnectSeq),
      innings: String(disconnectInnings),
    });
    clients[testClientIdx] = replaySocket;

    const replayPayload = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for ball:replay")), 8000);
      replaySocket.once("ball:replay", (data) => {
        clearTimeout(timer);
        resolve(data);
      });
    });

    const expectedMissedSeqs = [sim1Body.ball, sim2Body.ball]
      .filter((b) => b.innings === disconnectInnings && b.seq > disconnectSeq)
      .map((b) => b.seq);
    const replayedSeqs = replayPayload.balls.map((b) => b.seq);
    assert(
      expectedMissedSeqs.every((s) => replayedSeqs.includes(s)),
      `Replay missing expected seqs. Expected ${JSON.stringify(expectedMissedSeqs)}, got ${JSON.stringify(replayedSeqs)}`
    );
    for (let i = 1; i < replayedSeqs.length; i++) {
      assert(replayedSeqs[i] > replayedSeqs[i - 1], "Replayed balls must be strictly ascending");
    }
    console.log(
      `PASS | 6. Disconnect/reconnect replay & manual simulate broadcast — replayed seq=${JSON.stringify(replayedSeqs)}, healthy clients unaffected`
    );

    // 6. Verify 50th client back in room and receives a live manual delivery within 1000ms
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(getRoomClientCount(DEMO_MATCH_ID), CLIENT_COUNT);
    const manualReceived = new Set();
    const waitManual = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Manual broadcast did not reach all 50 clients")), 5000);
      clients.forEach((sock, i) => {
        sock.once("ball", (p) => {
          assert.strictEqual(p.type, "ball", "Manual broadcast must include type='ball'");
          assert(Number.isInteger(p.seq) && p.seq >= 1, "Manual broadcast seq must be positive integer");
          manualReceived.add(`${i}:${Date.now() - p.broadcastAt}`);
          if (manualReceived.size === CLIENT_COUNT) {
            clearTimeout(timer);
            resolve();
          }
        });
      });
    });
    const sim3 = await fetch(`${baseUrl}/api/matches/${DEMO_MATCH_ID}/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(sim3.status, 201);
    await waitManual;
    const manualLatencies = [...manualReceived].map((s) => Number(s.split(":")[1]));
    const manualMax = Math.max(...manualLatencies);
    assert(manualMax <= LATENCY_THRESHOLD_MS, `Manual broadcast max latency ${manualMax}ms > 1000ms`);
    console.log(
      `PASS | 7. Admin POST /simulate reached all ${CLIENT_COUNT}/${CLIENT_COUNT} clients (max=${manualMax}ms)`
    );

    // 7. REST API regression checks
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    assert.strictEqual(await healthRes.text(), '{"status":"ok"}');
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.strictEqual(matchesRes.status, 200);
    const ballsRes = await fetch(`${baseUrl}/api/matches/${DEMO_MATCH_ID}/balls?since=999999`);
    assert.strictEqual(ballsRes.status, 200);
    assert.deepStrictEqual(await ballsRes.json(), { balls: [] });
    console.log('PASS | 8. REST regressions — /api/health 200 {"status":"ok"}, /api/matches 200, /balls replay 200');
  } finally {
    stopDemoSimulator();
    for (const sock of clients) {
      try {
        sock.close();
      } catch {}
    }
    await User.deleteOne({ email: tempAdminEmail }).catch(() => {});
    await closeSocketServer();
    await new Promise((resolve) => server.close(() => resolve()));
    await mongoose.connection.close();
  }

  console.log("LOAD TEST SUMMARY: ALL 8/8 CHECKS PASSED");
};

runLoadTest().catch((err) => {
  console.error("LOAD TEST FAILURE:", err);
  stopDemoSimulator();
  process.exit(1);
});
