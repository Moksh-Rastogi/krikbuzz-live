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
const {
  getBucketForRuns,
  calculatePredictionPoints,
  scoreOverPredictions,
  scorePendingCompletedOvers,
} = require("../services/predictionService");
const { simulateNextDelivery } = require("../simulator/demoSimulator");

const ts = Date.now();
const matchId = `pred-test-${ts}`;
const userEmails = [
  `pred.u1.${ts}@krikbuzz.test`,
  `pred.u2.${ts}@krikbuzz.test`,
  `pred.u3.${ts}@krikbuzz.test`,
];
const testPass = `Pred_${crypto.randomBytes(6).toString("hex")}`;

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const makeDelivery = (runs = 0, extras = 0, extraType = "none", isLegal = true, wicket = null) => () => ({
  runs,
  extras,
  extraType,
  isLegal,
  wicket: wicket || { isWicket: false, kind: "none", playerOut: null, fielder: null },
  commentary: `${extraType}:${runs}+${extras}`,
});

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");

  await Prediction.syncIndexes();

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  server.keepAliveTimeout = 60000;
  const base = `http://127.0.0.1:${server.address().port}`;

  const createdUsers = [];

  try {
    // 1. Unique compound index check
    const indexes = await Prediction.collection.indexes();
    const uniqIdx = indexes.find(
      (i) =>
        i.unique === true &&
        i.key.userId === 1 &&
        i.key.matchId === 1 &&
        i.key.innings === 1 &&
        i.key.over === 1 &&
        Object.keys(i.key).length === 4
    );
    assert(uniqIdx, `Missing unique compound index. Found: ${JSON.stringify(indexes)}`);
    record("1. Unique compound index on Prediction", true, uniqIdx.name);

    // 2. Pure scoring matrix check (exact=10, adjacent=3, other=0)
    assert.strictEqual(getBucketForRuns(0), "0-5");
    assert.strictEqual(getBucketForRuns(5), "0-5");
    assert.strictEqual(getBucketForRuns(6), "6-10");
    assert.strictEqual(getBucketForRuns(10), "6-10");
    assert.strictEqual(getBucketForRuns(11), "11+");
    assert.strictEqual(getBucketForRuns(24), "11+");

    assert.strictEqual(calculatePredictionPoints("0-5", 0), 10);
    assert.strictEqual(calculatePredictionPoints("0-5", 5), 10);
    assert.strictEqual(calculatePredictionPoints("6-10", 6), 10);
    assert.strictEqual(calculatePredictionPoints("6-10", 10), 10);
    assert.strictEqual(calculatePredictionPoints("11+", 11), 10);
    assert.strictEqual(calculatePredictionPoints("0-5", 6), 3);
    assert.strictEqual(calculatePredictionPoints("6-10", 5), 3);
    assert.strictEqual(calculatePredictionPoints("6-10", 11), 3);
    assert.strictEqual(calculatePredictionPoints("11+", 10), 3);
    assert.strictEqual(calculatePredictionPoints("0-5", 11), 0);
    assert.strictEqual(calculatePredictionPoints("11+", 0), 0);
    record("2. Scoring matrix (exact=10, adjacent=3, other=0)", true, "all boundary & pair cases exact");

    // Seed 3 users + isolated 20-over match
    for (let i = 0; i < userEmails.length; i++) {
      const u = await User.create({
        name: `Pred User ${i + 1}`,
        email: userEmails[i],
        password: testPass,
        role: "fan",
      });
      createdUsers.push(u);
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

    const [t1, t2, t3] = await Promise.all(userEmails.map(login));

    await Match.create({
      _id: matchId,
      title: "Predictions Test T20",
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

    const postPred = (token, body, targetMatchId = matchId) =>
      fetch(`${base}/api/matches/${targetMatchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });

    // 3. Auth & input validation
    assert.strictEqual((await postPred(null, { innings: 1, over: 0, bucket: "0-5" })).status, 401);
    assert.strictEqual((await postPred("bad.jwt.tok", { innings: 1, over: 0, bucket: "0-5" })).status, 401);
    assert.strictEqual((await postPred(t1, { innings: 1, over: 0 })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 1, over: 0, bucket: "0-4" })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 1, over: 0, bucket: "12+" })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 3, over: 0, bucket: "0-5" })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 1, over: -1, bucket: "0-5" })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 1, over: "0", bucket: "0-5" })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 1, over: 20, bucket: "0-5" })).status, 400);
    assert.strictEqual((await postPred(t1, { innings: 1, over: 0, bucket: "0-5" }, `missing-${ts}`)).status, 404);
    record("3. Auth & input validation", true, "401/400/404 all enforced");

    // 4. Valid predictions for over 0 by 3 different users (0-5, 6-10, 11+)
    let r = await postPred(t1, { innings: 1, over: 0, bucket: "0-5" });
    let b = await r.json();
    assert.strictEqual(r.status, 201);
    assert.strictEqual(b.prediction.status, "pending");
    assert.strictEqual(b.prediction.points, 0);
    assert.strictEqual(b.prediction.bucket, "0-5");

    assert.strictEqual((await postPred(t2, { innings: 1, over: 0, bucket: "6-10" })).status, 201);
    assert.strictEqual((await postPred(t3, { innings: 1, over: 0, bucket: "11+" })).status, 201);
    record("4. Valid predictions submitted", true, "3 users -> 201 pending (0-5, 6-10, 11+)");

    // 5. Duplicate prediction rejected (API 409 + DB E11000)
    assert.strictEqual((await postPred(t1, { innings: 1, over: 0, bucket: "11+" })).status, 409);
    await assert.rejects(
      () =>
        Prediction.create({
          userId: createdUsers[0]._id,
          matchId,
          innings: 1,
          over: 0,
          bucket: "6-10",
        }),
      (err) => err.code === 11000
    );
    record("5. Duplicate prediction rejected", true, "API 409 + DB E11000");

    // 6. Server-side locking as soon as target over starts — even on a WIDE (illegal ball)!
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 1, "wide", false), allowReset: false });
    assert.strictEqual((await postPred(t1, { innings: 1, over: 0, bucket: "0-5" })).status, 409);
    // Upcoming over 1 is NOT started yet -> predictions allowed!
    assert.strictEqual((await postPred(t1, { innings: 1, over: 1, bucket: "6-10" })).status, 201);
    record("6. Over locking (wide locks over 0, over 1 open)", true, "over 0 -> 409, over 1 -> 201");

    // 7. Over with wides & no-balls (8 total deliveries, ONLY 5 legal -> NOT scored yet!)
    // So far over 0 has: 1 wide (+1) = 1 run, 0 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 1, "wide", false), allowReset: false });    // 2 deliv, 2 runs, 0 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(2, 1, "no_ball", false), allowReset: false }); // 3 deliv, 5 runs, 0 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(1, 0, "none", true), allowReset: false });     // 4 deliv, 6 runs, 1 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 0, "none", true), allowReset: false });     // 5 deliv, 6 runs, 2 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(4, 0, "none", true), allowReset: false });     // 6 deliv, 10 runs, 3 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(1, 0, "none", true), allowReset: false });     // 7 deliv, 11 runs, 4 legal
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 0, "none", true), allowReset: false });     // 8 deliv, 11 runs, 5 legal

    // Verify predictions for over 0 are STILL pending after 8 deliveries (because only 5 legal balls!)
    const stillPending = await Prediction.countDocuments({ matchId, innings: 1, over: 0, status: "pending" });
    assert.strictEqual(stillPending, 3, "Over with 8 deliveries (5 legal) must NOT be scored yet!");

    // Also calling scoreOverPredictions directly on incomplete over must skip
    const skipRes = await scoreOverPredictions(matchId, 1, 0);
    assert.strictEqual(skipRes.skipped, true);
    assert.strictEqual(skipRes.reason, "over_incomplete");

    // 9th delivery (6th legal ball) completes over 0: +1 run -> total 12 runs -> bucket "11+"
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(1, 0, "none", true), allowReset: false });

    const ov0Preds = await Prediction.find({ matchId, innings: 1, over: 0 }).lean();
    const byBucket = Object.fromEntries(ov0Preds.map((p) => [p.bucket, p]));
    assert.strictEqual(byBucket["0-5"].status, "scored");
    assert.strictEqual(byBucket["0-5"].points, 0);
    assert.strictEqual(byBucket["0-5"].actualRuns, 12);
    assert.strictEqual(byBucket["0-5"].actualBucket, "11+");
    assert.strictEqual(byBucket["6-10"].points, 3);
    assert.strictEqual(byBucket["11+"].points, 10);
    record(
      "7. Wides/no-balls over completion & scoring",
      true,
      "8 deliv (5 legal) stayed pending; 9th deliv (6th legal, 12 runs -> 11+) scored 0/3/10"
    );

    // 8. Idempotency: re-run scoring sequentially & concurrently -> zero extra updates, same scoredAt & points
    const prevScoredAt = byBucket["11+"].scoredAt.getTime();
    const retryRuns = await Promise.all([
      scoreOverPredictions(matchId, 1, 0),
      scoreOverPredictions(matchId, 1, 0),
      scoreOverPredictions(matchId, 1, 0),
    ]);
    assert(retryRuns.every((res) => res.scoredCount === 0 && res.skipped === true));
    const afterRetry = await Prediction.findOne({ _id: byBucket["11+"]._id }).lean();
    assert.strictEqual(afterRetry.points, 10);
    assert.strictEqual(afterRetry.scoredAt.getTime(), prevScoredAt);
    record("8. Idempotent scoring (sequential + concurrent)", true, "scoredCount=0, scoredAt & points unchanged");

    // 9. Past completed over locked (409)
    assert.strictEqual((await postPred(t2, { innings: 1, over: 0, bucket: "11+" })).status, 409);

    // Also test exact "0-5" and "6-10" via over 1 (user1 predicted "6-10"), plus add user2="0-5", user3="11+"
    assert.strictEqual((await postPred(t2, { innings: 1, over: 1, bucket: "0-5" })).status, 201);
    assert.strictEqual((await postPred(t3, { innings: 1, over: 1, bucket: "11+" })).status, 201);

    // Prepare over 2 prediction BEFORE innings 1 ends mid-over 1
    assert.strictEqual((await postPred(t1, { innings: 2, over: 0, bucket: "0-5" })).status, 201);

    // Finish innings 1 with 10 wickets mid-over 1 (takes 10 deliveries: 6 legal in over 1 completes over 1? No, do 4 wickets + 6 runs in over 1 -> then remaining 6 wickets in over 2! Wait: let's trigger 10 wickets inside over 1? Can't do 10 legal balls in 6-ball over — do 5 legal balls totaling 8 runs + 5 wickets, then 5 wickets on 1st 5 balls of over 2? Even simpler: bowl 4 runs (0.0? no 1.1), then 4 wickets -> still 5 legal, wait: 10 wickets requires 10 legal balls! So test partial final over via over 2:
    // Complete over 1 cleanly with 8 runs (bucket "6-10"): 4 + 2 + 1 + 1 + 0 + 0 = 8 runs
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(4, 0, "none", true), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(2, 0, "none", true), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(1, 0, "none", true), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(1, 0, "none", true), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 0, "none", true), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 0, "none", true), allowReset: false });

    const ov1Preds = await Prediction.find({ matchId, innings: 1, over: 1 }).lean();
    const ov1Map = Object.fromEntries(ov1Preds.map((p) => [p.bucket, p]));
    assert.strictEqual(ov1Map["6-10"].points, 10);
    assert.strictEqual(ov1Map["0-5"].points, 3);
    assert.strictEqual(ov1Map["11+"].points, 3);

    // Now test innings transition with partial final over (over 2 has user1="0-5", 10 wickets across overs 2 & 3 -> over 3 ends at 4 legal balls)
    assert.strictEqual((await postPred(t1, { innings: 1, over: 2, bucket: "0-5" })).status, 201);
    assert.strictEqual((await postPred(t1, { innings: 1, over: 3, bucket: "0-5" })).status, 201);
    for (let w = 0; w < 10; w++) {
      await simulateNextDelivery(matchId, {
        deliveryFn: makeDelivery(0, 0, "none", true, { isWicket: true, kind: "bowled", playerOut: `P${w + 1}`, fielder: null }),
        allowReset: false,
      });
    }
    const matchAfterInn1 = await Match.findById(matchId).lean();
    assert.strictEqual(matchAfterInn1.currentInnings, 2);
    const ov3Pred = await Prediction.findOne({ matchId, innings: 1, over: 3 }).lean();
    assert.strictEqual(ov3Pred.status, "scored");
    assert.strictEqual(ov3Pred.actualRuns, 0);
    assert.strictEqual(ov3Pred.points, 10);

    // Innings 1 predictions now locked
    assert.strictEqual((await postPred(t2, { innings: 1, over: 5, bucket: "0-5" })).status, 409);
    record(
      "9. Over 1 (6-10 -> 3/10/3) & innings transition partial-over scoring",
      true,
      "partial over 3 scored (0 runs -> 10 pts), inn1 locked -> 409"
    );

    // 10. Startup recovery test: force a completed over's prediction back to pending and run scorePendingCompletedOvers
    await Prediction.updateOne({ _id: ov3Pred._id }, { $set: { status: "pending", points: 0, scoredAt: null } });
    const rec1 = await scorePendingCompletedOvers(matchId);
    assert.strictEqual(rec1.totalScored, 1);
    const rec2 = await scorePendingCompletedOvers(matchId);
    assert.strictEqual(rec2.totalScored, 0);
    const recovered = await Prediction.findById(ov3Pred._id).lean();
    assert.strictEqual(recovered.status, "scored");
    assert.strictEqual(recovered.points, 10);
    record("10. Startup recovery for pending completed overs", true, "rec1=1, rec2=0, points=10");
  } finally {
    await Prediction.deleteMany({ matchId });
    await Ball.deleteMany({ matchId });
    await Match.deleteOne({ _id: matchId });
    await User.deleteMany({ email: { $in: userEmails } });
    server.close();
    await mongoose.connection.close();
  }

  console.log(`PREDICTIONS SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("PREDICTIONS TEST FAILURE:", err);
  process.exit(1);
});
