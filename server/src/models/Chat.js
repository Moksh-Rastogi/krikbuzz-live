const mongoose = require("mongoose");

const MAX_CHAT_LENGTH = 300;

const chatSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      ref: "Match",
      required: [true, "matchId is required"],
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "userId is required"],
    },
    username: {
      type: String,
      required: [true, "username is required"],
      trim: true,
    },
    role: {
      type: String,
      enum: ["fan", "admin"],
      default: "fan",
    },
    message: {
      type: String,
      required: [true, "message is required"],
      trim: true,
      maxlength: [MAX_CHAT_LENGTH, `Message cannot exceed ${MAX_CHAT_LENGTH} characters`],
    },
  },
  {
    timestamps: true,
  }
);

chatSchema.index({ matchId: 1, createdAt: -1 }, { name: "idx_chat_match_created" });
chatSchema.index(
  { matchId: 1, userId: 1, createdAt: -1 },
  { name: "idx_chat_match_user_created" }
);

chatSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

const Chat = mongoose.model("Chat", chatSchema);

module.exports = Chat;
module.exports.MAX_CHAT_LENGTH = MAX_CHAT_LENGTH;
