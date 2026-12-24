const express = require("express");
const {
  getMatches,
  getMatchBalls,
  simulateMatch,
} = require("../controllers/matchController");
const {
  submitPrediction,
  getLeaderboard,
  getMyPredictions,
} = require("../controllers/predictionController");
const { protect, adminOnly } = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/", getMatches);
router.get("/:id/balls", getMatchBalls);
router.get("/:id/leaderboard", getLeaderboard);
router.get("/:id/predictions/me", protect, getMyPredictions);
router.post("/:id/predictions", protect, submitPrediction);
router.post("/:id/simulate", protect, adminOnly, simulateMatch);

module.exports = router;
