const mongoose = require("mongoose");

const JOB_STATUSES = ["pending", "processing", "completed", "failed"];

const ballSnapshotSchema = new mongoose.Schema(
  {
    battingTeam: { type: String, default: null, trim: true },
    bowlingTeam: { type: String, default: null, trim: true },
    innings: { type: Number, required: true, enum: [1, 2] },
    over: { type: Number, required: true, min: 0 },
    ball: { type: Number, required: true, min: 0, max: 6 },
    runs: { type: Number, required: true, min: 0, default: 0 },
    extras: { type: Number, required: true, min: 0, default: 0 },
    extraType: {
      type: String,
      enum: ["none", "wide", "no_ball", "bye", "leg_bye", "penalty"],
      default: "none",
    },
    isLegal: { type: Boolean, required: true, default: true },
    wicket: {
      isWicket: { type: Boolean, default: false },
      kind: { type: String, default: "none" },
      playerOut: { type: String, default: null },
      fielder: { type: String, default: null },
    },
  },
  { _id: false }
);

const commentaryJobSchema = new mongoose.Schema(
  {
    ballId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ball",
      required: [true, "ballId is required"],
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
    seq: {
      type: Number,
      required: [true, "seq is required"],
      min: 1,
    },
    ballSnapshot: {
      type: ballSnapshotSchema,
      required: [true, "ballSnapshot is required"],
    },
    status: {
      type: String,
      enum: JOB_STATUSES,
      default: "pending",
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 6,
      min: 1,
    },
    nextRetryAt: {
      type: Date,
      default: () => new Date(),
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    provider: {
      type: String,
      default: null,
    },
    model: {
      type: String,
      default: null,
    },
    generatedCommentary: {
      type: String,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Guarantees at most one durable commentary job per persisted Ball document
// (and prevents cross-cycle seq collisions on demo match resets).
commentaryJobSchema.index({ ballId: 1 }, { unique: true, name: "uniq_commentary_ball_id" });
commentaryJobSchema.index(
  { status: 1, nextRetryAt: 1, lockedUntil: 1, createdAt: 1 },
  { name: "idx_commentary_claim" }
);
commentaryJobSchema.index({ matchId: 1 }, { name: "idx_commentary_match" });

commentaryJobSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

const CommentaryJob = mongoose.model("CommentaryJob", commentaryJobSchema);

module.exports = CommentaryJob;
module.exports.JOB_STATUSES = JOB_STATUSES;
