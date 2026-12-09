  const mongoose = require("mongoose");

  const orderSchema = new mongoose.Schema(
    {
      orderId: {
        type: String,
        unique: true,
      },
      orderStatus: {
        sale: {
          type: String,
          enum: ["new", "planned", "out-for-delivery", "delivered", "closed"],
        },
        rental: {     
          type: String,
          enum: ["planned", "active", "completed", "closed"],
        },
      },
      transportType: {
        type: String,
        enum: ["PostNL", "OnDelivery", "Self"],
        default: null,
      },
      paymentStatus: {
        type: String,
        enum: ["unpaid", "paid", "to_be_paid"],
        default: "unpaid",  
      },
      customOrderStatus: {
        type: String,
        enum: ["pending_admin_quote", "quote_sent", null],
        default: null,
      },
      deliveryStatus: {
        type: String,
        enum: ["not-applicable", "picked-up", "delivered", "overdue"],
        default: "not-applicable",
      },
      deliveryMethod: {
        type: String,
        enum: ["PostNL", "OnDelivery", "Self"],
        default: null,
      },
      totalAmount: {
        type: Number,
      },
      transportDetails: {
        deliveryCompany: {
          type: String,
          enum: ["PostNL", "OnDelivery", "Self"],
          default: null,
        },
        transportType: {
          type: String,
          enum: ["PostNL", "OnDelivery", "Self"],
          default: null,
        },
      },
      priceBreakdown: {
        basePrice: {
          type: Number,
          default: 0,
        },
        rentalSurcharge: {
          type: Number,
          default: 0,
        },
        rentalTotal: {
          type: Number,
          default: null,
        },
        deliveryFee: {
          type: Number,
          default: 0,
        },
        deliveryVat: {
          type: Number,
          default: 0,
        },
        deliveryTotal: {
          type: Number,
          default: 0,
        },
        transportCost: {
          type: Number,
          default: 0,
        },
        transportBreakdown: {
          numberOfBoxes: {
            type: Number,
            default: null,
          },
          costPerBox: {
            type: Number,
            default: null,
          },
          distance: {
            type: Number,
            default: null,
          },
          costPerKm: {
            type: Number,
            default: null,
          },
          durationMinutes: {
            type: Number,
            default: null,
          },
          baseCost: {
            type: Number,
            default: null,
          },
          vatOnTransport: {
            type: Number,
            default: null,
          },
          totalCost: {
            type: Number,
            default: null,
          },
        },
        subtotalBeforeVat: {
          type: Number,
          default: 0,
        },
        vat: {
          type: Number,
          default: 0,
        },
        grandTotal: {
          type: Number,
          default: 0,
        },
        basePriceBreakdown: [
          {
            character: { type: String },
            countPerSet: { type: Number },
            quantity: { type: Number },
            totalQuantity: { type: Number },
            pricePerItem: { type: Number },
            originalPrice: { type: Number },
            discount: { type: Number },
            totalPrice: { type: Number },
          },
        ],
      },
      stripeClientSecret: {
        type: String,
        default: null,
      },
      stripePaymentIntentId: {
        type: String,
        default: null,
      },
      stripeCheckoutSessionId: {
        type: String,
        default: null,
      },
      inventoryWarnings: [
        {
          char: String,
          requested: Number,
          available: Number,
          reason: String,
        },
      ],
      assignedDriver: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Driver",
        default: null,
      },
      isAssginedToDriver: {
        type: Boolean,
        default: false,
      },
      driverStatus: { 
        type: String,
        enum: ["assigned", "accepted", "picked-up", "delivered"],
        default: null,
      },
      rejectedByDrivers: [
        {
          driverId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Driver",
          },
          rejectedAt: {
            type: Date,
            default: Date.now,
          },
          reason: {
            type: String,
            default: null,
          },
        },
      ],
      assignedAt: { type: Date },
      acceptedAt: { type: Date },
      pickedUpAt: { type: Date },
      deliveredAt: { type: Date },
      statusHistory: [
        {
          status: {
            type: String,
            enum: ["assigned", "accepted", "picked-up", "delivered"],
          },
          driverId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Driver",
          },
          driverName: { type: String },
          driverEmail: { type: String },
          timestamp: { type: Date, default: Date.now },
          note: { type: String },
        },
      ],
      customerDetails: {
        fullName: { type: String, required: true },
        email: { type: String, required: true },  
        phoneNumber: { type: String, required: true },
        city: { type: String, required: true },
        deliveryAddress: { type: String },
        lat: { type: Number, default: null },
        long: { type: Number, default: null },
        language: { type: String, enum: ["en", "nl"], default: "en" },
      },
      orderType: {
        type: String,
        enum: ["Rental", "Sale"],
        required: true,
      },
      saleDetails: {
        saleType: {
          type: String,
          enum: [
            "standard",
            "custom",
          ],
        },
        selectedItems: [
          {
            type: String,
            enum: ["Letter (A,B,C)", "Number (1,2,3)", "Symbol (#,%)"],
          },
        ],
        enteredItem: { type: String },
        orderedItems: [
          {
            char: { type: String },
          },
        ],
        quantity: { type: Number, min: 1 },
        designType: {
          type: String,
          enum: ["Logo", "Icon", "Symbol", "Other", "Combinatie"],
        },
        expectedDeliveryDate: { type: Date },
        preferredColorsAndFonts: {
          type: String,
        },
        designDescription: {
          type: String,
        },
        additionalNotes: {
          type: String,
        },
        referenceImage: {
          url: { type: String },
          uploadedAt: { type: Date },
        },
        deliveryAddress: { type: String },
        lat: { type: Number, default: null },
        long: { type: Number, default: null },
      },

      rentalDetails: {
        deliveryAddress: {
          type: String,
          default: "",
        },
        lat: { type: Number, default: null },
        long: { type: Number, default: null },
        pickupAddressSameAsDelivery: { type: Boolean, default: false },
        pickupAddress: {
          type: String,
          default: "",
        },
        pickupLat: { type: Number, default: null },
        pickupLong: { type: Number, default: null },
        eventDate: { type: Date },
        eventTime: { type: String },
        deliveryDate: { type: Date },
        deliveryTime: { type: String },
        pickupDate: { type: Date },
        pickupTime: { type: String },
        quantity: { type: Number, min: 1 },
        selectedItems: [
          {
            type: String,
            enum: ["Letter (A,B,C)", "Number (1,2,3)", "Symbol (#,%)"],
          },
        ],
        enteredItem: { type: String },
        orderedItems: [
          {
            char: { type: String },
          },
        ],
        additionalNotes: {
          type: String,
          default: "",
        },
        referenceImage: {
          url: { type: String },
          uploadedAt: { type: Date },
        },
        rentalDuration: { type: Number },
      },
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
      isIndoor: {
        type: Boolean,
        default: false
      },
      adminNotes: [
        {
          note: {
            type: String,
            required: true,
          },
          createdAt: {
            type: Date,
            default: Date.now,
          },
          updatedAt: {
            type: Date,
            default: Date.now,
          },
        },
      ],
      previousPaymentStatus: {
        type: String,
        default: null,
      },
      isHistoricalRecord: {
        type: Boolean,
        default: false,
      },
      autoPickupEnabled: {
        type: Boolean,
        default: true,
      },
      autoPickupReleaseApplied: {
        type: Boolean,
        default: false,
      },
      autoPickupReleasedAt: {
        type: Date,
        default: null,
      },
      autoPickupReReservedAt: {
        type: Date,
        default: null,
      },
      // Set when ghost inventory (quantityBooked) was released for this unpaid order (one-time correction script)
      unpaidInventoryReleasedAt: { type: Date, default: null },
    },
    {
      timestamps: true,
    }
  );

  orderSchema.pre("save", function (next) {
    if (this.orderType === "Sale") {
      if (
        !this.orderStatus?.sale ||
        !["new", "planned", "out-for-delivery", "delivered", "closed"].includes(
          this.orderStatus.sale
        )
      ) {
        return next(new Error("Valid sale status is required for Sale orders"));
      }
    }

    if (this.orderType === "Rental") {
      if (
        !this.orderStatus?.rental ||
        !["planned", "active", "completed", "closed"].includes(this.orderStatus.rental)
      ) {
        return next(
          new Error("Valid rental status is required for Rental orders")
        );
      }
    }

    next();
  });

  orderSchema.pre("save", function (next) {
    const MONGODB_OBJECTID_REGEX = /^[a-f0-9]{24}$/i;
    
    // Check if orderId is missing, empty, or incorrectly set to MongoDB ObjectId format
    if (!this.orderId || MONGODB_OBJECTID_REGEX.test(this.orderId)) {
      if (this.orderId && MONGODB_OBJECTID_REGEX.test(this.orderId)) {
        console.warn(`⚠️ [ORDER MODEL] orderId was set to MongoDB ObjectId format: "${this.orderId}". Regenerating...`);
      }
      
      // Generate unique orderId with timestamp + 6-char random suffix to prevent duplicates
      const timestamp = Date.now();
      const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      this.orderId = `ORD-${timestamp}-${randomSuffix}`;
      
      console.log(`✅ [ORDER MODEL] Generated new orderId: ${this.orderId}`);
    }
    
    next();
  });

  module.exports = mongoose.model("Order", orderSchema);