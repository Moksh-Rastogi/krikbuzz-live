const mongoose = require("mongoose");

const EXTRA_TYPES = ["none", "wide", "no_ball", "bye", "leg_bye", "penalty"];
const WICKET_KINDS = [
  "none",
  "bowled",
  "caught",
  "lbw",
  "run_out",
  "stumped",
  "hit_wicket",
  "other",
];

const wicketSchema = new mongoose.Schema(
  {
    isWicket: {
      type: Boolean,
      required: true,
      default: false,
    },
    kind: {
      type: String,
      enum: WICKET_KINDS,
      default: "none",
    },
    playerOut: {
      type: String,
      default: null,
      trim: true,
    },
    fielder: {
      type: String,
      default: null,
      trim: true,
    },
  },
  { _id: false }
);

const ballSchema = new mongoose.Schema(
  {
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
      min: [1, "seq must be a positive integer"],
      validate: {
        validator: Number.isInteger,
        message: "seq must be an integer",
      },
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
    ball: {
      type: Number,
      required: [true, "ball is required"],
      min: [0, "ball cannot be negative"],
      max: [6, "ball cannot exceed 6"],
      validate: {
        validator: Number.isInteger,
        message: "ball must be an integer",
      },
    },
    runs: {
      type: Number,
      required: [true, "runs is required"],
      default: 0,
      min: [0, "runs cannot be negative"],
      validate: {
        validator: Number.isInteger,
        message: "runs must be an integer",
      },
    },
    extras: {
      type: Number,
      required: [true, "extras is required"],
      default: 0,
      min: [0, "extras cannot be negative"],
      validate: {
        validator: Number.isInteger,
        message: "extras must be an integer",
      },
    },
    extraType: {
      type: String,
      enum: EXTRA_TYPES,
      required: true,
      default: "none",
    },
    isLegal: {
      type: Boolean,
      required: true,
      default: true,
    },
    wicket: {
      type: wicketSchema,
      required: true,
      default: () => ({}),
    },
    commentary: {
      type: String,
      default: "",
      trim: true,
    },
    commentarySource: {
      type: String,
      enum: ["fallback", "pending", "ai"],
      default: "fallback",
    },
  },
  {
    timestamps: true,
  }
);

ballSchema.pre("validate", function () {
  const isIllegalExtra = this.extraType === "wide" || this.extraType === "no_ball";

  if (isIllegalExtra && !this.isModified("isLegal")) {
    this.isLegal = false;
  }

  if (isIllegalExtra && this.isLegal) {
    this.invalidate("isLegal", `isLegal must be false for extraType "${this.extraType}"`);
  }

  if (this.extraType === "none" && this.extras > 0) {
    this.invalidate("extras", 'extras must be 0 when extraType is "none"');
  }

  if (this.wicket && !this.wicket.isWicket && this.wicket.kind && this.wicket.kind !== "none") {
    this.invalidate("wicket.kind", 'wicket.kind must be "none" when wicket.isWicket is false');
  }
});

ballSchema.index(
  { matchId: 1, innings: 1, seq: 1 },
  { unique: true, name: "uniq_match_innings_seq" }
);

ballSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

const Ball = mongoose.model("Ball", ballSchema);

module.exports = Ball;
