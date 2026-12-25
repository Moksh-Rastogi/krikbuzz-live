const Ball = require("../models/Ball");
const CommentaryJob = require("../models/CommentaryJob");
const {
  generateCommentaryForBall,
  commitAndBroadcastCommentary,
} = require("./aiCommentaryService");

const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_LEASE_MS = 30000;
const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_MAX_RPM = 12;
const RETRY_BACKOFF_STEPS_MS = [2000, 5000, 15000, 45000, 120000];
const MAX_RETRY_DELAY_MS = 300000;

const workerState = {
  isRunning: false,
  isPolling: false,
  timerId: null,
  pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
  leaseMs: DEFAULT_LEASE_MS,
  maxRpm: DEFAULT_MAX_RPM,
  dispatchTimestamps: [], // rolling 60s window
  processedCount: 0,
  failedCount: 0,
  lastError: null,
};

const getConfiguredMaxRpm = (override) => {
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return override;
  }
  const envVal = Number(process.env.COMMENTARY_MAX_RPM);
  return Number.isFinite(envVal) && envVal > 0 ? envVal : DEFAULT_MAX_RPM;
};

const hasRpmCapacity = (now = Date.now(), maxRpm = workerState.maxRpm) => {
  const cutoff = now - 60000;
  workerState.dispatchTimestamps = workerState.dispatchTimestamps.filter((t) => t > cutoff);
  return workerState.dispatchTimestamps.length < maxRpm;
};

const recordDispatch = (now = Date.now()) => {
  workerState.dispatchTimestamps.push(now);
};

const computeRetryDelayMs = (attempts, retryAfterMs = null) => {
  const stepIdx = Math.min(Math.max(0, attempts - 1), RETRY_BACKOFF_STEPS_MS.length - 1);
  const expDelay = RETRY_BACKOFF_STEPS_MS[stepIdx];
  const providerDelay =
    typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? retryAfterMs
      : 0;
  return Math.min(Math.max(expDelay, providerDelay), MAX_RETRY_DELAY_MS);
};

/**
 * Enqueues exactly one durable CommentaryJob for a persisted Ball document.
 * Stores a frozen snapshot of ONLY that ball + pre-swap batting/bowling teams.
 * Idempotent via unique index on `ballId`. Never throws into live simulator path.
 */
const enqueueCommentaryJob = async ({ ball, match } = {}) => {
  if (!ball || !ball._id || !match) {
    return { enqueued: false, reason: "missing_ball_or_match", job: null };
  }

  const ballSnapshot = {
    battingTeam: match.battingTeam || null,
    bowlingTeam: match.bowlingTeam || null,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs ?? 0,
    extras: ball.extras ?? 0,
    extraType: ball.extraType || "none",
    isLegal: Boolean(ball.isLegal),
    wicket: {
      isWicket: Boolean(ball.wicket?.isWicket),
      kind: ball.wicket?.isWicket ? ball.wicket.kind || "none" : "none",
      playerOut: ball.wicket?.isWicket ? ball.wicket.playerOut || null : null,
      fielder: ball.wicket?.isWicket ? ball.wicket.fielder || null : null,
    },
  };

  try {
    const job = await CommentaryJob.findOneAndUpdate(
      { ballId: ball._id },
      {
        $setOnInsert: {
          ballId: ball._id,
          matchId: ball.matchId,
          innings: ball.innings,
          seq: ball.seq,
          ballSnapshot,
          status: "pending",
          attempts: 0,
          maxAttempts: DEFAULT_MAX_ATTEMPTS,
          nextRetryAt: new Date(),
          lockedUntil: null,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        setDefaultsOnInsert: true,
      }
    );

    // Mark ball softly as pending only if AI commentary has not already been committed.
    Ball.updateOne(
      { _id: ball._id, commentarySource: { $ne: "ai" } },
      { $set: { commentarySource: "pending" } }
    ).catch(() => {});

    return { enqueued: true, reason: null, job };
  } catch (error) {
    if (error.code === 11000) {
      const existing = await CommentaryJob.findOne({ ballId: ball._id }).catch(() => null);
      return { enqueued: false, reason: "duplicate_job", job: existing };
    }
    console.warn(`Commentary enqueue error (${ball.matchId} ${ball.innings}:${ball.seq}): ${error.message}`);
    return { enqueued: false, reason: "enqueue_error", job: null };
  }
};

/**
 * Deletes stale commentary jobs for a match (called during demo cycle resets).
 */
const cleanupMatchCommentaryJobs = async (matchId) => {
  if (!matchId) {
    return 0;
  }
  const res = await CommentaryJob.deleteMany({ matchId });
  return res.deletedCount || 0;
};

/**
 * Atomically claims the oldest due pending job OR a stale processing job (crash recovery).
 */
const claimNextJob = async ({ now = Date.now(), leaseMs = DEFAULT_LEASE_MS, matchId = null } = {}) => {
  const nowDate = new Date(now);
  const leaseDate = new Date(now + leaseMs);

  const filter = {
    $or: [
      { status: "pending", nextRetryAt: { $lte: nowDate } },
      { status: "processing", lockedUntil: { $lte: nowDate } },
    ],
  };
  if (matchId) {
    filter.matchId = matchId;
  }

  return CommentaryJob.findOneAndUpdate(
    filter,
    {
      $set: {
        status: "processing",
        lockedUntil: leaseDate,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { createdAt: 1 },
      returnDocument: "after",
    }
  );
};

/**
 * Processes a single claimed CommentaryJob using strictly its own frozen ballSnapshot.
 * Guarantees at-most-once AI commit & broadcast per Ball._id.
 */
const processClaimedJob = async (job, { now = Date.now() } = {}) => {
  if (!job) {
    return { outcome: "empty" };
  }

  // Ensure the target Ball document still exists (guards against demo match resets).
  const ballDoc = await Ball.findById(job.ballId)
    .select("_id commentarySource")
    .lean();

  if (!ballDoc) {
    await CommentaryJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "completed",
          lockedUntil: null,
          lastError: "ball_deleted_before_processing",
        },
      }
    );
    return { outcome: "ball_deleted", committed: false };
  }

  if (ballDoc.commentarySource === "ai") {
    await CommentaryJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "completed",
          lockedUntil: null,
          lastError: null,
        },
      }
    );
    return { outcome: "already_committed", committed: false };
  }

  const snap = job.ballSnapshot;
  const gen = await generateCommentaryForBall({
    ball: {
      _id: job.ballId,
      matchId: job.matchId,
      innings: snap.innings,
      seq: job.seq,
      over: snap.over,
      ball: snap.ball,
      runs: snap.runs,
      extras: snap.extras,
      extraType: snap.extraType,
      isLegal: snap.isLegal,
      wicket: snap.wicket,
    },
    match: {
      _id: job.matchId,
      battingTeam: snap.battingTeam,
      bowlingTeam: snap.bowlingTeam,
    },
  });

  if (gen.status === "ok" && gen.commentary) {
    const commitRes = await commitAndBroadcastCommentary({
      ballId: job.ballId,
      matchId: job.matchId,
      innings: job.innings,
      seq: job.seq,
      over: snap.over,
      ball: snap.ball,
      commentary: gen.commentary,
    });

    await CommentaryJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "completed",
          provider: gen.provider || null,
          model: gen.model || null,
          generatedCommentary: gen.commentary,
          lockedUntil: null,
          lastError: commitRes.committed ? null : "already_committed_or_deleted",
        },
      }
    );

    workerState.processedCount += 1;
    workerState.lastError = null;
    return {
      outcome: "completed",
      committed: commitRes.committed,
      provider: gen.provider,
      model: gen.model,
      commentary: gen.commentary,
      event: commitRes.event,
    };
  }

  // Never silently mark failed commentary as completed or swap in rule-based text.
  const delayMs = computeRetryDelayMs(job.attempts, gen.retryAfterMs);
  const exhausted = job.attempts >= job.maxAttempts;

  await CommentaryJob.updateOne(
    { _id: job._id },
    {
      $set: {
        status: exhausted ? "failed" : "pending",
        nextRetryAt: new Date(now + delayMs),
        lockedUntil: null,
        lastError: gen.reason || "provider_error",
      },
    }
  );

  if (exhausted) {
    workerState.failedCount += 1;
  }
  workerState.lastError = gen.reason || "provider_error";

  return {
    outcome: exhausted ? "failed_recoverable" : "retry_scheduled",
    committed: false,
    reason: gen.reason || "provider_error",
    retryDelayMs: delayMs,
  };
};

/**
 * Re-queues previously failed jobs for recovery (e.g., after quota resets).
 */
const requeueFailedJobs = async ({ matchId = null } = {}) => {
  const filter = { status: "failed" };
  if (matchId) filter.matchId = matchId;
  const res = await CommentaryJob.updateMany(filter, {
    $set: {
      status: "pending",
      attempts: 0,
      nextRetryAt: new Date(),
      lockedUntil: null,
    },
  });
  return res.modifiedCount || 0;
};

const runWorkerPoll = async ({ matchId = null, bypassRpm = false } = {}) => {
  if (workerState.isPolling) {
    return null;
  }

  workerState.isPolling = true;
  try {
    const now = Date.now();
    if (!bypassRpm && !hasRpmCapacity(now)) {
      return { outcome: "rate_limited" };
    }

    const job = await claimNextJob({ now, leaseMs: workerState.leaseMs, matchId });
    if (!job) {
      return null;
    }

    if (!bypassRpm) {
      recordDispatch(now);
    }

    return await processClaimedJob(job, { now });
  } catch (error) {
    workerState.lastError = error.message;
    console.warn(`Commentary worker error: ${error.message}`);
    return { outcome: "error", reason: error.message };
  } finally {
    workerState.isPolling = false;
  }
};

const scheduleNextPoll = () => {
  if (!workerState.isRunning) {
    return;
  }
  workerState.timerId = setTimeout(async () => {
    await runWorkerPoll();
    if (workerState.isRunning) {
      scheduleNextPoll();
    }
  }, workerState.pollIntervalMs);
};

const startCommentaryWorker = ({ pollIntervalMs, leaseMs, maxRpm } = {}) => {
  if (workerState.isRunning) {
    return { started: false, reason: "Worker already running", status: getCommentaryWorkerStatus() };
  }

  workerState.pollIntervalMs =
    typeof pollIntervalMs === "number" && pollIntervalMs > 0
      ? pollIntervalMs
      : DEFAULT_POLL_INTERVAL_MS;
  workerState.leaseMs =
    typeof leaseMs === "number" && leaseMs > 0 ? leaseMs : DEFAULT_LEASE_MS;
  workerState.maxRpm = getConfiguredMaxRpm(maxRpm);
  workerState.isRunning = true;

  scheduleNextPoll();

  return { started: true, status: getCommentaryWorkerStatus() };
};

const stopCommentaryWorker = () => {
  if (workerState.timerId) {
    clearTimeout(workerState.timerId);
    workerState.timerId = null;
  }
  workerState.isRunning = false;
  return getCommentaryWorkerStatus();
};

const resetWorkerMetrics = () => {
  workerState.dispatchTimestamps = [];
  workerState.processedCount = 0;
  workerState.failedCount = 0;
  workerState.lastError = null;
};

const getCommentaryWorkerStatus = () => ({
  isRunning: workerState.isRunning,
  isPolling: workerState.isPolling,
  pollIntervalMs: workerState.pollIntervalMs,
  leaseMs: workerState.leaseMs,
  maxRpm: workerState.maxRpm,
  processedCount: workerState.processedCount,
  failedCount: workerState.failedCount,
  lastError: workerState.lastError,
});

module.exports = {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_LEASE_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_RPM,
  RETRY_BACKOFF_STEPS_MS,
  computeRetryDelayMs,
  enqueueCommentaryJob,
  cleanupMatchCommentaryJobs,
  claimNextJob,
  processClaimedJob,
  requeueFailedJobs,
  runWorkerPoll,
  startCommentaryWorker,
  stopCommentaryWorker,
  resetWorkerMetrics,
  getCommentaryWorkerStatus,
};
