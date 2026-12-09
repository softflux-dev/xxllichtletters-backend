  const mongoose = require("mongoose");

const inventorySchema = new mongoose.Schema(
  {
    itemId: {
      type: String,
      unique: true,
    },
    type: {
      type: String,
      enum: ["Letter", "Number", "Symbol", "Accessory"],
      required: true,
    },
    name: {
      type: String,
      required: true,
      unique: true,
    },
    quantityTotal: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    quantityBooked: {
      type: Number,
      default: 0,
      min: 0,
    },
    rentalPrice: {
      type: Number,
      required: true,
    },
    salePrice: {
      type: Number,
      required: true,
    },
    discount: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    status: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },
    warehouseLocation: {
      type: String,
      required: true,
    },
    images: {
      type: [String],
      default: [],
    },
    lat: {
      type: Number,
      required: true,
    },
    long: {
      type: Number,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: "inventoryItems",
  }
);

  inventorySchema.virtual("quantityAvailable").get(function () {
    return this.quantityTotal - this.quantityBooked;
  });

  inventorySchema.set("toJSON", { virtuals: true });
  inventorySchema.set("toObject", { virtuals: true });

  inventorySchema.pre("save", async function (next) {
    if (!this.itemId || this.isNew) {
      const prefix =
        this.type === "Letter"
          ? "LTR"
          : this.type === "Number"
          ? "NUM"
          : this.type === "Symbol"
          ? "SYM"
          : "ACC";

      try {
        const InventoryItem = mongoose.model("InventoryItem");

        const existingItems = await InventoryItem.find({
          type: this.type,
          itemId: { $regex: `^${prefix}-\\d+$` },
        })
          .sort({ itemId: -1 })
          .limit(1);

        let nextNumber = 1;

        if (existingItems.length > 0) {
          const lastItemId = existingItems[0].itemId;
          const match = lastItemId.match(/-(\d+)$/);
          if (match) {
            const lastNumber = parseInt(match[1], 10);
            nextNumber = lastNumber + 1;
          }
        }

        this.itemId = `${prefix}-${String(nextNumber).padStart(3, "0")}`;
      } catch (error) {
        return next(error);
      }
    }
    next();
  });

  module.exports = mongoose.model("InventoryItem", inventorySchema);
