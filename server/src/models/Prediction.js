const mongoose = require("mongoose");

const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"];
const PREDICTION_STATUSES = ["pending", "scored"];

const predictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "userId is required"],
    },
    matchId: {
      type: String,
      ref: "Match",
      required: [true, "matchId is required"],
      trim: true,
    },
    innings: {
      type: Number,
      required: [true, "innings is required"],
      enum: [1, 2],
    },
    over: {
      type: Number,
      required: [true, "over is required"],
      min: [0, "over cannot be negative"],
      validate: {
        validator: Number.isInteger,
        message: "over must be an integer",
      },
    },
    bucket: {
      type: String,
      required: [true, "bucket is required"],
      enum: {
        values: PREDICTION_BUCKETS,
        message: "bucket must be one of: 0-5, 6-10, 11+",
      },
    },
    points: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "points cannot be negative"],
    },
    status: {
      type: String,
      required: true,
      enum: PREDICTION_STATUSES,
      default: "pending",
    },
    actualRuns: {
      type: Number,
      default: null,
      min: [0, "actualRuns cannot be negative"],
    },
    actualBucket: {
      type: String,
      enum: [...PREDICTION_BUCKETS, null],
      default: null,
    },
    scoredAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

predictionSchema.index(
  { userId: 1, matchId: 1, innings: 1, over: 1 },
  { unique: true, name: "uniq_user_match_innings_over" }
);

predictionSchema.index(
  { matchId: 1, innings: 1, over: 1, status: 1 },
  { name: "idx_match_innings_over_status" }
);

predictionSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

const Prediction = mongoose.model("Prediction", predictionSchema);

module.exports = Prediction;
module.exports.PREDICTION_BUCKETS = PREDICTION_BUCKETS;
module.exports.PREDICTION_STATUSES = PREDICTION_STATUSES;
