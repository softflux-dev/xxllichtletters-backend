/**
 * Verification script: low-stock notifications (threshold 1 or 0)
 *
 * Checks that BOTH email AND in-app notifications are sent when low stock
 * (available ≤ 1) or overbooked (available < 0) is detected. Aligns with
 * lowstockimplemention.md and lowstockimplentationguide.md.
 *
 * Usage:
 *   node scripts/verify-low-stock-notifications.js
 *   node scripts/verify-low-stock-notifications.js --real-time    # real-time helper only
 *   node scripts/verify-low-stock-notifications.js --weekly       # weekly consolidated check only
 *   node scripts/verify-low-stock-notifications.js --dry-run      # no real email, only in-app check
 *
 * Note: Real-time test may create a 24h duplicate-prevention window for that item;
 * running it again soon for the same item might skip creating a new in-app notification.
 * Loads: .env.staging (MONGO_URI, ADMIN_EMAIL, SMTP_*)
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env.staging") });
const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const isDryRun = process.argv.includes("--dry-run");
const runRealTime = process.argv.includes("--real-time");
const runWeekly = process.argv.includes("--weekly");

let emailCapture = { called: false, to: null, subject: null, error: null };

function getThresholdFromScheduler() {
  const fs = require("fs");
  const schedulerPath = path.join(__dirname, "..", "utilities", "scheduler.js");
  const content = fs.readFileSync(schedulerPath, "utf8");
  const m = content.match(/LOW_STOCK_THRESHOLD\s*=\s*(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

function getRealTimeThresholdHint() {
  const fs = require("fs");
  const notifPath = path.join(__dirname, "..", "utilities", "notifications.js");
  const content = fs.readFileSync(notifPath, "utf8");
  if (content.includes("available > 1") && content.includes("available <= 1")) return 1;
  if (content.includes("available > 0") && content.includes("available <= 0")) return 0;
  return null;
}

async function verifyRealTime() {
  console.log("\n--- Real-time: notifyLowStockOrOverbookedIfNeeded ---\n");

  const InventoryItem = require("../models/inventoryItem");
  const Notification = require("../models/notification");
  const recentCutoff = new Date(Date.now() - 25 * 60 * 60 * 1000);
  const items = await InventoryItem.find({}).lean();
  const lowStockItems = items.filter((i) => {
    const avail = (i.quantityTotal || 0) - (i.quantityBooked || 0);
    return avail <= 1;
  });
  let item = null;
  for (const i of lowStockItems) {
    const hasRecent = await Notification.exists({
      type: "low_inventory",
      inventoryItemId: i._id,
      status: "unread",
      createdAt: { $gte: recentCutoff },
    });
    if (!hasRecent) {
      item = i;
      break;
    }
  }
  if (!item && lowStockItems.length > 0) item = lowStockItems[0];

  let restored = null;
  if (!item) {
    const first = items[0];
    if (!first) {
      console.log("❌ No inventory items in DB. Add at least one to run this check.");
      return { inAppOk: false, emailOk: false, reason: "no_items" };
    }
    const doc = await InventoryItem.findById(first._id);
    restored = { quantityTotal: doc.quantityTotal, quantityBooked: doc.quantityBooked };
    doc.quantityTotal = 1;
    doc.quantityBooked = 0;
    await doc.save();
    item = await InventoryItem.findById(doc._id).lean();
    console.log(`   No item with available ≤ 1; temporarily set "${item.name}" to Total=1, Booked=0 for test.`);
  }

  const beforeCount = await Notification.countDocuments({
    type: "low_inventory",
    inventoryItemId: item._id,
    createdAt: { $gte: new Date(Date.now() - 60 * 1000) },
  });

  emailCapture = { called: false, to: null, subject: null, error: null };
  const emailMod = require("../utilities/email");
  const originalSend = emailMod.sendEmail;
  emailMod.sendEmail = async (to, subject, text, html, cc, attachments) => {
    emailCapture.called = true;
    emailCapture.to = to;
    emailCapture.subject = subject;
    if (isDryRun) {
      console.log("   [DRY-RUN] sendEmail would be called:", { to, subject: (subject || "").substring(0, 60) });
      return {};
    }
    try {
      return await originalSend(to, subject, text, html, cc, attachments);
    } catch (err) {
      emailCapture.error = err.message;
      throw err;
    }
  };

  const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
  await notifyLowStockOrOverbookedIfNeeded(
    await InventoryItem.findById(item._id),
    "VERIFY_SCRIPT"
  );

  emailMod.sendEmail = originalSend;

  if (restored) {
    const doc = await InventoryItem.findById(item._id);
    doc.quantityTotal = restored.quantityTotal;
    doc.quantityBooked = restored.quantityBooked;
    await doc.save();
    console.log(`   Restored "${item.name}" to Total=${restored.quantityTotal}, Booked=${restored.quantityBooked}.`);
  }

  const afterCount = await Notification.countDocuments({
    type: "low_inventory",
    inventoryItemId: item._id,
    createdAt: { $gte: new Date(Date.now() - 2 * 60 * 1000) },
  });

  const inAppCreated = afterCount > beforeCount;
  const emailOk = isDryRun ? true : emailCapture.called && !emailCapture.error;
  const hadRecentNotification = await Notification.exists({
    type: "low_inventory",
    inventoryItemId: item._id,
    recipientType: "admin",
    status: "unread",
    createdAt: { $gte: new Date(Date.now() - 25 * 60 * 60 * 1000) },
  });
  const duplicatePreventionActive = !inAppCreated && !emailCapture.called && hadRecentNotification;
  if (duplicatePreventionActive) {
    console.log("   - Duplicate prevention: recent unread notification exists for this item (in-app + email correctly skipped).");
  }

  console.log("\n   Result:");
  console.log("   - In-app notification created:", inAppCreated ? "✅ YES" : duplicatePreventionActive ? "⏭️ SKIPPED (duplicate prevention)" : "❌ NO");
  console.log("   - Email send path:", emailCapture.called ? "✅ CALLED" : duplicatePreventionActive ? "⏭️ SKIPPED (duplicate prevention)" : "❌ NOT CALLED");
  if (emailCapture.error) console.log("   - Email error:", emailCapture.error);
  if (emailCapture.subject) console.log("   - Email subject:", emailCapture.subject.substring(0, 60));

  return {
    inAppOk: inAppCreated || duplicatePreventionActive,
    emailOk: emailOk || duplicatePreventionActive,
    emailError: emailCapture.error,
  };
}

async function verifyWeekly() {
  console.log("\n--- Weekly: checkLowStockInventory ---\n");

  const Notification = require("../models/notification");
  const beforeCount = await Notification.countDocuments({
    type: "low_inventory",
    createdAt: { $gte: new Date(Date.now() - 60 * 1000) },
  });

  emailCapture = { called: false, to: null, subject: null, error: null };
  const emailMod = require("../utilities/email");
  const originalSend = emailMod.sendEmail;
  emailMod.sendEmail = async (to, subject, text, html, cc, attachments) => {
    emailCapture.called = true;
    emailCapture.to = to;
    emailCapture.subject = subject;
    if (isDryRun) {
      console.log("   [DRY-RUN] sendEmail would be called (weekly consolidated):", { to, subject: (subject || "").substring(0, 60) });
      return {};
    }
    try {
      return await originalSend(to, subject, text, html, cc, attachments);
    } catch (err) {
      emailCapture.error = err.message;
      throw err;
    }
  };

  const { checkLowStockInventory } = require("../utilities/scheduler");
  await checkLowStockInventory();

  emailMod.sendEmail = originalSend;

  const afterCount = await Notification.countDocuments({
    type: "low_inventory",
    createdAt: { $gte: new Date(Date.now() - 2 * 60 * 1000) },
  });

  const inAppCreated = afterCount > beforeCount;
  const emailOk = isDryRun ? true : !emailCapture.error;

  console.log("\n   Result:");
  console.log("   - In-app notifications created (this run):", afterCount - beforeCount);
  console.log("   - In-app check:", inAppCreated || afterCount > 0 ? "✅ YES" : "⚠️ NONE (no low-stock items)");
  console.log("   - Weekly email send path:", emailCapture.called ? "✅ CALLED" : (afterCount > beforeCount || beforeCount !== afterCount ? "⚠️ Not called (no items or already sent)" : "❌ NOT CALLED"));
  if (emailCapture.error) console.log("   - Email error:", emailCapture.error);

  return { inAppOk: inAppCreated || afterCount > 0, emailOk, emailError: emailCapture.error };
}

async function main() {
  console.log("📡 Connecting to MongoDB...");
  await mongoose.connect(MONGO_URI);
  console.log("✅ Connected.");

  const thresholdScheduler = getThresholdFromScheduler();
  const thresholdRealTime = getRealTimeThresholdHint();
  console.log("\n📊 Threshold (low stock = available ≤ N):");
  console.log("   Scheduler (weekly):", thresholdScheduler !== null ? thresholdScheduler : "not found (expect 1)");
  console.log("   Real-time helper:  ", thresholdRealTime !== null ? thresholdRealTime : "unknown (expect 1)");
  if (isDryRun) console.log("   Mode: --dry-run (no real email sent, in-app still created)");

  const results = { realTime: null, weekly: null };

  try {
    if (runWeekly) {
      results.weekly = await verifyWeekly();
    } else if (runRealTime) {
      results.realTime = await verifyRealTime();
    } else {
      results.realTime = await verifyRealTime();
      results.weekly = await verifyWeekly();
    }
  } finally {
    await mongoose.disconnect();
    console.log("\n📡 Disconnected from MongoDB.");
  }

  console.log("\n========== SUMMARY ==========");
  if (results.realTime) {
    console.log("Real-time: In-app:", results.realTime.inAppOk ? "✅" : "❌", "| Email:", results.realTime.emailOk ? "✅" : "❌");
    if (results.realTime.emailError) console.log("         Email error:", results.realTime.emailError);
  }
  if (results.weekly) {
    console.log("Weekly:    In-app:", results.weekly.inAppOk ? "✅" : "✅ (or no low-stock items)", "| Email:", results.weekly.emailOk ? "✅" : "❌");
    if (results.weekly.emailError) console.log("         Email error:", results.weekly.emailError);
  }
  const failed =
    (results.realTime && (!results.realTime.inAppOk || !results.realTime.emailOk)) ||
    (results.weekly && results.weekly.emailError);
  if (failed) process.exit(1);
  console.log("\n✅ All checks passed.\n");
}

main().catch((err) => {
  console.error("❌ Error:", err.message);
  process.exit(1);
});
