const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    subject: {
      type: String,
      required: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
    },
    type: {
      type: String,
        enum: [
          "low_inventory",
          "payment_pending",
          "order_created",
          "payment_confirmed",
          "order_shipped",
          "driver_assignment",
          "unassigned_order",
          "inactive_item_alert",
          "overdue_order",
          "upcoming_delivery",
          "payment_success",
          "payment_failed",
          "custom_order_created",
          "custom_quote_sent",
          "delivery_reminder",
          "pickup_reminder",
          "auto_pickup_inventory_released",
          "banner",
          "other"
        ],
        default: "other",
      },
    recipientType: {
      type: String,
      enum: ["admin", "driver"],
      default: "admin",
    },
    driverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Driver",
      default: null,
    },
    inventoryItemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "InventoryItem",
      default: null,
    },
    status: {
      type: String,
      enum: ["unread", "read"],
      default: "unread",
    },
    readAt: {
      type: Date,
      default: null,
    },
    actionStatus: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending",
    },
    actionAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

notificationSchema.index({ createdAt: -1 });
// Prevent duplicate unassigned_order notifications per (orderId, driverId) under concurrent calls
notificationSchema.index(
  { orderId: 1, driverId: 1, type: 1 },
  { unique: true, partialFilterExpression: { type: "unassigned_order", recipientType: "driver" } }
);

module.exports = mongoose.model("Notification", notificationSchema);
