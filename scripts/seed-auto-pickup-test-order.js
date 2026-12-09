/**
 * Seeds a Rental order in the same shape as requestQuote → Order.create (ordersController),
 * but skips all HTTP validations. Sets Amsterdam *today* for delivery / event / pickup,
 * paymentStatus paid, deliveryStatus delivered — so the auto-pickup-day cron can pick it up.
 *
 * Also calls reserveInventoryItems (like to_be_paid creation) so releaseInventoryItems
 * in the cron has visible effect on quantityBooked.
 *
 * Usage (staging DB, same env file as server):
 *   npm run seed:auto-pickup-test
 *
 * Or:
 *   cross-env NODE_ENV=staging node scripts/seed-auto-pickup-test-order.js
 *
 * Env:
 *   SEED_AUTO_PICKUP_CHAR=A   — single active inventory character (default: first Active Letter)
 *   SEED_AUTO_PICKUP_QUANTITY=1
 *
 * Blocked on NODE_ENV=production unless ALLOW_SEED_AUTO_PICKUP_ON_PROD=1.
 */

const path = require("path");
const mongoose = require("mongoose");

const envFile =
  process.env.NODE_ENV === "staging"
    ? path.join(__dirname, "..", ".env.staging")
    : path.join(__dirname, "..", ".env");
require("dotenv").config({ path: envFile });

const Order = require("../models/orders");
const InventoryItem = require("../models/inventoryItem");
const {
  getAmsterdamStartOfDay,
  getAmsterdamEndOfDay,
} = require("../utilities/dateTimeHelpers");
const { reserveInventoryItems } = require("../utilities/orderPricing");

const LOG = "[seed-auto-pickup-test]";

async function pickInventoryCharacter() {
  const explicit = (process.env.SEED_AUTO_PICKUP_CHAR || "").trim().toUpperCase();
  if (explicit) {
    const item = await InventoryItem.findOne({
      name: explicit,
      status: "Active",
    }).lean();
    if (!item) {
      throw new Error(
        `No Active inventory item with name "${explicit}". Try another SEED_AUTO_PICKUP_CHAR.`,
      );
    }
    return item;
  }
  const item = await InventoryItem.findOne({
    type: "Letter",
    status: "Active",
  }).lean();
  if (!item) {
    throw new Error(
      "No Active Letter in inventory. Create one or set SEED_AUTO_PICKUP_CHAR to an existing Active item name.",
    );
  }
  return item;
}

async function main() {
  const nodeEnv = process.env.NODE_ENV || "development";
  if (nodeEnv === "production" && process.env.ALLOW_SEED_AUTO_PICKUP_ON_PROD !== "1") {
    console.error(
      `${LOG} Refusing: NODE_ENV=production. Set ALLOW_SEED_AUTO_PICKUP_ON_PROD=1 to override.`,
    );
    process.exit(1);
  }

  const MONGO_URI =
    process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

  console.log(`${LOG} NODE_ENV=${nodeEnv}`);
  await mongoose.connect(MONGO_URI);
  console.log(`${LOG} Connected db=${mongoose.connection.name}`);

  const inventoryItem = await pickInventoryCharacter();
  const char = inventoryItem.name;
  const orderedItemsWithIds = [
    {
      char,
      _id: inventoryItem._id,
      itemId: inventoryItem.itemId,
    },
  ];

  const quantity = Math.max(
    1,
    parseInt(process.env.SEED_AUTO_PICKUP_QUANTITY || "1", 10) || 1,
  );

  const todayStart = getAmsterdamStartOfDay().toJSDate();
  const todayEnd = getAmsterdamEndOfDay().toJSDate();

  console.log(`${LOG} Amsterdam today window (cron uses same start/end for pickupDate):`);
  console.log(`${LOG}   start ${todayStart.toISOString()}`);
  console.log(`${LOG}   end   ${todayEnd.toISOString()}`);
  console.log(`${LOG} Character=${char} quantity=${quantity}`);

  const deliveryAddress = "Seed (requestQuote-style) — Amsterdam, Netherlands";
  const lat = 52.3675734;
  const long = 4.9041389;

  const rentalDetails = {
    deliveryAddress,
    lat,
    long,
    pickupAddressSameAsDelivery: true,
    pickupAddress: deliveryAddress,
    eventDate: todayStart,
    eventTime: "12:00",
    deliveryDate: todayStart,
    deliveryTime: "08:00",
    pickupDate: todayStart,
    pickupTime: "20:00",
    quantity,
    selectedItems: ["Letter (A,B,C)"],
    enteredItem: char,
    orderedItems: orderedItemsWithIds,
    rentalDuration: 1,
    additionalNotes: "Seeded by scripts/seed-auto-pickup-test-order.js for auto-pickup cron testing",
  };

  const orderData = {
    customerDetails: {
      fullName: `Auto-pickup seed ${Date.now()}`,
      email: "seed-auto-pickup@example.invalid",
      phoneNumber: "0000000000",
      city: "Amsterdam",
      deliveryAddress,
      language: "en",
      lat,
      long,
    },
    orderType: "Rental",
    paymentStatus: "paid",
    deliveryStatus: "delivered",
    deliveryMethod: "PostNL",
    transportType: "PostNL",
    isIndoor: false,
    orderStatus: { rental: "active" },
    transportDetails: {
      deliveryCompany: "PostNL",
      transportType: "PostNL",
    },
    rentalDetails,
    totalAmount: 100,
    priceBreakdown: {
      basePrice: 0,
      rentalSurcharge: 0,
      deliveryFee: 0,
      deliveryVat: 0,
      deliveryTotal: 0,
      transportCost: 0,
      subtotalBeforeVat: 0,
      vat: 0,
      grandTotal: 100,
    },
    autoPickupEnabled: true,
    autoPickupReleaseApplied: false,
    autoPickupReleasedAt: null,
    autoPickupReReservedAt: null,
    isHistoricalRecord: false,
  };

  console.log(`${LOG} Order.create (same entry point as requestQuote after building orderData)…`);
  const order = await Order.create(orderData);
  console.log(`${LOG} Created orderId=${order.orderId} _id=${order._id}`);

  console.log(
    `${LOG} Reserving inventory (paid orders are not reserved at creation in requestQuote; needed so cron release changes quantityBooked)…`,
  );
  await reserveInventoryItems(order.rentalDetails.orderedItems, quantity);
  console.log(`${LOG} Reserve complete.`);

  console.log(`${LOG} Done. Eligible for cron when: Rental, paid, delivered, pickupDate in [today Amsterdam], rental not completed/closed, autoPickupReleaseApplied false.`);
  console.log(`${LOG} Watch logs: "Running scheduled auto-pickup-day inventory release" / Found >= 1`);

  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(`${LOG} Fatal:`, e.message || e);
  process.exit(1);
});
