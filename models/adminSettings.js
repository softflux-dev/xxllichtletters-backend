const mongoose = require("mongoose");

const adminSettingsSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      required: true,
      unique: true,
    },
    emailPreferences: {
      pickupReminderEmail: {
        type: Boolean,
        default: true,
      },
      overduePickupAlert: {
        type: Boolean,
        default: true,
      },
      newOrderReceived: {
        type: Boolean,
        default: true,
      },
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("AdminSettings", adminSettingsSchema);
