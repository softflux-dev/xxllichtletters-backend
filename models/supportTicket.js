const mongoose = require("mongoose");
const { SUBJECT_ENGLISH_VALUES } = require("../utilities/subjectMapping");

const supportTicketSchema = new mongoose.Schema(
  {
    ticketId: {
      type: String,
      unique: true,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: true,
    },
    subject: {
      type: String,
      required: true,
      enum: SUBJECT_ENGLISH_VALUES,
    },
    description: {
      type: String,
      default: "",
    },
    status: {
      type: String,
      enum: ["New", "Open", "Closed"],
      default: "New",
    },
    conversationContext: [
      {
        role: {
          type: String,
          enum: ["user", "assistant"],
        },
        content: String,
        timestamp: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    responses: [
      {
        message: String,
        sentBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Admin",
        },
        sentAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  {
    timestamps: true,
  }
);

supportTicketSchema.index({ status: 1, createdAt: -1 });
supportTicketSchema.index({ email: 1 });

module.exports = mongoose.model("SupportTicket", supportTicketSchema);
