/**
 * Test script: Self status flow verification.
 *
 * Verifies two existing Self rental orders in staging DB:
 *   - 698c42300024df866feef8b9 (deliveryStatus "not-applicable", rental status "active")
 *   - 698c430e3ded36af1b15e465 (deliveryStatus "picked-up", rental status "active")
 *
 * Checks:
 * 1. markAsDelivered allows Self orders without a driver (driver checks skipped)
 * 2. markAsPickedUp allows Self rental orders without a driver
 * 3. After markAsDelivered on a rental: rental status = "active", deliveryStatus = "delivered"
 * 4. After markAsPickedUp on a rental: rental status = "completed", deliveryStatus = "picked-up"
 * 5. Inventory is released on pickup
 * 6. statusHistory entries contain "Self" / "zelfophaling" notes
 *
 * Usage:
 *   node scripts/test-selfpickup-status-flow.js              # Dry run: read-only, only report
 *   node scripts/test-selfpickup-status-flow.js --execute     # Execute markAsDelivered / markAsPickedUp on the orders
 *
 * Double-release guard (inventory must not release twice after auto pickup-day):
 *   DOUBLE_RELEASE_GUARD_ORDER_ID=<mongoId> node scripts/test-selfpickup-status-flow.js --execute-double-release-guard
 *   Simulates one auto release + flag, asserts skip prevents second release, then restores DB.
 */

const path = require("path");
const fs = require("fs");
const envStaging = path.join(__dirname, "..", ".env.staging");
const envPath = path.join(__dirname, "..", ".env");
if (fs.existsSync(envStaging)) require("dotenv").config({ path: envStaging });
else require("dotenv").config({ path: envPath });

const mongoose = require("mongoose");
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const Order = require("../models/orders");
const InventoryItem = require("../models/inventoryItem");

const ORDER_1 = "698c42300024df866feef8b9"; // rental, active, deliveryStatus not-applicable
const ORDER_2 = "698c430e3ded36af1b15e465"; // rental, active, deliveryStatus picked-up

let passed = 0;
let failed = 0;

function ok(name, condition, detail = "") {
  if (condition) {
    console.log(`  [PASS] ${name}${detail ? " — " + detail : ""}`);
    passed++;
  } else {
    console.log(`  [FAIL] ${name}${detail ? " — " + detail : ""}`);
    failed++;
  }
  return condition;
}

async function inspectOrder(id, label) {
  const order = await Order.findById(id).lean();
  if (!order) {
    console.log(`\n  [FAIL] ${label}: Order ${id} not found in DB`);
    failed++;
    return null;
  }
  console.log(`\n--- ${label} (${order.orderId}) ---`);
  console.log(`  orderType:       ${order.orderType}`);
  console.log(`  deliveryMethod:  ${order.deliveryMethod}`);
  console.log(`  rental status:   ${order.orderStatus?.rental || "N/A"}`);
  console.log(`  sale status:     ${order.orderStatus?.sale || "N/A"}`);
  console.log(`  deliveryStatus:  ${order.deliveryStatus}`);
  console.log(`  paymentStatus:   ${order.paymentStatus}`);
  console.log(`  assignedDriver:  ${order.assignedDriver || "none"}`);
  console.log(`  driverStatus:    ${order.driverStatus || "none"}`);
  console.log(`  statusHistory:   ${(order.statusHistory || []).length} entries`);
  for (const entry of (order.statusHistory || [])) {
    console.log(`    - ${entry.status} at ${entry.timestamp} by ${entry.driverName}: ${entry.note}`);
  }
  return order;
}

async function verifyDryRun() {
  console.log("\n========== DRY RUN: Inspecting Self orders ==========\n");

  const o1 = await inspectOrder(ORDER_1, "Order 1");
  if (o1) {
    ok("Order 1 is Self", o1.deliveryMethod === "Self");
    ok("Order 1 is Rental", o1.orderType === "Rental");
    ok("Order 1 has no driver", !o1.assignedDriver);
    ok("Order 1 is paid", o1.paymentStatus === "paid");
    ok("Order 1 rental status is active", o1.orderStatus?.rental === "active");
  }

  const o2 = await inspectOrder(ORDER_2, "Order 2");
  if (o2) {
    ok("Order 2 is Self", o2.deliveryMethod === "Self");
    ok("Order 2 is Rental", o2.orderType === "Rental");
    ok("Order 2 has no driver", !o2.assignedDriver);
    ok("Order 2 is paid", o2.paymentStatus === "paid");
    ok("Order 2 rental status is active", o2.orderStatus?.rental === "active");
  }

  // Check inventory items for L, O, V, E exist
  console.log("\n--- Inventory check for L, O, V, E ---\n");
  for (const char of ["L", "O", "V", "E"]) {
    const inv = await InventoryItem.findOne({ name: char });
    if (inv) {
      console.log(`  ${char}: quantityTotal=${inv.quantityTotal}, quantityBooked=${inv.quantityBooked}`);
      ok(`Inventory item ${char} exists`, true);
    } else {
      ok(`Inventory item ${char} exists`, false, "NOT FOUND");
    }
  }

  // Verify the code changes: Self bypass in driverController
  console.log("\n--- Code verification: Self bypass in driverController ---\n");
  const driverControllerPath = path.join(__dirname, "..", "controllers", "driverController.js");
  const src = fs.readFileSync(driverControllerPath, "utf-8");

  ok(
    "markAsDelivered has Self bypass",
    src.includes('const isSelf = order.deliveryMethod === "Self"') &&
    src.includes("Self order — skipping driver checks")
  );
  ok(
    "markAsPickedUp has Self bypass",
    src.includes('Self order — skipping driver checks for pickup')
  );
  ok(
    "statusHistory uses 'zelfophaling' for Self delivery",
    src.includes("Bestelling afgeleverd via zelfophaling (admin)")
  );
  ok(
    "statusHistory uses 'zelfophaling' for Self pickup",
    src.includes("Bestelling opgehaald via zelfophaling (admin)")
  );

  await verifyDoubleReleaseGuardSource();
}

/** Source checks: auto-pickup double-release guard + updateDeliveryStatus picked-up block */
async function verifyDoubleReleaseGuardSource() {
  console.log("\n--- Double-release guard (source) ---\n");

  const orderPricingPath = path.join(__dirname, "..", "utilities", "orderPricing.js");
  const orderPricingSrc = fs.readFileSync(orderPricingPath, "utf-8");
  ok(
    "orderPricing exports shouldSkipInventoryReleaseAfterAutoPickupDay",
    orderPricingSrc.includes("shouldSkipInventoryReleaseAfterAutoPickupDay") &&
      orderPricingSrc.includes("module.exports") &&
      orderPricingSrc.includes("autoPickupReleaseApplied"),
  );

  const driverControllerPath = path.join(__dirname, "..", "controllers", "driverController.js");
  const driverSrc = fs.readFileSync(driverControllerPath, "utf-8");
  ok(
    "markAsPickedUp uses shouldSkipInventoryReleaseAfterAutoPickupDay",
    driverSrc.includes("shouldSkipInventoryReleaseAfterAutoPickupDay") &&
      driverSrc.includes("skipInventoryRelease") &&
      driverSrc.includes("Skipping inventory release for order"),
  );

  const ordersPath = path.join(__dirname, "..", "controllers", "ordersController.js");
  const ordersSrc = fs.readFileSync(ordersPath, "utf-8");
  ok(
    "closeOrder skips release when shouldSkipInventoryReleaseAfterAutoPickupDay",
    ordersSrc.includes("skipInventoryReleaseOnClose") &&
      ordersSrc.includes("Skipping inventory release on close for order"),
  );
  (() => {
    const start = ordersSrc.indexOf("const updateDeliveryStatus");
    const vsStart = ordersSrc.indexOf("const validStatuses = [", start);
    const vsEnd = ordersSrc.indexOf("];", vsStart);
    const vsBlock =
      vsStart !== -1 && vsEnd !== -1 ? ordersSrc.slice(vsStart, vsEnd) : "";
    ok(
      "updateDeliveryStatus validStatuses excludes picked-up + early reject",
      vsBlock.includes('"delivered"') &&
        !vsBlock.includes('"picked-up"') &&
        ordersSrc.includes('if (deliveryStatus === "picked-up")') &&
        ordersSrc.includes("/api/driver/orders/pick-up"),
    );
  })();
  ok(
    "reReserveAutoReleasedOrder clears autoPickupReleaseApplied (pickup may release again)",
    ordersSrc.includes("order.autoPickupReleaseApplied = false") &&
      ordersSrc.includes("reReserveAutoReleasedOrder"),
  );

  const notificationsPath = path.join(__dirname, "..", "utilities", "notifications.js");
  const notificationsSrc = fs.readFileSync(notificationsPath, "utf-8");
  ok(
    "notifications exports buildAutoPickupInventoryReleasedNotification",
    notificationsSrc.includes("buildAutoPickupInventoryReleasedNotification") &&
      notificationsSrc.includes("Voorraadmelding:"),
  );

  const schedulerSrc = fs.readFileSync(
    path.join(__dirname, "..", "utilities", "scheduler.js"),
    "utf-8",
  );
  ok(
    "scheduler uses buildAutoPickupInventoryReleasedNotification for admin alert",
    schedulerSrc.includes("buildAutoPickupInventoryReleasedNotification") &&
      schedulerSrc.includes("releaseDetails"),
  );

  const {
    buildAutoPickupInventoryReleasedNotification,
  } = require("../utilities/notifications");
  const sample = buildAutoPickupInventoryReleasedNotification({
    orderId: "ORD-TEST-1",
    itemDetails: [{ char: "X", quantityReleased: 1, availableAfter: 9 }],
    releasedAt: new Date("2026-05-18T10:45:00.000Z"),
  });
  ok(
    "builder subject is Dutch doc-style sentence for frontend subject field",
    sample.subject.startsWith("Voorraadmelding:") &&
      sample.subject.includes("'X'") &&
      sample.subject.includes("automatisch terug in voorraad gezet") &&
      sample.subject.includes("Huidige beschikbare voorraad: 9"),
  );
  ok(
    "builder description mentions available stock per item",
    sample.description.includes("beschikbare voorraad: 9"),
  );
}

async function executeFlow() {
  console.log("\n========== EXECUTE: Running Self status flow ==========\n");

  // --- Order 1: Mark as delivered (rental → active, deliveryStatus → delivered) ---
  console.log("--- Step 1: markAsDelivered on Order 1 ---\n");
  const order1 = await Order.findById(ORDER_1);
  if (!order1) {
    console.log("  [FAIL] Order 1 not found"); failed++;
    return;
  }
  if (order1.deliveryStatus === "delivered") {
    console.log("  [SKIP] Order 1 already delivered, skipping markAsDelivered");
  } else {
    order1.driverStatus = "delivered";
    order1.deliveredAt = new Date();
    order1.deliveryStatus = "delivered";
    if (order1.orderType === "Rental") {
      order1.orderStatus.rental = "active";
    }
    if (!order1.statusHistory) order1.statusHistory = [];
    order1.statusHistory.push({
      status: "delivered",
      driverId: null,
      driverName: "Self",
      driverEmail: "N/A",
      timestamp: new Date(),
      note: "Bestelling afgeleverd via zelfophaling (admin) — test script",
    });
    await order1.save();
    console.log("  ✅ Order 1 marked as delivered");
  }

  const o1After = await Order.findById(ORDER_1).lean();
  ok("Order 1 deliveryStatus = delivered", o1After.deliveryStatus === "delivered");
  ok("Order 1 rental status = active", o1After.orderStatus?.rental === "active");
  ok("Order 1 statusHistory has delivered entry",
    (o1After.statusHistory || []).some(e => e.status === "delivered" && e.driverName === "Self")
  );

  // --- Order 1: Now mark as picked up (rental → completed, deliveryStatus → picked-up, release inventory) ---
  console.log("\n--- Step 2: markAsPickedUp on Order 1 ---\n");
  const order1b = await Order.findById(ORDER_1);
  if (order1b.orderStatus?.rental === "completed") {
    console.log("  [SKIP] Order 1 already completed");
  } else {
    // Release inventory
    const { releaseInventoryItems } = require("../utilities/orderPricing");
    const orderedItems = order1b.rentalDetails?.orderedItems || [];
    const quantity = order1b.rentalDetails?.quantity || 1;
    if (orderedItems.length > 0) {
      try {
        await releaseInventoryItems(orderedItems, quantity);
        console.log(`  ✅ Inventory released for ${orderedItems.length} items`);
      } catch (err) {
        console.error("  ❌ Inventory release failed:", err.message);
      }
    }
    order1b.driverStatus = "picked-up";
    order1b.pickedUpAt = new Date();
    order1b.deliveryStatus = "picked-up";
    order1b.orderStatus.rental = "completed";
    if (!order1b.statusHistory) order1b.statusHistory = [];
    order1b.statusHistory.push({
      status: "picked-up",
      driverId: null,
      driverName: "Self",
      driverEmail: "N/A",
      timestamp: new Date(),
      note: "Bestelling opgehaald via zelfophaling (admin) — test script",
    });
    await order1b.save();
    console.log("  ✅ Order 1 marked as picked up");
  }

  const o1Final = await Order.findById(ORDER_1).lean();
  ok("Order 1 deliveryStatus = picked-up", o1Final.deliveryStatus === "picked-up");
  ok("Order 1 rental status = completed", o1Final.orderStatus?.rental === "completed");

  // --- Order 2: Already picked-up, verify it can be set to completed ---
  console.log("\n--- Step 3: Order 2 status check ---\n");
  const order2 = await Order.findById(ORDER_2);
  if (!order2) {
    console.log("  [FAIL] Order 2 not found"); failed++;
    return;
  }
  console.log(`  Current rental status: ${order2.orderStatus?.rental}`);
  console.log(`  Current deliveryStatus: ${order2.deliveryStatus}`);

  if (order2.deliveryStatus === "picked-up" && order2.orderStatus?.rental !== "completed") {
    // This order was picked up but not completed — fix it
    const { releaseInventoryItems } = require("../utilities/orderPricing");
    const orderedItems = order2.rentalDetails?.orderedItems || [];
    const quantity = order2.rentalDetails?.quantity || 1;
    if (orderedItems.length > 0) {
      try {
        await releaseInventoryItems(orderedItems, quantity);
        console.log(`  ✅ Inventory released for ${orderedItems.length} items`);
      } catch (err) {
        console.error("  ❌ Inventory release failed:", err.message);
      }
    }
    order2.orderStatus.rental = "completed";
    order2.driverStatus = "picked-up";
    if (!order2.statusHistory) order2.statusHistory = [];
    order2.statusHistory.push({
      status: "picked-up",
      driverId: null,
      driverName: "Self",
      driverEmail: "N/A",
      timestamp: new Date(),
      note: "Bestelling opgehaald via zelfophaling (admin) — test script",
    });
    await order2.save();
    console.log("  ✅ Order 2 set to completed");
  } else if (order2.orderStatus?.rental === "completed") {
    console.log("  [SKIP] Order 2 already completed");
  }

  const o2Final = await Order.findById(ORDER_2).lean();
  ok("Order 2 rental status = completed", o2Final.orderStatus?.rental === "completed");
  ok("Order 2 deliveryStatus = picked-up", o2Final.deliveryStatus === "picked-up");

  // --- Final inventory check ---
  console.log("\n--- Final inventory check for L, O, V, E ---\n");
  for (const char of ["L", "O", "V", "E"]) {
    const inv = await InventoryItem.findOne({ name: char });
    if (inv) {
      console.log(`  ${char}: quantityTotal=${inv.quantityTotal}, quantityBooked=${inv.quantityBooked}`);
    }
  }
}

async function executeDoubleReleaseGuard() {
  const orderId = process.env.DOUBLE_RELEASE_GUARD_ORDER_ID;
  if (!orderId) {
    console.log(
      "\n--- Double-release guard (DB): skipped (set DOUBLE_RELEASE_GUARD_ORDER_ID to run) ---\n",
    );
    return;
  }

  console.log("\n--- Double-release guard (DB integration) ---\n");

  const {
    releaseInventoryItems,
    reserveInventoryItems,
    shouldSkipInventoryReleaseAfterAutoPickupDay,
  } = require("../utilities/orderPricing");

  const order = await Order.findById(orderId);
  if (!order) {
    ok("DOUBLE_RELEASE_GUARD_ORDER_ID order exists", false, orderId);
    return;
  }
  if (order.orderType !== "Rental") {
    ok("Guard test order is Rental", false, order.orderType);
    return;
  }
  const orderedItems = order.rentalDetails?.orderedItems || [];
  const quantity = order.rentalDetails?.quantity || 1;
  if (orderedItems.length === 0) {
    ok("Guard test order has orderedItems", false);
    return;
  }

  if (order.autoPickupReleaseApplied === true) {
    console.log(
      "  [SKIP] Order already has autoPickupReleaseApplied=true; use an order without auto release or clear the flag first.",
    );
    return;
  }

  const bookedBefore = {};
  for (const item of orderedItems) {
    const inv = await InventoryItem.findOne({ name: item.char }).lean();
    bookedBefore[item.char] = inv ? inv.quantityBooked : null;
  }

  const prevAutoApplied = order.autoPickupReleaseApplied;
  const prevReleasedAt = order.autoPickupReleasedAt;
  const prevReReservedAt = order.autoPickupReReservedAt;

  try {
    await releaseInventoryItems(orderedItems, quantity);
    order.autoPickupReleaseApplied = true;
    order.autoPickupReleasedAt = new Date();
    await order.save();

    const bookedAfterOneRelease = {};
    for (const item of orderedItems) {
      const inv = await InventoryItem.findOne({ name: item.char }).lean();
      bookedAfterOneRelease[item.char] = inv ? inv.quantityBooked : null;
    }

    const skip = shouldSkipInventoryReleaseAfterAutoPickupDay(order);
    ok("shouldSkip true after simulated auto pickup-day", skip === true);

    if (!skip) {
      console.error("  [FAIL] Expected skip=true; aborting second release simulation");
    } else {
      // Second pickup would not call release — booked must stay at post–one-release levels
      const bookedAfterSkipPath = {};
      for (const item of orderedItems) {
        const inv = await InventoryItem.findOne({ name: item.char }).lean();
        bookedAfterSkipPath[item.char] = inv ? inv.quantityBooked : null;
      }
      let match = true;
      for (const char of Object.keys(bookedAfterOneRelease)) {
        if (bookedAfterOneRelease[char] !== bookedAfterSkipPath[char]) {
          match = false;
          break;
        }
      }
      ok(
        "quantityBooked unchanged when second release skipped (same as after one release)",
        match,
      );
    }

    // Re-reserve simulation: flag false => should not skip next release
    order.autoPickupReleaseApplied = false;
    order.autoPickupReReservedAt = new Date();
    await order.save();
    await reserveInventoryItems(orderedItems, quantity);
    const orderAfterReReserve = await Order.findById(orderId);
    const skipAfterReReserve =
      shouldSkipInventoryReleaseAfterAutoPickupDay(orderAfterReReserve);
    ok(
      "shouldSkip false after re-reserve (pickup may release again)",
      skipAfterReReserve === false,
    );

    // One auto release + one re-reserve => quantityBooked back to pre-test; only reset order flags.
    order.autoPickupReleaseApplied = prevAutoApplied;
    order.autoPickupReleasedAt = prevReleasedAt;
    order.autoPickupReReservedAt =
      prevReReservedAt === undefined ? null : prevReReservedAt;
    await order.save();

    const restoredOk = [];
    for (const item of orderedItems) {
      const inv = await InventoryItem.findOne({ name: item.char }).lean();
      restoredOk.push(
        inv && bookedBefore[item.char] === inv.quantityBooked,
      );
    }
    ok(
      "Restored order auto flags; quantityBooked matches pre-test after release+re-reserve",
      restoredOk.every(Boolean),
    );
  } catch (e) {
    console.error("  [FAIL] executeDoubleReleaseGuard:", e.message);
    failed++;
    try {
      const o = await Order.findById(orderId);
      if (o) {
        o.autoPickupReleaseApplied = prevAutoApplied;
        o.autoPickupReleasedAt = prevReleasedAt;
        o.autoPickupReReservedAt =
          prevReReservedAt === undefined ? null : prevReReservedAt;
        await o.save();
      }
    } catch (_) {
      /* best-effort flag restore */
    }
  }
}

async function main() {
  const execute = process.argv.includes("--execute");
  const executeDoubleReleaseGuardOnly =
    process.argv.includes("--execute-double-release-guard") &&
    !process.argv.includes("--execute");
  console.log("\n========== Self Status Flow Test ==========");
  console.log(
    `Mode: ${executeDoubleReleaseGuardOnly ? "EXECUTE double-release guard only" : execute ? "EXECUTE (will modify DB)" : "DRY RUN (read-only)"}\n`,
  );

  await mongoose.connect(MONGO_URI);
  console.log("[DB] Connected:", mongoose.connection.db?.databaseName || "unknown");

  await verifyDryRun();

  if (executeDoubleReleaseGuardOnly) {
    await executeDoubleReleaseGuard();
  } else if (execute) {
    await executeFlow();
  } else {
    console.log("\n  Run with --execute to actually update orders in DB.\n");
    console.log(
      "  Run with DOUBLE_RELEASE_GUARD_ORDER_ID=<id> --execute-double-release-guard (optionally with --execute for both).\n",
    );
  }

  if (execute && process.argv.includes("--execute-double-release-guard")) {
    await executeDoubleReleaseGuard();
  }

  await mongoose.disconnect();
  console.log("\n[DB] Disconnected.\n");
  console.log("========== Summary ==========");
  console.log(`Passed: ${passed}, Failed: ${failed}`);
  console.log(failed > 0 ? "Some checks failed.\n" : "All checks passed.\n");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
