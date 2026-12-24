const Match = require("../models/Match");
const Ball = require("../models/Ball");
const Prediction = require("../models/Prediction");
const { calculateInningsScore } = require("./scoreboardService");

const { PREDICTION_BUCKETS } = Prediction;
const MAX_WICKETS = 10;

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const getBucketForRuns = (totalRuns) => {
  const safeRuns = Number(totalRuns) || 0;
  if (safeRuns <= 5) {
    return "0-5";
  }
  if (safeRuns <= 10) {
    return "6-10";
  }
  return "11+";
};

const calculatePredictionPoints = (predictedBucket, actualRuns) => {
  const predictedIndex = PREDICTION_BUCKETS.indexOf(predictedBucket);
  if (predictedIndex === -1) {
    throw new Error(`Invalid prediction bucket: ${predictedBucket}`);
  }

  const actualBucket = getBucketForRuns(actualRuns);
  const actualIndex = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predictedIndex - actualIndex);

  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
};

const getOverStats = async (matchId, innings, over) => {
  const [stats] = await Ball.aggregate([
    { $match: { matchId, innings, over } },
    {
      $group: {
        _id: null,
        totalRuns: { $sum: { $add: ["$runs", "$extras"] } },
        legalBalls: { $sum: { $cond: ["$isLegal", 1, 0] } },
        totalDeliveries: { $sum: 1 },
      },
    },
  ]);

  if (!stats) {
    return { totalRuns: 0, legalBalls: 0, totalDeliveries: 0 };
  }

  return {
    totalRuns: stats.totalRuns,
    legalBalls: stats.legalBalls,
    totalDeliveries: stats.totalDeliveries,
  };
};

const submitPredictionForMatch = async ({
  userId,
  matchId,
  innings,
  over,
  bucket,
}) => {
  if (!PREDICTION_BUCKETS.includes(bucket)) {
    throw createHttpError(400, "bucket must be one of: 0-5, 6-10, 11+");
  }

  if (innings !== 1 && innings !== 2) {
    throw createHttpError(400, "innings must be 1 or 2");
  }

  if (!Number.isInteger(over) || over < 0) {
    throw createHttpError(400, "over must be a non-negative integer (0-indexed)");
  }

  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw createHttpError(404, "Match not found");
  }

  if (over >= match.oversPerInnings) {
    throw createHttpError(
      400,
      `over must be between 0 and ${match.oversPerInnings - 1} for this match`
    );
  }

  if (match.status === "completed") {
    throw createHttpError(409, "Match is already completed; predictions are closed");
  }

  if (innings < match.currentInnings) {
    throw createHttpError(409, `Innings ${innings} is already completed; predictions are locked`);
  }

  // Server-side lock check derived strictly from persisted Ball records.
  if (innings === match.currentInnings) {
    const [inningsScore, targetOverStarted] = await Promise.all([
      calculateInningsScore(matchId, innings),
      Ball.exists({ matchId, innings, over }),
    ]);

    const maxLegalBalls = match.oversPerInnings * 6;
    if (
      inningsScore.wickets >= MAX_WICKETS ||
      inningsScore.legalBalls >= maxLegalBalls ||
      (innings === 2 && match.target !== null && inningsScore.runs >= match.target)
    ) {
      throw createHttpError(409, `Innings ${innings} has already ended; predictions are locked`);
    }

    const completedOvers = Math.floor(inningsScore.legalBalls / 6);
    if (over < completedOvers) {
      throw createHttpError(409, `Over ${over} is already completed; predictions are locked`);
    }

    // Lock as soon as ANY delivery (legal, wide, or no-ball) is recorded in the target over.
    if (targetOverStarted) {
      throw createHttpError(409, `Over ${over} has already started; predictions are locked`);
    }
  }

  // Explicit duplicate check for clean 409 response (unique index enforces atomically).
  const existing = await Prediction.exists({
    userId,
    matchId,
    innings,
    over,
  });
  if (existing) {
    throw createHttpError(
      409,
      `You have already submitted a prediction for innings ${innings}, over ${over}`
    );
  }

  try {
    const prediction = await Prediction.create({
      userId,
      matchId,
      innings,
      over,
      bucket,
      points: 0,
      status: "pending",
    });

    return prediction;
  } catch (error) {
    if (error.code === 11000) {
      throw createHttpError(
        409,
        `You have already submitted a prediction for innings ${innings}, over ${over}`
      );
    }
    throw error;
  }
};

const scoreOverPredictions = async (
  matchId,
  innings,
  over,
  { forcePartial = false } = {}
) => {
  const overStats = await getOverStats(matchId, innings, over);

  if (overStats.totalDeliveries === 0) {
    return {
      scoredCount: 0,
      skipped: true,
      reason: "no_balls",
      overStats,
    };
  }

  if (!forcePartial && overStats.legalBalls < 6) {
    return {
      scoredCount: 0,
      skipped: true,
      reason: "over_incomplete",
      overStats,
    };
  }

  const pendingBuckets = await Prediction.distinct("bucket", {
    matchId,
    innings,
    over,
    status: "pending",
  });

  if (pendingBuckets.length === 0) {
    return {
      scoredCount: 0,
      skipped: true,
      reason: "no_pending_predictions",
      overStats,
      actualBucket: getBucketForRuns(overStats.totalRuns),
    };
  }

  const actualBucket = getBucketForRuns(overStats.totalRuns);
  const scoredAt = new Date();
  let scoredCount = 0;

  // Atomic conditional updates guard `status: "pending"` so points can never be awarded twice.
  for (const bucket of pendingBuckets) {
    const points = calculatePredictionPoints(bucket, overStats.totalRuns);
    const updateResult = await Prediction.updateMany(
      {
        matchId,
        innings,
        over,
        bucket,
        status: "pending",
      },
      {
        $set: {
          status: "scored",
          points,
          actualRuns: overStats.totalRuns,
          actualBucket,
          scoredAt,
        },
      }
    );
    scoredCount += updateResult.modifiedCount || 0;
  }

  return {
    scoredCount,
    skipped: false,
    actualRuns: overStats.totalRuns,
    actualBucket,
    overStats,
  };
};

const scorePendingCompletedOvers = async (matchId) => {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    return { totalScored: 0, checkedOvers: 0 };
  }

  const pendingOvers = await Prediction.aggregate([
    { $match: { matchId, status: "pending" } },
    { $group: { _id: { innings: "$innings", over: "$over" } } },
  ]);

  if (pendingOvers.length === 0) {
    return { totalScored: 0, checkedOvers: 0 };
  }

  const maxLegalBalls = match.oversPerInnings * 6;
  const innCache = new Map();
  let totalScored = 0;

  for (const entry of pendingOvers) {
    const { innings, over } = entry._id;

    if (!innCache.has(innings)) {
      innCache.set(innings, await calculateInningsScore(matchId, innings));
    }
    const innScore = innCache.get(innings);

    const inningsEnded =
      match.status === "completed" ||
      innings < match.currentInnings ||
      innScore.wickets >= MAX_WICKETS ||
      innScore.legalBalls >= maxLegalBalls ||
      (innings === 2 && match.target !== null && innScore.runs >= match.target);

    const result = await scoreOverPredictions(matchId, innings, over, {
      forcePartial: inningsEnded,
    });
    totalScored += result.scoredCount;
  }

  return { totalScored, checkedOvers: pendingOvers.length };
};

const getMatchLeaderboard = async (matchId) => {
  const matchExists = await Match.exists({ _id: matchId });
  if (!matchExists) {
    throw createHttpError(404, "Match not found");
  }

  const rows = await Prediction.aggregate([
    {
      $match: {
        matchId,
        status: "scored",
      },
    },
    {
      $group: {
        _id: "$userId",
        totalPoints: { $sum: "$points" },
        correctPredictions: {
          $sum: { $cond: [{ $eq: ["$points", 10] }, 1, 0] },
        },
        scoredPredictions: { $sum: 1 },
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        pipeline: [{ $project: { _id: 0, name: 1 } }],
        as: "user",
      },
    },
    {
      $project: {
        _id: 0,
        userId: { $toString: "$_id" },
        username: {
          $ifNull: [{ $arrayElemAt: ["$user.name", 0] }, "Unknown"],
        },
        totalPoints: 1,
        correctPredictions: 1,
        scoredPredictions: 1,
      },
    },
    {
      $sort: {
        totalPoints: -1,
        correctPredictions: -1,
        username: 1,
        userId: 1,
      },
    },
  ]);

  // Standard competition ranking (1, 1, 3, 4) for ties on totalPoints.
  const leaderboard = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const rank =
      i > 0 && row.totalPoints === rows[i - 1].totalPoints
        ? leaderboard[i - 1].rank
        : i + 1;

    leaderboard.push({
      rank,
      userId: row.userId,
      username: row.username,
      totalPoints: row.totalPoints,
      correctPredictions: row.correctPredictions,
      scoredPredictions: row.scoredPredictions,
    });
  }

  return {
    matchId,
    leaderboard,
  };
};

const getUserMatchPredictions = async (userId, matchId) => {
  const match = await Match.findById(matchId).select("_id title").lean();
  if (!match) {
    throw createHttpError(404, "Match not found");
  }

  const predictions = await Prediction.find({ userId, matchId })
    .sort({ innings: -1, over: -1, createdAt: -1 })
    .select("-__v")
    .lean();

  return {
    matchId: match._id,
    matchTitle: match.title,
    predictions: predictions.map((p) => ({
      ...p,
      matchTitle: match.title,
    })),
  };
};

module.exports = {
  PREDICTION_BUCKETS,
  getBucketForRuns,
  calculatePredictionPoints,
  getOverStats,
  submitPredictionForMatch,
  scoreOverPredictions,
  scorePendingCompletedOvers,
  getMatchLeaderboard,
  getUserMatchPredictions,
};
