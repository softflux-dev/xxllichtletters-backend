const mongoose = require("mongoose");

const websiteContentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    sourceUrl: {
      type: String,
      default: "",
    },
    category: {
      type: String,
      default: "General",
      enum: [
        "Products",
        "FAQ",
        "Pricing",
        "Delivery",
        "Events",
        "Custom Orders",
        "About",
        "General",
      ],
    },
    status: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },
  },
  {
    timestamps: true,
  }
);

websiteContentSchema.index({ title: "text", content: "text" });
websiteContentSchema.index({ category: 1, status: 1 });

module.exports = mongoose.model("WebsiteContent", websiteContentSchema);
