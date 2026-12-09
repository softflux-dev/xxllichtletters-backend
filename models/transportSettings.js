const mongoose = require("mongoose");

const transportSettingsSchema = new mongoose.Schema(
  {    
    postNL: {
      costPerBox: {
        type: Number,
        default: 30, 
        required: function() { return this.deliveryType === "PostNL"; },
      },
      itemsPerBox: {
        type: Number,
        default: 3,
        required: function() { return this.deliveryType === "PostNL"; },
      },
      vat: {
        type: Number,
        default: 21,
        required: function() { return this.deliveryType === "PostNL"; },
      },
      enabled: {
        type: Boolean,
        default: true,
      },
    },

    onDelivery: {
      costPerKilometer: {
        type: Number,
        default: 1.5, 
        required: function() { return this.deliveryType === "OnDelivery"; },
      },
      staticCost: {
        type: Number,
        default: 20,
        description: "Static delivery cost when Google Maps API is not available",
      },
      vat: {
        type: Number,
        default: 21, 
        required: function() { return this.deliveryType === "OnDelivery"; },
      },
      googleMapsApiKey: {
        type: String,
        default: process.env.GOOGLE_MAPS_API_KEY,
      },
      enabled: {
        type: Boolean,
        default: true,
      },
    },

    rentalSurcharge: {
      applySurchargeAfterDays: {
        type: Number,
        default: 3,
        description: "Apply surcharge after this many days",
      },
      surchargePercentage: {
        type: Number,
        default: 50,
        description: "Surcharge percentage to apply after threshold days",
      },
    },

    warehouseLocation: {
      lat: {
        type: Number,
        required: true,
      },
      long: {
        type: Number,
        required: true,
      },
      address: {
        type: String,
        default: "Netherlands Warehouse",
      },
    },

    estimatedDeliveryDays: {
      minDays: {
        type: Number,
        default: 2,
      },
      maxDays: {
        type: Number,
        default: 5,
      },
    },
   deliveryCharges:{
    type: Number,
    default: 0
   },
    isActive: {
      type: Boolean,
      default: true,
    },

    notes: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
    collection: "transportSettings",
  }
);

module.exports = mongoose.model("TransportSettings", transportSettingsSchema);