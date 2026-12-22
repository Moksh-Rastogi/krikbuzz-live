const Match = require("../models/Match");

const DEMO_MATCH_ID = "demo";

const DEFAULT_DEMO_MATCH = Object.freeze({
  _id: DEMO_MATCH_ID,
  title: "IND vs AUS - Demo T20",
  format: "T20",
  oversPerInnings: 20,
  teams: {
    teamA: {
      name: "India",
      shortName: "IND",
    },
    teamB: {
      name: "Australia",
      shortName: "AUS",
    },
  },
  status: "upcoming",
  currentInnings: 1,
  battingTeam: "IND",
  bowlingTeam: "AUS",
  score: {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
  },
  target: null,
  result: null,
});

const initDemoMatch = async () => {
  try {
    const match = await Match.findOneAndUpdate(
      { _id: DEMO_MATCH_ID },
      { $setOnInsert: DEFAULT_DEMO_MATCH },
      {
        upsert: true,
        returnDocument: "after",
        setDefaultsOnInsert: true,
      }
    );

    return match;
  } catch (error) {
    if (error.code === 11000) {
      return Match.findById(DEMO_MATCH_ID);
    }
    throw error;
  }
};

module.exports = {
  DEMO_MATCH_ID,
  DEFAULT_DEMO_MATCH,
  initDemoMatch,
};
