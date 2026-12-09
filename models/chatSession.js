const mongoose = require("mongoose");
const crypto = require("crypto");

const chatMessageSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ["user", "assistant"],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const chatSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      unique: true,
      default: () => crypto.randomUUID(),
    },
    messages: {
      type: [chatMessageSchema],
      default: [],
    },
    userMessageCount: {
      type: Number,
      default: 0,
    },
    preferredLanguage: {
      type: String,
      enum: ["nl", "en", null],
      default: null,
    },
    ticketFlowState: {
      type: String,
      enum: ["chatting", "offered", "collecting", "confirming", "created", "redirected"],
      default: "chatting",
    },
    collectedTicketInfo: {
      name: {
        type: String,
        default: "",
      },
      email: {
        type: String,
        default: "",
      },
      subject: {
        type: String,
        default: "",
      },
      description: {
        type: String,
        default: "",
      },
    },
    confirmationAttempts: {
      type: Number,
      default: 0,
    },
    lastOfferMessageCount: {
      type: Number,
      default: 0,
    },
    createdTicketId: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

chatSessionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 });

module.exports = mongoose.model("ChatSession", chatSessionSchema);
