const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    fullName: {
      en: { type: String, required: true },
      nl: { type: String, required: true }
    },
    email: { type: String, required: true },
    phoneNumber: { type: String, required: true },
    city: {
      en: { type: String, required: true },
      nl: { type: String, required: true }
    },
    lat: { type: Number, required: true },
    long: { type: Number, required: true },
    deliveryAddress: {
      en: { type: String, required: true },
      nl: { type: String, required: true }
    },
  },
  { timestamps: true, collection: "customers" }
);

module.exports = mongoose.model("Customer", customerSchema);
