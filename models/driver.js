const mongoose = require("mongoose");

const driverSchema = new mongoose.Schema(
  {
    fullName: { type:String, required: true },  
    email: { type: String, required: true, unique: true },
    phoneNumber: { type: String, required: true },
    password: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    otp: { type: String },
    otpExpiresAt: { type: Date },
    role: { type: String, enum: ["driver", "admin"], default: "driver" },
    availability: [
      {
        day: {
          type: String,
          enum: [
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
          ],
        },
        timeSlots: [
          {
            id: { type: String },
            label: { type: String },
            shift: { type: String },
            startTime: { type: String },
            endTime: { type: String },
            time: { type: String },
            isSelected: { type: Boolean, default: false },
          },
        ],
        isAvailable: { type: Boolean, default: true },
      },
    ],
  },
  {
    timestamps: true,
    collection: "drivers",
  }
);

module.exports = mongoose.model("Driver", driverSchema);