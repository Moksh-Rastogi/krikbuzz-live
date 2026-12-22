const mongoose = require("mongoose");

const teamSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Team name is required"],
      trim: true,
    },
    shortName: {
      type: String,
      required: [true, "Team short name is required"],
      uppercase: true,
      trim: true,
      maxlength: [5, "Team short name cannot exceed 5 characters"],
    },
  },
  { _id: false }
);

const scoreSchema = new mongoose.Schema(
  {
    runs: {
      type: Number,
      default: 0,
      min: [0, "Runs cannot be negative"],
    },
    wickets: {
      type: Number,
      default: 0,
      min: [0, "Wickets cannot be negative"],
      max: [10, "Wickets cannot exceed 10"],
    },
    legalBalls: {
      type: Number,
      default: 0,
      min: [0, "Legal balls cannot be negative"],
    },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: [true, "Match ID is required"],
      trim: true,
    },
    title: {
      type: String,
      required: [true, "Match title is required"],
      trim: true,
    },
    format: {
      type: String,
      enum: ["T20", "ODI", "TEST", "CUSTOM"],
      default: "T20",
    },
    oversPerInnings: {
      type: Number,
      required: [true, "Overs per innings is required"],
      min: [1, "Overs per innings must be at least 1"],
      default: 20,
      validate: {
        validator: Number.isInteger,
        message: "Overs per innings must be an integer",
      },
    },
    teams: {
      teamA: {
        type: teamSchema,
        required: [true, "teamA is required"],
      },
      teamB: {
        type: teamSchema,
        required: [true, "teamB is required"],
      },
    },
    status: {
      type: String,
      enum: ["upcoming", "live", "paused", "completed"],
      default: "upcoming",
    },
    currentInnings: {
      type: Number,
      enum: [1, 2],
      default: 1,
    },
    battingTeam: {
      type: String,
      required: [true, "Batting team is required"],
      trim: true,
    },
    bowlingTeam: {
      type: String,
      required: [true, "Bowling team is required"],
      trim: true,
    },
    score: {
      type: scoreSchema,
      default: () => ({}),
    },
    target: {
      type: Number,
      default: null,
      min: [1, "Target must be at least 1"],
    },
    result: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

matchSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

const Match = mongoose.model("Match", matchSchema);

module.exports = Match;
