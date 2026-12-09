/**
 * DEBUG: Duplicate unassigned order notifications to drivers
 *
 * Analysis:
 * - notifyAllDriversUnassignedOrder (notifications.js) checks for existing
 *   (orderId, driverId, type: "unassigned_order") before sending. Duplicates
 *   can still occur if two invocations run concurrently (e.g. two markAsPaid
 *   or markAsPaid + API) so both findOne() return null, then both send email
 *   and create notification.
 * - Call sites: markAsPaid (runAfterResponse), confirmPayment (Stripe), and
 *   notifyAllDriversUnassignedOrderAPI. Same order could be marked paid once
 *   but runAfterResponse is async; if confirmPayment also runs (webhook),
 *   both could call notifyAllDriversUnassignedOrder.
 *
 * This script (dry run):
 * - Connects using .env.staging
 * - Finds notifications with type "unassigned_order"
 * - Groups by (orderId, driverId), lists any duplicate (count > 1)
 * - Reports orders that have duplicate notifications for the same driver
 *
 * Usage: node debug-duplicate-unassigned-notifications.js
 */

const path = require("path");
const fs = require("fs");
const envStaging = path.join(__dirname, ".env.staging");
if (fs.existsSync(envStaging)) {
  require("dotenv").config({ path: envStaging });
  console.log("[env] Loaded .env.staging");
} else {
  require("dotenv").config({ path: path.join(__dirname, ".env") });
  console.log("[env] Loaded .env");
}

const mongoose = require("mongoose");
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const Notification = require("./models/notification");

async function main() {
  console.log("\n========== DEBUG: Duplicate Unassigned Order Notifications ==========\n");

  await mongoose.connect(MONGO_URI);
  const dbName = mongoose.connection.db?.databaseName || "unknown";
  console.log("[DB] Connected:", dbName);

  const unassigned = await Notification.find({
    type: "unassigned_order",
    recipientType: "driver",
  })
    .select("orderId driverId createdAt title")
    .sort({ createdAt: -1 })
    .lean();

  console.log(`\n--- Total unassigned_order (driver) notifications: ${unassigned.length} ---\n`);

  const key = (orderId, driverId) => `${orderId}-${driverId}`;
  const byOrderDriver = {};
  for (const n of unassigned) {
    const k = key(n.orderId?.toString(), n.driverId?.toString());
    if (!byOrderDriver[k]) byOrderDriver[k] = [];
    byOrderDriver[k].push(n);
  }

  const duplicates = [];
  for (const [k, arr] of Object.entries(byOrderDriver)) {
    if (arr.length > 1) {
      duplicates.push({ key: k, count: arr.length, notifications: arr });
    }
  }

  if (duplicates.length === 0) {
    console.log("No duplicate (orderId, driverId) pairs found for unassigned_order.");
    console.log("Duplicates can still occur under race: two concurrent calls both pass findOne() before either creates.");
  } else {
    console.log(`Found ${duplicates.length} (orderId, driverId) pair(s) with duplicate notifications:\n`);
    for (const d of duplicates) {
      console.log(`  Order+Driver: ${d.key} → ${d.count} notifications`);
      d.notifications.forEach((n, i) => {
        console.log(`    ${i + 1}. createdAt: ${n.createdAt}, title: ${n.title}`);
      });
      console.log("");
    }
  }

  console.log("--- Call sites that can trigger unassigned notifications ---");
  console.log("1. markAsPaid (runAfterResponse) – when order has no assignedDriver");
  console.log("2. confirmPayment (Stripe webhook / success) – when order has no assignedDriver");
  console.log("3. notifyAllDriversUnassignedOrderAPI – manual admin trigger");
  console.log("");
  console.log("--- Recommended fix ---");
  console.log("1. Add unique compound index: (orderId, driverId, type) on Notification so duplicate insert fails.");
  console.log("2. In notifyAllDriversUnassignedOrder: use findOneAndUpdate with upsert and ordered: true, or catch duplicate key and skip.");
  console.log("3. Or: create notification first (with unique index), then send email only if created (no duplicate email).");
  console.log("");

  await mongoose.disconnect();
  console.log("[DB] Disconnected.\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
