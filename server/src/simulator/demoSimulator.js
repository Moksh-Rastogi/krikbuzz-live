const Match = require("../models/Match");
const Ball = require("../models/Ball");
const { DEMO_MATCH_ID, initDemoMatch } = require("../services/matchService");
const { calculateInningsScore, formatOvers } = require("../services/scoreboardService");
const { scoreOverPredictions } = require("../services/predictionService");
const { cleanupMatchCommentaryJobs } = require("../services/commentaryQueueWorker");
const { generateDelivery } = require("./ballGenerator");

const DEFAULT_INTERVAL_MS = 2500;
const DEFAULT_LOCK_WAIT_TIMEOUT_MS = 15000;
const MAX_WICKETS = 10;

let ballBroadcastHandler = null;
let commentaryHandler = null;

const setBallBroadcastHandler = (handler) => {
  ballBroadcastHandler = typeof handler === "function" ? handler : null;
};

const setCommentaryHandler = (handler) => {
  commentaryHandler = typeof handler === "function" ? handler : null;
};

// Per-match FIFO async mutex: queues manual requests safely while background ticks skip if busy.
const matchLocks = new Map();

const withMatchLock = async (
  matchId,
  fn,
  { wait = true, waitTimeoutMs = DEFAULT_LOCK_WAIT_TIMEOUT_MS } = {}
) => {
  const existing = matchLocks.get(matchId);
  const hadPrior = Boolean(existing && existing.count > 0);

  if (hadPrior && !wait) {
    const err = new Error("Simulation already in progress for this match");
    err.statusCode = 409;
    throw err;
  }

  let release;
  const currentDone = new Promise((resolve) => {
    release = resolve;
  });

  const previousTail = existing ? existing.tail : Promise.resolve();
  const entry = existing || { tail: Promise.resolve(), count: 0 };
  entry.count += 1;
  entry.tail = previousTail.then(() => currentDone);
  matchLocks.set(matchId, entry);

  try {
    if (hadPrior) {
      let timerId;
      try {
        await Promise.race([
          previousTail,
          new Promise((_, reject) => {
            timerId = setTimeout(() => {
              const err = new Error("Timed out waiting for ongoing simulation to finish");
              err.statusCode = 409;
              reject(err);
            }, waitTimeoutMs);
          }),
        ]);
      } finally {
        clearTimeout(timerId);
      }
    }

    return await fn();
  } finally {
    release();
    entry.count -= 1;
    if (entry.count === 0 && matchLocks.get(matchId) === entry) {
      matchLocks.delete(matchId);
    }
  }
};

const state = {
  isRunning: false,
  isTicking: false,
  timerId: null,
  intervalMs: DEFAULT_INTERVAL_MS,
  deliveryFn: generateDelivery,
  ticksProcessed: 0,
  lastError: null,
};

const getMatchResultText = ({ team1, team2, runs1, runs2, wickets2 }) => {
  if (runs2 > runs1) {
    const wicketsRemaining = Math.max(1, MAX_WICKETS - wickets2);
    return `${team2} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? "" : "s"}`;
  }
  if (runs1 > runs2) {
    const runMargin = runs1 - runs2;
    return `${team1} won by ${runMargin} run${runMargin === 1 ? "" : "s"}`;
  }
  return "Match tied";
};

const resetMatchCycle = async (match) => {
  await Promise.all([
    Ball.deleteMany({ matchId: match._id }),
    cleanupMatchCommentaryJobs(match._id),
  ]);

  const teamAShort = match.teams.teamA.shortName;
  const teamBShort = match.teams.teamB.shortName;

  const resetMatch = await Match.findByIdAndUpdate(
    match._id,
    {
      $set: {
        status: "live",
        currentInnings: 1,
        battingTeam: teamAShort,
        bowlingTeam: teamBShort,
        score: { runs: 0, wickets: 0, legalBalls: 0 },
        target: null,
        result: null,
      },
    },
    { returnDocument: "after" }
  );

  return resetMatch;
};

const startSecondInnings = async (match, innings1Score) => {
  const teamAShort = match.teams.teamA.shortName;
  const teamBShort = match.teams.teamB.shortName;
  const target = innings1Score.runs + 1;

  const updatedMatch = await Match.findByIdAndUpdate(
    match._id,
    {
      $set: {
        status: "live",
        currentInnings: 2,
        battingTeam: teamBShort,
        bowlingTeam: teamAShort,
        score: { runs: 0, wickets: 0, legalBalls: 0 },
        target,
        result: null,
      },
    },
    { returnDocument: "after" }
  );

  return updatedMatch;
};

const simulateNextDelivery = async (
  matchId,
  {
    deliveryFn = generateDelivery,
    allowReset = matchId === DEMO_MATCH_ID,
    waitForLock = true,
    lockWaitTimeoutMs = DEFAULT_LOCK_WAIT_TIMEOUT_MS,
  } = {}
) => {
  return withMatchLock(
    matchId,
    async () => {
      let match = await Match.findById(matchId);
      if (!match && matchId === DEMO_MATCH_ID) {
        match = await initDemoMatch();
      }

      if (!match) {
        const err = new Error("Match not found");
        err.statusCode = 404;
        throw err;
      }

      const maxLegalBalls = match.oversPerInnings * 6;

      if (match.status === "completed") {
        if (!allowReset) {
          const err = new Error("Match is already completed");
          err.statusCode = 409;
          throw err;
        }
        match = await resetMatchCycle(match);
      }

      let currentInnings = match.currentInnings === 2 ? 2 : 1;
      let inningsScore = await calculateInningsScore(matchId, currentInnings);

      const inningsEnded =
        inningsScore.wickets >= MAX_WICKETS ||
        inningsScore.legalBalls >= maxLegalBalls ||
        (currentInnings === 2 && match.target !== null && inningsScore.runs >= match.target);

      if (inningsEnded) {
        if (currentInnings === 1) {
          match = await startSecondInnings(match, inningsScore);
          currentInnings = 2;
          inningsScore = await calculateInningsScore(matchId, 2);
        } else if (allowReset) {
          match = await resetMatchCycle(match);
          currentInnings = 1;
          inningsScore = await calculateInningsScore(matchId, 1);
        } else {
          const err = new Error("Match is already completed");
          err.statusCode = 409;
          throw err;
        }
      }

      const nextSeq = inningsScore.lastSeq + 1;
      const prevLegalBalls = inningsScore.legalBalls;

      const generatedAt = Date.now();

      const delivery = deliveryFn({
        battingTeam: match.battingTeam,
        bowlingTeam: match.bowlingTeam,
        currentWickets: inningsScore.wickets,
        innings: currentInnings,
        seq: nextSeq,
      });

      const isLegal = Boolean(delivery.isLegal);
      const over = Math.floor(prevLegalBalls / 6);
      const ballNumber = isLegal ? (prevLegalBalls % 6) + 1 : prevLegalBalls % 6;

      const savedBall = await Ball.create({
        matchId,
        innings: currentInnings,
        seq: nextSeq,
        over,
        ball: ballNumber,
        runs: delivery.runs ?? 0,
        extras: delivery.extras ?? 0,
        extraType: delivery.extraType ?? "none",
        isLegal,
        wicket: {
          isWicket: Boolean(delivery.wicket?.isWicket),
          kind: delivery.wicket?.kind || "none",
          playerOut: delivery.wicket?.playerOut || null,
          fielder: delivery.wicket?.fielder || null,
        },
        commentary: delivery.commentary || "",
      });

      const persistedAt = Date.now();

      // Recalculate scoreboard strictly from persisted Ball documents.
      const updatedScore = await calculateInningsScore(matchId, currentInnings);
      const inningsNowOver =
        updatedScore.wickets >= MAX_WICKETS ||
        updatedScore.legalBalls >= maxLegalBalls ||
        (currentInnings === 2 && match.target !== null && updatedScore.runs >= match.target);

      let updateFields = {
        status: "live",
        currentInnings,
        battingTeam: match.battingTeam,
        bowlingTeam: match.bowlingTeam,
        score: {
          runs: updatedScore.runs,
          wickets: updatedScore.wickets,
          legalBalls: updatedScore.legalBalls,
        },
      };

      let cachedInn1Score = currentInnings === 1 ? updatedScore : null;

      if (inningsNowOver && currentInnings === 1) {
        updateFields = {
          status: "live",
          currentInnings: 2,
          battingTeam: match.teams.teamB.shortName,
          bowlingTeam: match.teams.teamA.shortName,
          score: { runs: 0, wickets: 0, legalBalls: 0 },
          target: updatedScore.runs + 1,
          result: null,
        };
      } else if (inningsNowOver && currentInnings === 2) {
        cachedInn1Score = await calculateInningsScore(matchId, 1);
        updateFields = {
          status: "completed",
          currentInnings: 2,
          battingTeam: match.teams.teamB.shortName,
          bowlingTeam: match.teams.teamA.shortName,
          score: {
            runs: updatedScore.runs,
            wickets: updatedScore.wickets,
            legalBalls: updatedScore.legalBalls,
          },
          target: match.target ?? cachedInn1Score.runs + 1,
          result: getMatchResultText({
            team1: match.teams.teamA.shortName,
            team2: match.teams.teamB.shortName,
            runs1: cachedInn1Score.runs,
            runs2: updatedScore.runs,
            wickets2: updatedScore.wickets,
          }),
        };
      }

      const [updatedMatch, inn1Score, inn2Score] = await Promise.all([
        Match.findByIdAndUpdate(
          matchId,
          { $set: updateFields },
          { returnDocument: "after" }
        ),
        cachedInn1Score
          ? Promise.resolve(cachedInn1Score)
          : calculateInningsScore(matchId, 1),
        currentInnings === 2
          ? Promise.resolve(updatedScore)
          : calculateInningsScore(matchId, 2),
      ]);

      const transitioned = inningsNowOver
        ? currentInnings === 1
          ? "NEW_INNINGS"
          : "MATCH_COMPLETED"
        : null;

      // Score pending predictions idempotently once an over completes (6 legal balls)
      // or the innings ends mid-over. Non-fatal so scoring errors never block live play.
      const overCompleted =
        isLegal && updatedScore.legalBalls > 0 && updatedScore.legalBalls % 6 === 0;
      if (overCompleted || inningsNowOver) {
        try {
          await scoreOverPredictions(matchId, currentInnings, savedBall.over, {
            forcePartial: inningsNowOver,
          });
        } catch (scoringError) {
          console.error(
            `Prediction scoring error (${matchId} inn ${currentInnings} ov ${savedBall.over}): ${scoringError.message}`
          );
        }
      }

      // Broadcast strictly AFTER both Ball and Match updates are persisted in MongoDB.
      const ballJson = savedBall.toJSON();
      if (ballBroadcastHandler) {
        try {
          ballBroadcastHandler({
            ball: ballJson,
            inningsScore: updatedScore,
            match: updatedMatch,
            transitioned,
            generatedAt,
            persistedAt,
          });
        } catch (broadcastError) {
          console.error(`Ball broadcast error: ${broadcastError.message}`);
        }
      }

      // Trigger AI commentary strictly asynchronously (fire-and-forget) AFTER persistence & live broadcast.
      // Pass the teams from BEFORE any innings-transition swap so the 10th wicket stays grounded.
      if (commentaryHandler) {
        const commentaryMatchContext = {
          _id: match._id,
          battingTeam: match.battingTeam,
          bowlingTeam: match.bowlingTeam,
        };
        setImmediate(() => {
          Promise.resolve(
            commentaryHandler({
              ball: ballJson,
              match: commentaryMatchContext,
            })
          ).catch((commentaryError) => {
            console.warn(`Async commentary error: ${commentaryError.message}`);
          });
        });
      }

      return {
        ball: savedBall,
        inningsScore: updatedScore,
        inningsScores: { 1: inn1Score, 2: inn2Score },
        overs: formatOvers(updatedScore.legalBalls),
        match: updatedMatch,
        transitioned,
        generatedAt,
        persistedAt,
      };
    },
    { wait: waitForLock, waitTimeoutMs: lockWaitTimeoutMs }
  );
};

const runSimulationTick = async ({ deliveryFn = state.deliveryFn } = {}) => {
  if (state.isTicking) {
    return null;
  }

  state.isTicking = true;

  try {
    const result = await simulateNextDelivery(DEMO_MATCH_ID, {
      deliveryFn,
      allowReset: true,
      waitForLock: false,
    });

    state.ticksProcessed += 1;
    state.lastError = null;
    return result;
  } catch (error) {
    if (error.code === 11000 || error.statusCode === 409) {
      console.warn(`Demo simulator skipped tick: ${error.message}`);
      return null;
    }
    state.lastError = error.message;
    console.error(`Demo simulator error: ${error.message}`);
    return null;
  } finally {
    state.isTicking = false;
  }
};

const scheduleNextTickWithDelay = (delayMs) => {
  if (!state.isRunning) {
    return;
  }

  state.timerId = setTimeout(async () => {
    const startedAt = Date.now();
    await runSimulationTick();
    if (!state.isRunning) {
      return;
    }
    const elapsed = Date.now() - startedAt;
    const nextDelay = Math.max(50, state.intervalMs - elapsed);
    scheduleNextTickWithDelay(nextDelay);
  }, delayMs);
};

const startDemoSimulator = ({ intervalMs, deliveryFn } = {}) => {
  if (state.isRunning) {
    return {
      started: false,
      reason: "Simulator is already running",
      status: getSimulatorStatus(),
    };
  }

  const envInterval = Number(process.env.SIMULATOR_INTERVAL_MS);
  const resolvedInterval =
    typeof intervalMs === "number" && Number.isFinite(intervalMs) && intervalMs > 0
      ? intervalMs
      : Number.isFinite(envInterval) && envInterval > 0
        ? Math.min(envInterval, 3000)
        : DEFAULT_INTERVAL_MS;

  state.intervalMs = resolvedInterval;
  state.deliveryFn = typeof deliveryFn === "function" ? deliveryFn : generateDelivery;
  state.isRunning = true;

  scheduleNextTickWithDelay(0);

  return {
    started: true,
    status: getSimulatorStatus(),
  };
};

const stopDemoSimulator = () => {
  if (state.timerId) {
    clearTimeout(state.timerId);
    state.timerId = null;
  }
  state.isRunning = false;
  return getSimulatorStatus();
};

const getSimulatorStatus = () => ({
  isRunning: state.isRunning,
  isTicking: state.isTicking,
  intervalMs: state.intervalMs,
  ticksProcessed: state.ticksProcessed,
  lastError: state.lastError,
});

module.exports = {
  DEFAULT_INTERVAL_MS,
  DEFAULT_LOCK_WAIT_TIMEOUT_MS,
  MAX_WICKETS,
  setBallBroadcastHandler,
  setCommentaryHandler,
  withMatchLock,
  simulateNextDelivery,
  startDemoSimulator,
  stopDemoSimulator,
  runSimulationTick,
  getSimulatorStatus,
};
