/**
 * Check low-stock notifications by inventory type: Letter, Number, Symbol.
 *
 * Uses Mongoose to connect to the DB, lists items with available ≤ 1 (low stock)
 * or available < 0 (overbooked), grouped by type, and shows whether each has
 * a recent in-app low_inventory notification.
 *
 * Usage (from project root):
 *   node scripts/check-low-stock-by-type.js
 *
 * Loads: .env.staging (MONGO_URI). Optional: .env
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env.staging") });
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const mongoose = require("mongoose");
const InventoryItem = require("../models/inventoryItem");
const Notification = require("../models/notification");

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const THRESHOLD = 1; // low stock when available ≤ 1
const RECENT_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for "recent" notification

async function getLowStockByType() {
  const items = await InventoryItem.find({}).lean();
  const withAvailable = items.map((item) => {
    const total = item.quantityTotal || 0;
    const booked = item.quantityBooked || 0;
    const available = total - booked;
    return { ...item, available };
  });

  const lowOrOverbooked = withAvailable.filter((i) => i.available <= THRESHOLD);
  const byType = {};

  for (const item of lowOrOverbooked) {
    const t = item.type || "Other";
    if (!byType[t]) byType[t] = [];
    byType[t].push(item);
  }

  return { byType, all: lowOrOverbooked };
}

async function getRecentNotificationsByItem() {
  const recent = new Date(Date.now() - RECENT_MS);
  const list = await Notification.find({
    type: "low_inventory",
    recipientType: "admin",
    createdAt: { $gte: recent },
  })
    .select("inventoryItemId createdAt title")
    .lean();

  const byItemId = {};
  for (const n of list) {
    const id = n.inventoryItemId && n.inventoryItemId.toString();
    if (!id) continue;
    if (!byItemId[id]) byItemId[id] = [];
    byItemId[id].push(n);
  }
  return byItemId;
}

async function run() {
  console.log("\n========== LOW STOCK BY TYPE (Letters, Numbers, Symbols) ==========\n");
  console.log(`Threshold: available ≤ ${THRESHOLD} (low stock), available < 0 (overbooked)`);
  console.log(`Recent notification window: ${RECENT_MS / (24 * 60 * 60 * 1000)} days\n`);

  await mongoose.connect(MONGO_URI);
  console.log("Connected to MongoDB\n");

  const { byType, all } = await getLowStockByType();
  const notificationsByItem = await getRecentNotificationsByItem();

  if (all.length === 0) {
    console.log("No items currently at low stock (available ≤ 1) or overbooked.");
    console.log("Low-stock notifications are sent when items hit this threshold (e.g. after payment/reserve).\n");
    await mongoose.disconnect();
    return;
  }

  const typeOrder = ["Letter", "Number", "Symbol", "Accessory"];
  const remaining = Object.keys(byType).filter((t) => !typeOrder.includes(t));
  const typesToReport = [...typeOrder.filter((t) => byType[t]?.length), ...remaining];

  for (const type of typesToReport) {
    const items = byType[type] || [];
    const suffix = type === "Letter" ? "s" : type === "Accessory" ? "" : "s";
    console.log(`--- ${type}${suffix} (${items.length} at low stock or overbooked) ---`);
    for (const item of items) {
      const label = item.available < 0 ? "OVERBOOKED" : "LOW STOCK";
      const notifs = notificationsByItem[item._id.toString()] || [];
      const hasNotification = notifs.length > 0;
      const lastNotif = hasNotification
        ? new Date(notifs[0].createdAt).toISOString().replace("T", " ").slice(0, 19)
        : "—";
      console.log(`   ${item.name.padEnd(12)} | ${String(item.quantityTotal).padStart(3)} total, ${String(item.quantityBooked).padStart(3)} booked → ${String(item.available).padStart(3)} available [${label}]`);
      console.log(`   Notification received: ${hasNotification ? "YES (last: " + lastNotif + ")" : "NO"}`);
    }
    console.log("");
  }

  console.log("Summary:");
  console.log(`   Total items at low stock or overbooked: ${all.length}`);
  const withNotif = all.filter((i) => (notificationsByItem[i._id.toString()] || []).length > 0);
  console.log(`   With recent in-app low_inventory notification: ${withNotif.length}`);
  console.log("");
  await mongoose.disconnect();
  console.log("Done.\n");
}

run().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
