const mongoose = require("mongoose");

const chatbotQASchema = new mongoose.Schema(
  {
    question: {
      type: String,
      required: true,
    },
    answer: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      required: true,
      enum: [
        "Pricing",
        "Availability",
        "Delivery",
        "Rental Order",
        "Sale Order",
        "Custom Sale order",
        "General",
      ],
    },
    keywords: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },
    language: {
      type: String,
      enum: ["NL", "EN"],
      default: "NL",
    },
  },
  {
    timestamps: true,
  }
);

chatbotQASchema.index({ question: "text", answer: "text" });
chatbotQASchema.index({ category: 1, status: 1 });

module.exports = mongoose.model("ChatbotQA", chatbotQASchema);
