/**
 * Test script for closeOrder validation and behavior.
 *
 * - Fetches rental orders with status "completed" and sale orders with status "delivered"
 *   and reports that they would be BLOCKED (new validation).
 * - Fetches orders that are allowed to be closed and reports them; with --execute
 *   actually runs the close flow (status → closed, release inventory) and reports results.
 *
 * Usage:
 *   node scripts/close-orders-test.js              # Dry run: only report, no DB writes for closeable orders
 *   node scripts/close-orders-test.js --execute     # Actually close orders that are allowed to be closed
 *
 * Loads: .env.staging (MONGO_URI)
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env.staging") });
const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const Order = require("../models/orders");
const InventoryItem = require("../models/inventoryItem");
const { releaseInventoryItems } = require("../utilities/orderPricing");
const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");

// Same validation as closeOrder in ordersController
function wouldCloseBeBlocked(order) {
  const currentStatus =
    order.orderType === "Sale"
      ? order.orderStatus?.sale
      : order.orderStatus?.rental;

  if (currentStatus === "closed") {
    return { blocked: true, reason: "Bestelling is al gesloten" };
  }
  if (order.orderType === "Rental" && currentStatus === "completed") {
    return { blocked: true, reason: "Voltooide verhuurorders kunnen niet worden gesloten." };
  }
  if (order.orderType === "Sale" && currentStatus === "delivered") {
    return { blocked: true, reason: "Geleverde verkooporders kunnen niet worden gesloten." };
  }
  return { blocked: false };
}

async function performClose(order) {
  const orderedItems =
    order.orderType === "Sale"
      ? order.saleDetails?.orderedItems || []
      : order.rentalDetails?.orderedItems || [];
  const quantity =
    order.orderType === "Sale"
      ? order.saleDetails?.quantity || 1
      : order.rentalDetails?.quantity || 1;

  if (order.orderType === "Sale") {
    order.orderStatus.sale = "closed";
  } else {
    order.orderStatus.rental = "closed";
  }
  order.paymentStatus = "unpaid";
  await order.save();

  if (orderedItems.length > 0) {
    await releaseInventoryItems(orderedItems, quantity);
    for (const item of orderedItems) {
      try {
        const inventoryItem = await InventoryItem.findOne({ name: item.char });
        if (inventoryItem) {
          await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "script close-orders-test");
        }
      } catch (err) {
        console.error(`  ⚠️ Low stock check for ${item.char}:`, err.message);
      }
    }
  }
}

async function main() {
  const execute = process.argv.includes("--execute");

  console.log("\n========== CLOSE ORDER TEST SCRIPT ==========\n");
  console.log("Mode:", execute ? "EXECUTE (will close allowed orders)" : "DRY RUN (report only)\n");

  await mongoose.connect(MONGO_URI);
  console.log("✅ Connected to MongoDB\n");

  const results = {
    blockedCompletedRentals: [],
    blockedDeliveredSales: [],
    closeable: [],
    closed: [],
    errors: [],
  };

  try {
    // 1) Rental orders with status "completed" – should be BLOCKED
    const completedRentals = await Order.find({
      orderType: "Rental",
      "orderStatus.rental": "completed",
    })
      .select("orderId orderStatus orderType")
      .lean();

    console.log("--- Orders that MUST be blocked from close ---\n");
    console.log(`Rental (completed): ${completedRentals.length} order(s)`);
    for (const o of completedRentals) {
      const { blocked, reason } = wouldCloseBeBlocked(o);
      results.blockedCompletedRentals.push({ orderId: o.orderId, reason });
      console.log(`  - ${o.orderId} → BLOCKED: ${reason}`);
    }

    const deliveredSales = await Order.find({
      orderType: "Sale",
      "orderStatus.sale": "delivered",
    })
      .select("orderId orderStatus orderType")
      .lean();

    console.log(`\nSale (delivered): ${deliveredSales.length} order(s)`);
    for (const o of deliveredSales) {
      const { blocked, reason } = wouldCloseBeBlocked(o);
      results.blockedDeliveredSales.push({ orderId: o.orderId, reason });
      console.log(`  - ${o.orderId} → BLOCKED: ${reason}`);
    }

    // 2) Orders that ARE allowed to be closed (not closed, not completed rental, not delivered sale)
    const closeableOrders = await Order.find({
      $or: [
        { orderType: "Rental", "orderStatus.rental": { $nin: ["completed", "closed"] } },
        { orderType: "Sale", "orderStatus.sale": { $nin: ["delivered", "closed"] } },
      ],
    })
      .select("orderId orderStatus orderType")
      .lean();

    const closeable = closeableOrders.filter((o) => {
      const check = wouldCloseBeBlocked(o);
      return !check.blocked;
    });

    console.log("\n--- Orders that CAN be closed ---\n");
    console.log(`Found ${closeable.length} order(s) that are allowed to be closed.`);

    for (const o of closeable) {
      const status = o.orderType === "Rental" ? o.orderStatus?.rental : o.orderStatus?.sale;
      results.closeable.push({ orderId: o.orderId, orderType: o.orderType, status });
      console.log(`  - ${o.orderId} (${o.orderType}, status: ${status})`);
    }

    if (execute && closeable.length > 0) {
      console.log("\n--- Executing close for allowed orders ---\n");
      for (const o of closeable) {
        try {
          const orderDoc = await Order.findById(o._id);
          if (!orderDoc) {
            results.errors.push({ orderId: o.orderId, error: "Order not found" });
            console.log(`  ❌ ${o.orderId}: Order not found`);
            continue;
          }
          const check = wouldCloseBeBlocked(orderDoc);
          if (check.blocked) {
            results.errors.push({ orderId: o.orderId, error: check.reason });
            console.log(`  ❌ ${o.orderId}: ${check.reason}`);
            continue;
          }
          await performClose(orderDoc);
          results.closed.push(o.orderId);
          console.log(`  ✅ ${o.orderId}: closed and inventory released`);
        } catch (err) {
          results.errors.push({ orderId: o.orderId, error: err.message });
          console.log(`  ❌ ${o.orderId}: ${err.message}`);
        }
      }
    } else if (closeable.length > 0 && !execute) {
      console.log("\n(Use --execute to actually close these orders.)");
    }
  } catch (err) {
    console.error("❌ Script error:", err.message);
    results.errors.push({ orderId: null, error: err.message });
  } finally {
    await mongoose.disconnect();
    console.log("\n✅ Disconnected from MongoDB");
  }

  // Summary
  console.log("\n========== SUMMARY ==========");
  console.log(`Blocked (completed rental): ${results.blockedCompletedRentals.length}`);
  console.log(`Blocked (delivered sale):  ${results.blockedDeliveredSales.length}`);
  console.log(`Closeable (allowed):       ${results.closeable.length}`);
  if (execute) {
    console.log(`Closed (executed):         ${results.closed.length}`);
    console.log(`Errors:                    ${results.errors.length}`);
  }
  if (results.errors.length > 0) {
    console.log("\nErrors:");
    results.errors.forEach((e) => console.log(`  - ${e.orderId || "global"}: ${e.error}`));
  }
  console.log("\n========== END ==========\n");
}

main().catch((err) => {
  console.error("❌ Fatal:", err);
  process.exit(1);
});
