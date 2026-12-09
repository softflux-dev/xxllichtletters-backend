/**
 * Cleanup: Find duplicate unassigned_order notifications (same orderId + driverId)
 * and delete the extras, keeping the earliest one per (orderId, driverId).
 *
 * Usage:
 *   node cleanup-duplicate-unassigned-notifications.js          # Dry run: report only, no deletes
 *   node cleanup-duplicate-unassigned-notifications.js --execute   # Actually delete duplicates
 *
 * Uses .env.staging if present, else .env for MONGO_URI.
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

const isExecute = process.argv.includes("--execute");

async function main() {
  console.log("\n========== Cleanup: Duplicate Unassigned Order Notifications ==========\n");
  console.log("Mode:", isExecute ? "EXECUTE (will delete)" : "DRY RUN (no deletes)\n");

  await mongoose.connect(MONGO_URI);
  const dbName = mongoose.connection.db?.databaseName || "unknown";
  console.log("[DB] Connected:", dbName);

  const unassigned = await Notification.find({
    type: "unassigned_order",
    recipientType: "driver",
  })
    .select("_id orderId driverId createdAt title")
    .sort({ createdAt: 1 })
    .lean();

  const key = (orderId, driverId) => `${orderId}-${driverId}`;
  const byOrderDriver = {};
  for (const n of unassigned) {
    const k = key(n.orderId?.toString(), n.driverId?.toString());
    if (!byOrderDriver[k]) byOrderDriver[k] = [];
    byOrderDriver[k].push(n);
  }

  const toDelete = [];
  for (const [k, arr] of Object.entries(byOrderDriver)) {
    if (arr.length > 1) {
      // Keep the first (earliest createdAt; we sorted by createdAt: 1), delete the rest
      const [keep, ...duplicates] = arr;
      toDelete.push(...duplicates.map((d) => ({ key: k, keepId: keep._id, deleteId: d._id, createdAt: d.createdAt, title: d.title })));
    }
  }

  if (toDelete.length === 0) {
    console.log("No duplicate (orderId, driverId) pairs found. Nothing to delete.\n");
    await mongoose.disconnect();
    process.exit(0);
    return;
  }

  console.log(`Found ${toDelete.length} duplicate notification(s) to remove (keeping earliest per order+driver):\n`);
  for (const d of toDelete) {
    console.log(`  [${d.key}] Delete _id: ${d.deleteId}, createdAt: ${d.createdAt}, title: ${d.title}`);
  }
  console.log("");

  if (!isExecute) {
    console.log("Run with --execute to perform the deletions.");
    await mongoose.disconnect();
    process.exit(0);
    return;
  }

  const idsToDelete = toDelete.map((d) => d.deleteId);
  const result = await Notification.deleteMany({ _id: { $in: idsToDelete } });
  console.log(`✅ Deleted ${result.deletedCount} duplicate notification(s).\n`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
