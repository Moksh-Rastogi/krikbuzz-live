const Match = require("../models/Match");
const Ball = require("../models/Ball");
const {
  calculateAllMatchesScoreMap,
  attachDerivedScore,
} = require("../services/scoreboardService");
const { simulateNextDelivery } = require("../simulator/demoSimulator");

const NON_NEGATIVE_INT_REGEX = /^\d+$/;

const getMatches = async (_req, res, next) => {
  try {
    const matchDocs = await Match.find({}).sort({ createdAt: -1 }).lean();
    const matchIds = matchDocs.map((m) => m._id);
    const scoreMap = await calculateAllMatchesScoreMap(matchIds);

    const matches = matchDocs.map((doc) =>
      attachDerivedScore(doc, scoreMap.get(doc._id))
    );

    return res.status(200).json({ matches });
  } catch (error) {
    return next(error);
  }
};

const getMatchBalls = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { since, innings } = req.query;

    let sinceSeq = 0;
    if (since !== undefined && since !== "") {
      if (typeof since !== "string" || !NON_NEGATIVE_INT_REGEX.test(since)) {
        return res.status(400).json({
          message: "Query parameter 'since' must be a non-negative integer",
        });
      }
      sinceSeq = Number.parseInt(since, 10);
      if (!Number.isSafeInteger(sinceSeq)) {
        return res.status(400).json({
          message: "Query parameter 'since' is out of range",
        });
      }
    }

    const filter = {
      matchId: id,
      seq: { $gt: sinceSeq },
    };

    if (innings !== undefined && innings !== "") {
      if (innings !== "1" && innings !== "2") {
        return res.status(400).json({
          message: "Query parameter 'innings' must be 1 or 2",
        });
      }
      filter.innings = Number.parseInt(innings, 10);
    }

    const matchExists = await Match.exists({ _id: id });
    if (!matchExists) {
      return res.status(404).json({ message: "Match not found" });
    }

    const balls = await Ball.find(filter)
      .sort({ seq: 1, innings: 1 })
      .select("-__v")
      .lean();

    return res.status(200).json({ balls });
  } catch (error) {
    return next(error);
  }
};

const simulateMatch = async (req, res, next) => {
  try {
    const { id } = req.params;

    const result = await simulateNextDelivery(id, { waitForLock: true });
    const matchWithDerivedScore = attachDerivedScore(
      result.match.toObject(),
      result.inningsScores
    );

    return res.status(201).json({
      message: "Delivery simulated successfully",
      ball: result.ball.toJSON(),
      score: matchWithDerivedScore.score,
      match: matchWithDerivedScore,
      transitioned: result.transitioned,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.code === 11000) {
      return res.status(409).json({
        message: "Concurrent delivery conflict, please retry",
      });
    }
    return next(error);
  }
};

module.exports = {
  getMatches,
  getMatchBalls,
  simulateMatch,
};
