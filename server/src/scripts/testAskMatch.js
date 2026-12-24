const path = require("path");
const assert = require("assert");

const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const app = require("../app");
const connectDB = require("../config/db");
const Match = require("../models/Match");
const Ball = require("../models/Ball");
const {
  setAskProviderOverride,
  INSUFFICIENT_DATA_ANSWER,
} = require("../services/askMatchService");
const { simulateNextDelivery } = require("../simulator/demoSimulator");

const ts = Date.now();
const matchId = `ask-test-${ts}`;

const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? " — " + detail : ""}`);
};

const makeDelivery = (runs = 0, extras = 0, extraType = "none", isLegal = true, wicket = null, commentary = "") => () => ({
  runs,
  extras,
  extraType,
  isLegal,
  wicket: wicket || { isWicket: false, kind: "none", playerOut: null, fielder: null },
  commentary: commentary || `${extraType}:${runs}+${extras}`,
});

const run = async () => {
  const connected = await connectDB();
  assert(connected, "Failed to connect to MongoDB Atlas");

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const origTimeout = process.env.AI_ASK_TIMEOUT_MS;

  const postAsk = (question, mId = matchId) =>
    fetch(`${base}/api/matches/${mId}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(question === undefined ? {} : { question }),
    });

  try {
    // 1. Validation & 404
    assert.strictEqual((await postAsk(undefined)).status, 400);
    assert.strictEqual((await postAsk("   ")).status, 400);
    assert.strictEqual((await postAsk(123)).status, 400);
    assert.strictEqual((await postAsk("a".repeat(301))).status, 400);
    assert.strictEqual((await postAsk("How many runs?", `missing-${ts}`)).status, 404);
    record("1. Validation & 404 handling", true, "missing/empty/non-string/>300 -> 400, unknown -> 404");

    await Match.create({
      _id: matchId,
      title: "India vs Australia Test Ask T20",
      format: "T20",
      oversPerInnings: 20,
      teams: {
        teamA: { name: "India", shortName: "IND" },
        teamB: { name: "Australia", shortName: "AUS" },
      },
      status: "upcoming",
      currentInnings: 1,
      battingTeam: "IND",
      bowlingTeam: "AUS",
    });

    // 2. Empty match (0 balls) -> cannot-answer WITHOUT calling LLM
    let llmCalls = 0;
    setAskProviderOverride(async () => {
      llmCalls += 1;
      return "should not be called";
    });
    let r = await postAsk("How many runs has India scored?");
    assert.strictEqual(r.status, 200);
    let b = await r.json();
    assert.deepStrictEqual(Object.keys(b), ["answer"]);
    assert(b.answer.toLowerCase().includes("no deliveries"));
    assert.strictEqual(llmCalls, 0);
    record("2. Empty match refuses without calling LLM", true, `llmCalls=0, answer="${b.answer}"`);

    // Seed 7 deliveries (over 0 complete with 11 runs + 1 wicket, over 1 ball 1 = 4 runs -> total 15/1 in 1.1)
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(4, 0, "none", true, null, "Four to cover"), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 1, "wide", false, null, "Wide ball"), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(2, 0, "none", true, null, "Two runs"), allowReset: false });
    await simulateNextDelivery(matchId, {
      deliveryFn: makeDelivery(0, 0, "none", true, { isWicket: true, kind: "caught", playerOut: "R. Sharma", fielder: "P. Cummins" }, "Caught!"),
      allowReset: false,
    });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(4, 0, "none", true, null, "Another four"), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 0, "none", true, null, "Dot"), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(0, 0, "none", true, null, "Dot"), allowReset: false });
    await simulateNextDelivery(matchId, { deliveryFn: makeDelivery(4, 0, "none", true, null, "FOUR down the ground!"), allowReset: false });

    // 3. Unsupported questions (not in MongoDB) -> cannot-answer WITHOUT calling LLM
    llmCalls = 0;
    for (const q of [
      "What is the stadium weather forecast?",
      "Who won the toss today?",
      "What are the bowling figures for Cummins?",
      "How many runs has Virat Kohli scored?",
      "What is the head to head history between India and Australia?",
    ]) {
      r = await postAsk(q);
      assert.strictEqual(r.status, 200);
      b = await r.json();
      assert.strictEqual(b.answer, INSUFFICIENT_DATA_ANSWER, `Failed on: ${q}`);
    }
    // Unbowled over 5
    r = await postAsk("How many runs were scored in over 5?");
    assert.strictEqual(r.status, 200);
    b = await r.json();
    assert(b.answer.toLowerCase().includes("no deliveries"));
    assert.strictEqual(llmCalls, 0);
    record("3. Unsupported & unbowled-over questions refused without LLM", true, "6/6 refused, llmCalls=0");

    // 4. Answerable question retrieves exact MongoDB facts & returns { answer }
    let capturedFacts = null;
    setAskProviderOverride(async (_prompt, facts) => {
      capturedFacts = facts;
      return `India has scored ${facts.teams.teamA.runs}/${facts.teams.teamA.wickets} in ${facts.teams.teamA.overs} overs.`;
    });

    r = await postAsk("How many runs has India scored in over 1?");
    assert.strictEqual(r.status, 200);
    b = await r.json();
    assert.deepStrictEqual(Object.keys(b), ["answer"]);
    assert.strictEqual(capturedFacts.teams.teamA.runs, 15);
    assert.strictEqual(capturedFacts.teams.teamA.wickets, 1);
    assert.strictEqual(capturedFacts.teams.teamA.overs, "1.1");
    assert.strictEqual(capturedFacts.teams.teamA.wides, 1);
    assert.strictEqual(capturedFacts.wickets[0].playerOut, "R. Sharma");
    assert.strictEqual(capturedFacts.wickets[0].fielder, "P. Cummins");
    assert.strictEqual(capturedFacts.requestedOverStats.overNumber1Indexed, 1);
    assert.strictEqual(capturedFacts.requestedOverStats.totalRuns, 11);
    assert.strictEqual(capturedFacts.requestedOverStats.legalBalls, 6);
    assert.strictEqual(b.answer, "India has scored 15/1 in 1.1 overs.");
    record("4. Answerable question grounded in MongoDB facts", true, `answer="${b.answer}"`);

    // 5. Provider failures handled safely (timeout -> 504, empty -> 502, throw -> 502)
    process.env.AI_ASK_TIMEOUT_MS = "100";
    setAskProviderOverride(() => new Promise((res) => setTimeout(() => res("late"), 400)));
    assert.strictEqual((await postAsk("How many runs has India scored?")).status, 504);

    setAskProviderOverride(async () => "   ");
    assert.strictEqual((await postAsk("How many runs has India scored?")).status, 502);

    setAskProviderOverride(async () => {
      throw new Error("Simulated LLM outage");
    });
    assert.strictEqual((await postAsk("How many runs has India scored?")).status, 502);
    record("5. Provider timeout/empty/exception safety", true, "504/502/502 handled cleanly");

    // 6. Real Gemini API smoke test (optional diagnostic using configured key)
    if (process.env.GEMINI_API_KEY) {
      if (origTimeout === undefined) delete process.env.AI_ASK_TIMEOUT_MS;
      else process.env.AI_ASK_TIMEOUT_MS = origTimeout;
      setAskProviderOverride(null);
      const liveRes = await postAsk("How many runs has India scored and how many wickets fell?");
      const liveBody = await liveRes.json();
      console.log(`INFO | Live Gemini check (${process.env.GEMINI_MODEL || "default"}) -> HTTP ${liveRes.status}: ${JSON.stringify(liveBody)}`);
    }
  } finally {
    setAskProviderOverride(null);
    if (origTimeout === undefined) delete process.env.AI_ASK_TIMEOUT_MS;
    else process.env.AI_ASK_TIMEOUT_MS = origTimeout;
    await Ball.deleteMany({ matchId });
    await Match.deleteOne({ _id: matchId });
    server.close();
    await mongoose.connection.close();
  }

  console.log(`ASK MATCH SUMMARY: ${results.filter((x) => x.ok).length}/${results.length} PASSED`);
};

run().catch((err) => {
  console.error("ASK MATCH TEST FAILURE:", err);
  process.exit(1);
});
