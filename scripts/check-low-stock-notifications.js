/**
 * Check that low-stock notifications (threshold 1 or 0) send BOTH email AND in-app notifications.
 *
 * Usage:
 *   node scripts/check-low-stock-notifications.js              # Audit: list low-stock items + existing in-app notifications
 *   node scripts/check-low-stock-notifications.js --trigger     # Trigger helper for one item, then verify in-app notification created
 *
 * Loads: .env.staging (MONGO_URI, ADMIN_EMAIL, SMTP_* for emails)
 *
 * See: lowstockimplemention.md, lowstockimplentationguide.md
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env.staging") });
const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const InventoryItem = require("../models/inventoryItem");
const Notification = require("../models/notification");

/** Get items with available ≤ 1 (low stock) or < 0 (overbooked) */
async function getLowStockItems() {
  const items = await InventoryItem.find({}).lean();
  return items
    .map((item) => {
      const total = item.quantityTotal || 0;
      const booked = item.quantityBooked || 0;
      const available = total - booked;
      return { ...item, available };
    })
    .filter((item) => item.available <= 1)
    .sort((a, b) => a.available - b.available);
}

/** Get recent in-app low_inventory notifications (optionally for a specific inventory item) */
async function getLowInventoryNotifications(options = {}) {
  const { inventoryItemId, sinceMs = 24 * 60 * 60 * 1000, limit = 50 } = options;
  const query = { type: "low_inventory", recipientType: "admin" };
  if (inventoryItemId) query.inventoryItemId = inventoryItemId;
  if (sinceMs) query.createdAt = { $gte: new Date(Date.now() - sinceMs) };
  return Notification.find(query).sort({ createdAt: -1 }).limit(limit).lean();
}

/** Audit: print low-stock items and existing in-app notifications */
async function runAudit() {
  console.log("\n========== LOW STOCK NOTIFICATION AUDIT ==========\n");
  console.log("Threshold: available ≤ 1 (low stock), available < 0 (overbooked)\n");

  const lowStockItems = await getLowStockItems();
  console.log(`📦 Items at low stock (available ≤ 1): ${lowStockItems.length}\n`);

  if (lowStockItems.length === 0) {
    console.log("   No items currently at threshold 1 or 0. In-app notifications are created when an item hits low stock (e.g. after reserve/delivery).");
    console.log("   Use --trigger with an item that has available ≤ 1 to test, or reduce stock first.\n");
  } else {
    console.log("   Item (type \"name\")     | Total | Booked | Available");
    console.log("   " + "-".repeat(55));
    for (const item of lowStockItems) {
      const label = item.available < 0 ? "OVERBOOKED" : "LOW STOCK ";
      console.log(`   ${item.type} "${item.name}" (${label.padEnd(10)}) | ${String(item.quantityTotal).padStart(5)} | ${String(item.quantityBooked).padStart(6)} | ${item.available}`);
    }
    console.log("");
  }

  const notifications = await getLowInventoryNotifications({ sinceMs: 7 * 24 * 60 * 60 * 1000 });
  console.log(`🔔 In-app notifications (type: low_inventory) in last 7 days: ${notifications.length}\n`);

  if (notifications.length === 0) {
    console.log("   No recent low_inventory notifications in DB.");
    console.log("   If you expect some (items at threshold 1 or 0), check that notifyLowStockOrOverbookedIfNeeded is called after inventory changes (see lowstockimplemention.md).\n");
  } else {
    console.log("   ID (short)   | Created At           | Title");
    console.log("   " + "-".repeat(75));
    for (const n of notifications.slice(0, 20)) {
      const idShort = n._id.toString().slice(-8);
      const createdAt = n.createdAt ? new Date(n.createdAt).toISOString().replace("T", " ").slice(0, 19) : "?";
      console.log(`   ${idShort} | ${createdAt} | ${(n.title || "").slice(0, 45)}`);
    }
    if (notifications.length > 20) console.log(`   ... and ${notifications.length - 20} more`);
    console.log("");
  }

  console.log("========== END AUDIT ==========\n");
}

/** Trigger real-time helper for one item at threshold 1 or 0, then verify in-app notification was created */
async function runTriggerAndVerify() {
  console.log("\n========== TRIGGER + VERIFY LOW STOCK NOTIFICATIONS ==========\n");

  const lowStockItems = await getLowStockItems();
  if (lowStockItems.length === 0) {
    console.log("❌ No inventory items with available ≤ 1. Create one first (e.g. set quantityTotal low or quantityBooked high), then run again.\n");
    return;
  }

  const item = lowStockItems[0];
  const inventoryItemDoc = await InventoryItem.findById(item._id);
  if (!inventoryItemDoc) {
    console.log("❌ Inventory item not found.\n");
    return;
  }

  console.log(`📦 Triggering real-time check for: ${item.type} "${item.name}" (available = ${item.available})`);
  console.log("   (Email will be sent if no duplicate in last 24h; check console for email log.)\n");

  const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
  const beforeNotifications = await getLowInventoryNotifications({ inventoryItemId: item._id, sinceMs: 2 * 60 * 1000, limit: 10 });
  await notifyLowStockOrOverbookedIfNeeded(inventoryItemDoc, "CHECK SCRIPT - trigger");

  const afterNotifications = await getLowInventoryNotifications({ inventoryItemId: item._id, sinceMs: 2 * 60 * 1000, limit: 10 });

  const newNotifications = afterNotifications.filter(
    (n) => !beforeNotifications.some((b) => b._id.toString() === n._id.toString())
  );

  console.log("\n---------- IN-APP NOTIFICATION VERIFICATION ----------");
  if (newNotifications.length > 0) {
    console.log("✅ In-app notification(s) created: YES");
    newNotifications.forEach((n, i) => {
      console.log(`   ${i + 1}. ID: ${n._id}`);
      console.log(`      Title: ${n.title}`);
      console.log(`      Created: ${n.createdAt}`);
      console.log(`      Status: ${n.status}`);
    });
  } else {
    console.log("⚠️ In-app notification(s) created: NO (or duplicate skipped)");
    console.log("   Possible reasons:");
    console.log("   - Duplicate prevention: unread low_inventory notification for this item in last 24h (see notifications.js)");
    console.log("   - Helper did not run (check console above for errors)");
    console.log("   - available > 1 (threshold not met)");
  }
  console.log("---------- END VERIFICATION ----------\n");

  console.log("Email: check console above for '✅ Immediate email sent to' or '❌ Failed to send email'.\n");
  console.log("========== END TRIGGER + VERIFY ==========\n");
}

async function main() {
  const doTrigger = process.argv.includes("--trigger");

  console.log("📡 Connecting to MongoDB...");
  await mongoose.connect(MONGO_URI);
  console.log("✅ Connected.\n");

  try {
    if (doTrigger) {
      await runTriggerAndVerify();
    } else {
      await runAudit();
    }
  } finally {
    await mongoose.disconnect();
    console.log("📡 Disconnected from MongoDB.\n");
  }
}

main().catch((err) => {
  console.error("❌ Error:", err.message);
  process.exit(1);
});
