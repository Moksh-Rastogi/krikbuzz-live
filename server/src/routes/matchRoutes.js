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
const { postChat, getChat } = require("../controllers/chatController");
const { postAskMatch } = require("../controllers/askController");
const { protect, adminOnly } = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/", getMatches);
router.get("/:id/balls", getMatchBalls);
router.get("/:id/leaderboard", getLeaderboard);
router.get("/:id/chat", protect, getChat);
router.post("/:id/chat", protect, postChat);
router.post("/:id/ask", postAskMatch);
router.get("/:id/predictions/me", protect, getMyPredictions);
router.post("/:id/predictions", protect, submitPrediction);
router.post("/:id/simulate", protect, adminOnly, simulateMatch);

module.exports = router;
