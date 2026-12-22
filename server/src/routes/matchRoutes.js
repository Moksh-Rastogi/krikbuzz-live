const express = require("express");
const {
  getMatches,
  getMatchBalls,
  simulateMatch,
} = require("../controllers/matchController");
const { protect, adminOnly } = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/", getMatches);
router.get("/:id/balls", getMatchBalls);
router.post("/:id/simulate", protect, adminOnly, simulateMatch);

module.exports = router;
