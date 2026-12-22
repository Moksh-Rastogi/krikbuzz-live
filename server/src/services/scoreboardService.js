const Ball = require("../models/Ball");
const Match = require("../models/Match");

const formatOvers = (legalBalls) => {
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  const completedOvers = Math.floor(safeBalls / 6);
  const remainingBalls = safeBalls % 6;
  return `${completedOvers}.${remainingBalls}`;
};

const calculateRunRate = (runs, legalBalls) => {
  if (!legalBalls || legalBalls <= 0) {
    return 0;
  }
  return Number(((runs / legalBalls) * 6).toFixed(2));
};

const EMPTY_INNINGS_SCORE = Object.freeze({
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  overs: "0.0",
  runRate: 0,
  extras: 0,
  wides: 0,
  noBalls: 0,
  fours: 0,
  sixes: 0,
  lastSeq: 0,
  totalDeliveries: 0,
});

const formatInningsStats = (innings, stats) => {
  if (!stats) {
    return { ...EMPTY_INNINGS_SCORE, innings };
  }

  return {
    innings,
    runs: stats.runs,
    wickets: stats.wickets,
    legalBalls: stats.legalBalls,
    overs: formatOvers(stats.legalBalls),
    runRate: calculateRunRate(stats.runs, stats.legalBalls),
    extras: stats.extras,
    wides: stats.wides,
    noBalls: stats.noBalls,
    fours: stats.fours,
    sixes: stats.sixes,
    lastSeq: stats.lastSeq || 0,
    totalDeliveries: stats.totalDeliveries,
  };
};

const calculateInningsScore = async (matchId, innings) => {
  const [stats] = await Ball.aggregate([
    { $match: { matchId, innings } },
    {
      $group: {
        _id: null,
        runs: { $sum: { $add: ["$runs", "$extras"] } },
        wickets: { $sum: { $cond: ["$wicket.isWicket", 1, 0] } },
        legalBalls: { $sum: { $cond: ["$isLegal", 1, 0] } },
        extras: { $sum: "$extras" },
        wides: { $sum: { $cond: [{ $eq: ["$extraType", "wide"] }, 1, 0] } },
        noBalls: { $sum: { $cond: [{ $eq: ["$extraType", "no_ball"] }, 1, 0] } },
        fours: { $sum: { $cond: [{ $eq: ["$runs", 4] }, 1, 0] } },
        sixes: { $sum: { $cond: [{ $eq: ["$runs", 6] }, 1, 0] } },
        lastSeq: { $max: "$seq" },
        totalDeliveries: { $sum: 1 },
      },
    },
  ]);

  return formatInningsStats(innings, stats);
};

const calculateAllMatchesScoreMap = async (matchIds) => {
  const scoreMap = new Map();
  if (!Array.isArray(matchIds) || matchIds.length === 0) {
    return scoreMap;
  }

  const rows = await Ball.aggregate([
    { $match: { matchId: { $in: matchIds } } },
    {
      $group: {
        _id: { matchId: "$matchId", innings: "$innings" },
        runs: { $sum: { $add: ["$runs", "$extras"] } },
        wickets: { $sum: { $cond: ["$wicket.isWicket", 1, 0] } },
        legalBalls: { $sum: { $cond: ["$isLegal", 1, 0] } },
        extras: { $sum: "$extras" },
        wides: { $sum: { $cond: [{ $eq: ["$extraType", "wide"] }, 1, 0] } },
        noBalls: { $sum: { $cond: [{ $eq: ["$extraType", "no_ball"] }, 1, 0] } },
        fours: { $sum: { $cond: [{ $eq: ["$runs", 4] }, 1, 0] } },
        sixes: { $sum: { $cond: [{ $eq: ["$runs", 6] }, 1, 0] } },
        lastSeq: { $max: "$seq" },
        totalDeliveries: { $sum: 1 },
      },
    },
  ]);

  for (const row of rows) {
    const { matchId, innings } = row._id;
    if (!scoreMap.has(matchId)) {
      scoreMap.set(matchId, {});
    }
    scoreMap.get(matchId)[innings] = formatInningsStats(innings, row);
  }

  return scoreMap;
};

const attachDerivedScore = (matchDoc, inningsMap = {}) => {
  const innings1 = inningsMap[1] || { ...EMPTY_INNINGS_SCORE, innings: 1 };
  const innings2 = inningsMap[2] || { ...EMPTY_INNINGS_SCORE, innings: 2 };
  const current = matchDoc.currentInnings === 2 ? innings2 : innings1;

  return {
    _id: matchDoc._id,
    id: matchDoc._id,
    title: matchDoc.title,
    format: matchDoc.format,
    oversPerInnings: matchDoc.oversPerInnings,
    teams: matchDoc.teams,
    status: matchDoc.status,
    currentInnings: matchDoc.currentInnings,
    battingTeam: matchDoc.battingTeam,
    bowlingTeam: matchDoc.bowlingTeam,
    target: matchDoc.target,
    result: matchDoc.result,
    score: {
      runs: current.runs,
      wickets: current.wickets,
      legalBalls: current.legalBalls,
      overs: current.overs,
      runRate: current.runRate,
      extras: current.extras,
      lastSeq: current.lastSeq,
    },
    innings: {
      1: innings1,
      2: innings2,
    },
    createdAt: matchDoc.createdAt,
    updatedAt: matchDoc.updatedAt,
  };
};

const calculateMatchScoreboard = async (matchId) => {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    return null;
  }

  const [innings1, innings2] = await Promise.all([
    calculateInningsScore(matchId, 1),
    calculateInningsScore(matchId, 2),
  ]);

  const current = match.currentInnings === 2 ? innings2 : innings1;

  return {
    matchId: match._id,
    title: match.title,
    status: match.status,
    currentInnings: match.currentInnings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    target: match.target,
    result: match.result,
    score: {
      runs: current.runs,
      wickets: current.wickets,
      legalBalls: current.legalBalls,
      overs: current.overs,
      runRate: current.runRate,
      extras: current.extras,
    },
    innings: {
      1: innings1,
      2: innings2,
    },
  };
};

module.exports = {
  formatOvers,
  calculateRunRate,
  calculateInningsScore,
  calculateAllMatchesScoreMap,
  attachDerivedScore,
  calculateMatchScoreboard,
};
