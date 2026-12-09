/**
 * Test script for low stock / overbooked implementation
 *
 * Usage:
 *   node scripts/test-low-stock.js              # Run weekly check (consolidated email)
 *   node scripts/test-low-stock.js --real-time  # Test real-time helper with first inventory item
 *
 * Loads: .env.staging (MONGO_URI, ADMIN_EMAIL, SMTP_* for emails)
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env.staging") });
const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

async function runWeeklyCheck() {
  console.log("\n📦 Running WEEKLY low stock check (checkLowStockInventory)...\n");
  const { checkLowStockInventory } = require("../utilities/scheduler");
  await checkLowStockInventory();
  console.log("\n✅ Weekly check finished. Check console for summary and email log.\n");
}

async function runRealTimeTest() {
  console.log("\n🔍 Testing REAL-TIME helper (notifyLowStockOrOverbookedIfNeeded)...\n");
  const InventoryItem = require("../models/inventoryItem");
  const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");

  const item = await InventoryItem.findOne({});
  if (!item) {
    console.log("❌ No inventory items found. Add at least one item to test.\n");
    return;
  }

  const available = (item.quantityTotal || 0) - (item.quantityBooked || 0);
  console.log(`   Item: ${item.type} "${item.name}"`);
  console.log(`   Total: ${item.quantityTotal} | Booked: ${item.quantityBooked} | Available: ${available}\n`);

  await notifyLowStockOrOverbookedIfNeeded(item, "TEST SCRIPT");
  console.log("\n✅ Real-time test finished. Check console for notification/email logs.\n");
}

async function main() {
  const runRealTime = process.argv.includes("--real-time");

  console.log("📡 Connecting to MongoDB...");
  await mongoose.connect(MONGO_URI);
  console.log("✅ Connected.\n");

  try {
    if (runRealTime) {
      await runRealTimeTest();
    } else {
      await runWeeklyCheck();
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
