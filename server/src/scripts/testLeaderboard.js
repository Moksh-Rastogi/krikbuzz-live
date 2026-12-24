const path = require("path");
const crypto = require("crypto");
const assert = require("assert");

const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const app = require("../app");
const connectDB = require("../config/db");
const User = require("../models/User");
const Match = require("../models/Match");
const Ball = require("../models/Ball");
const Prediction = require("../models/Prediction");
const { simulateNextDelivery } = require("../simulator/demoSimulator");

const ts = Date.now();
const matchId = `lb-test-${ts}`;
const usersSpec = [
  { name: "Alice", email: `lb.alice.${ts}@krikbuzz.test` },
  { name: "Bob", email: `lb.bob.${ts}@krikbuzz.test` },
  { name: "Carol", email: `lb.carol.${ts}@krikbuzz.test` },
  { name: "Dave", email: `lb.dave.${ts}@krikbuzz.test` },
  { name: "EvePending", email: `lb.eve.${ts}@krikbuzz.test` },
];
const testPass = `Lb_${crypto.randomBytes(6).toString("hex")}`;

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const legalRuns = (runs) => () => ({
  runs,
  extras: 0,
  extraType: "none",
  isLegal: true,
  wicket: { isWicket: false, kind: "none", playerOut: null, fielder: null },
  commentary: `${runs} run(s)`,
});

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  server.keepAliveTimeout = 60000;
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Nonexistent match -> 404
    let res = await fetch(`${base}/api/matches/missing-${ts}/leaderboard`);
    assert.strictEqual(res.status, 404);
    record("1. Nonexistent match -> 404", true, "404 Not Found");

    // 2. Create match & verify empty leaderboard
    await Match.create({
      _id: matchId,
      title: "Leaderboard Test T20",
      format: "T20",
      oversPerInnings: 20,
      teams: {
        teamA: { name: "Alpha", shortName: "ALP" },
        teamB: { name: "Beta", shortName: "BET" },
      },
      status: "upcoming",
      currentInnings: 1,
      battingTeam: "ALP",
      bowlingTeam: "BET",
    });

    res = await fetch(`${base}/api/matches/${matchId}/leaderboard`);
    assert.strictEqual(res.status, 200);
    let body = await res.json();
    assert.deepStrictEqual(body, { matchId, leaderboard: [] });
    record("2. Empty leaderboard -> []", true, "200 exact empty array");

    // 3. Create 5 users & log in
    const users = [];
    for (const spec of usersSpec) {
      users.push(await User.create({ name: spec.name, email: spec.email, password: testPass, role: "fan" }));
    }
    const login = async (email) => {
      const r = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: testPass }),
      });
      assert.strictEqual(r.status, 200);
      return (await r.json()).token;
    };
    const [tAlice, tBob, tCarol, tDave, tEve] = await Promise.all(
      usersSpec.map((u) => login(u.email))
    );

    const postPred = (token, payload) =>
      fetch(`${base}/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

    // Over 0 predictions (actual will be 8 runs -> bucket "6-10"):
    //   Alice: "6-10" (exact -> 10 pts, 1 correct)
    //   Bob:   "6-10" (exact -> 10 pts, 1 correct)
    //   Carol: "0-5"  (adjacent -> 3 pts, 0 correct)
    //   Dave:  "11+"  (adjacent -> 3 pts, 0 correct)
    // Over 1 predictions (actual will be 12 runs -> bucket "11+"):
    //   Alice: "11+"  (exact -> +10 => total 20, 2 correct)
    //   Bob:   "11+"  (exact -> +10 => total 20, 2 correct)
    //   Carol: "11+"  (exact -> +10 => total 13, 1 correct)
    //   Dave:  "0-5"  (miss -> +0 => total 3, 0 correct)
    // Over 2 predictions (WILL REMAIN PENDING — must NOT appear in leaderboard!):
    //   Alice: "0-5" (pending)
    //   Eve:   "6-10" (pending — Eve must NOT appear at all!)
    for (const [tok, inn, over, bucket] of [
      [tAlice, 1, 0, "6-10"],
      [tBob, 1, 0, "6-10"],
      [tCarol, 1, 0, "0-5"],
      [tDave, 1, 0, "11+"],
      [tAlice, 1, 1, "11+"],
      [tBob, 1, 1, "11+"],
      [tCarol, 1, 1, "11+"],
      [tDave, 1, 1, "0-5"],
      [tAlice, 1, 2, "0-5"],
      [tEve, 1, 2, "6-10"],
    ]) {
      const r = await postPred(tok, { innings: inn, over, bucket });
      assert.strictEqual(r.status, 201);
    }

    // Before any over completes -> leaderboard must still be EMPTY (all pending!)
    res = await fetch(`${base}/api/matches/${matchId}/leaderboard`);
    body = await res.json();
    assert.deepStrictEqual(body.leaderboard, []);
    record("3. Pending predictions excluded", true, "0 scored -> empty leaderboard");

    // Bowl over 0: 8 runs (4 + 2 + 1 + 1 + 0 + 0)
    for (const runs of [4, 2, 1, 1, 0, 0]) {
      await simulateNextDelivery(matchId, { deliveryFn: legalRuns(runs), allowReset: false });
    }

    // Bowl over 1: 12 runs (4 + 4 + 2 + 1 + 1 + 0)
    for (const runs of [4, 4, 2, 1, 1, 0]) {
      await simulateNextDelivery(matchId, { deliveryFn: legalRuns(runs), allowReset: false });
    }

    // Fetch leaderboard after 2 completed overs (over 2 predictions still pending)
    res = await fetch(`${base}/api/matches/${matchId}/leaderboard`);
    assert.strictEqual(res.status, 200);
    body = await res.json();
    assert.strictEqual(body.matchId, matchId);
    assert.strictEqual(body.leaderboard.length, 4, "EvePending must not appear");

    // Expected standard competition ranking: Alice #1 (20, 2), Bob #1 (20, 2), Carol #3 (13, 1), Dave #4 (3, 0)
    const simplified = body.leaderboard.map((e) => ({
      rank: e.rank,
      username: e.username,
      totalPoints: e.totalPoints,
      correctPredictions: e.correctPredictions,
    }));
    assert.deepStrictEqual(simplified, [
      { rank: 1, username: "Alice", totalPoints: 20, correctPredictions: 2 },
      { rank: 1, username: "Bob", totalPoints: 20, correctPredictions: 2 },
      { rank: 3, username: "Carol", totalPoints: 13, correctPredictions: 1 },
      { rank: 4, username: "Dave", totalPoints: 3, correctPredictions: 0 },
    ]);

    // Ensure no sensitive user fields leaked
    for (const entry of body.leaderboard) {
      assert.strictEqual(entry.email, undefined);
      assert.strictEqual(entry.password, undefined);
      assert(entry.userId);
    }
    record(
      "4. Ranking, ties (1,1,3,4), exact correct count & privacy",
      true,
      JSON.stringify(simplified)
    );

    // Repeat test: deterministic order & verify tie-break when points equal (Bob vs Carol)
    // Add one more scored prediction directly on over 2 to confirm Carol stays deterministic
    await Prediction.updateMany(
      { matchId, userId: users[4]._id },
      { $set: { status: "scored", points: 3, actualRuns: 10, actualBucket: "6-10", scoredAt: new Date() } }
    );
    res = await fetch(`${base}/api/matches/${matchId}/leaderboard`);
    body = await res.json();
    const tieCheck = body.leaderboard.map((e) => `${e.rank}:${e.username}:${e.totalPoints}:${e.correctPredictions}`);
    assert.deepStrictEqual(tieCheck, [
      "1:Alice:20:2",
      "1:Bob:20:2",
      "3:Carol:13:1",
      "4:Dave:3:0",
      "4:EvePending:3:0",
    ]);
    record("5. Consistent tie handling across lower ranks", true, JSON.stringify(tieCheck));
  } finally {
    await Prediction.deleteMany({ matchId });
    await Ball.deleteMany({ matchId });
    await Match.deleteOne({ _id: matchId });
    await User.deleteMany({ email: { $in: usersSpec.map((u) => u.email) } });
    server.close();
    await mongoose.connection.close();
  }

  console.log(`LEADERBOARD SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("LEADERBOARD TEST FAILURE:", err);
  process.exit(1);
});
