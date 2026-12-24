const {
  submitPredictionForMatch,
  getMatchLeaderboard,
  getUserMatchPredictions,
} = require("../services/predictionService");

const submitPrediction = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const { innings, over, bucket } = req.body || {};

    if (innings === undefined || over === undefined || bucket === undefined) {
      return res.status(400).json({
        message: "innings, over, and bucket are required",
      });
    }

    if (typeof innings !== "number" || !Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
      return res.status(400).json({
        message: "innings must be integer 1 or 2",
      });
    }

    if (typeof over !== "number" || !Number.isInteger(over) || over < 0) {
      return res.status(400).json({
        message: "over must be a non-negative integer (0-indexed)",
      });
    }

    if (typeof bucket !== "string") {
      return res.status(400).json({
        message: "bucket must be one of: 0-5, 6-10, 11+",
      });
    }

    const prediction = await submitPredictionForMatch({
      userId: req.user._id,
      matchId,
      innings,
      over,
      bucket: bucket.trim(),
    });

    return res.status(201).json({
      message: "Prediction submitted successfully",
      prediction: prediction.toJSON(),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.code === 11000) {
      return res.status(409).json({
        message: "Prediction already exists for this user, match, innings, and over",
      });
    }
    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map((e) => e.message);
      return res.status(400).json({ message: messages.join(", ") });
    }
    return next(error);
  }
};

const getLeaderboard = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const result = await getMatchLeaderboard(matchId);
    return res.status(200).json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return next(error);
  }
};

const getMyPredictions = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const result = await getUserMatchPredictions(req.user._id, matchId);
    return res.status(200).json(result);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return next(error);
  }
};

module.exports = { submitPrediction, getLeaderboard, getMyPredictions };
