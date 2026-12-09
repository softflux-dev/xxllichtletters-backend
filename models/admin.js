const mongoose = require("mongoose");

const adminSchema = new mongoose.Schema(
  {
    fullName: { type: String },
    profilePicture: { type: String },
    email: { type: String, required: true },
    phoneNumber: { type: String, default: "" },
    password: { type: String, required: true },
    otp: { type: String },
    otpExpiresAt: { type: Date },
    role: { type: String, enum: ["driver", "admin", "seo"], default: "admin" },
  },
  {
    timestamps: true,
    collection: "admins",
  }
);

module.exports = mongoose.model("Admin", adminSchema);
