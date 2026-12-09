/**
 * One-time correction: release quantityBooked for unpaid orders that incorrectly
 * had inventory reserved (e.g. by old code that reserved on order creation instead of payment).
 *
 * - Finds unpaid orders that still have orderedItems and have NOT been corrected yet
 *   (unpaidInventoryReleasedAt is null).
 * - Dry-run (default): lists orders and shows current vs. after-release quantityBooked per item.
 * - Execute (--execute): calls releaseInventoryItems for each order and sets
 *   unpaidInventoryReleasedAt so the script is safe to run again (idempotent).
 *
 * Usage:
 *   node scripts/release-unpaid-order-inventory.js              # Dry run (default: no changes, report only)
 *   node scripts/release-unpaid-order-inventory.js --dry-run    # Same: dry run, no DB writes
 *   node scripts/release-unpaid-order-inventory.js --execute    # Actually release inventory and mark orders
 *
 * Env: Loads .env.staging by default. For production, run with NODE_ENV=production and
 *      .env pointing to production MONGO_URI, and test on staging first.
 */

const path = require("path");

const envPath = path.join(__dirname, "..", ".env");
console.log("[CONFIG] Script path:", __dirname);
console.log("[CONFIG] Env file loaded from:", envPath);
require("dotenv").config({ path: envPath });

const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

/** Parse MONGO_URI for logging (no passwords). Returns { host, port, database, uriMasked }. */
function parseMongoUri(uri) {
  try {
    const u = new URL(uri.replace(/^mongodb(\+srv)?:\/\//, "https://"));
    const host = u.hostname || "unknown";
    const port = u.port || (uri.includes("mongodb+srv") ? "27017" : "27017");
    const pathname = u.pathname || "";
    const database = pathname.replace(/^\//, "") || "test";
    const uriMasked = uri.replace(/:([^:@]+)@/, ":****@");
    return { host, port, database, uriMasked };
  } catch (e) {
    return { host: "?", port: "?", database: "?", uriMasked: "(invalid URI)" };
  }
}

const Order = require("../models/orders");
const InventoryItem = require("../models/inventoryItem");
const { releaseInventoryItems } = require("../utilities/orderPricing");

function getOrderedItemsAndQuantity(order) {
  const isSale = order.orderType === "Sale";
  const orderedItems = isSale
    ? order.saleDetails?.orderedItems || []
    : order.rentalDetails?.orderedItems || [];
  const quantity = isSale
    ? order.saleDetails?.quantity || 1
    : order.rentalDetails?.quantity || 1;
  return { orderedItems, quantity };
}

async function findUnpaidOrdersWithInventory(log) {
  const query = {
    paymentStatus: "unpaid",
    $or: [
      { unpaidInventoryReleasedAt: null },
      { unpaidInventoryReleasedAt: { $exists: false } },
    ],
    $and: [
      {
        $or: [
          { orderType: "Rental", "orderStatus.rental": { $nin: ["closed"] } },
          { orderType: "Sale", "orderStatus.sale": { $nin: ["closed"] } },
        ],
      },
      {
        $or: [
          { "rentalDetails.orderedItems.0": { $exists: true } },
          { "saleDetails.orderedItems.0": { $exists: true } },
        ],
      },
    ],
  };
  if (log) {
    console.log("[DB] Query filter: paymentStatus=unpaid, unpaidInventoryReleasedAt null/absent, not closed, has orderedItems");
    console.log("[DB] Query filter (raw):", JSON.stringify(query, null, 2));
  }
  const orders = await Order.find(query)
    .select("_id orderId orderType orderStatus paymentStatus rentalDetails.orderedItems rentalDetails.quantity saleDetails.orderedItems saleDetails.quantity unpaidInventoryReleasedAt createdAt")
    .lean();

  const filtered = orders.filter((o) => {
    const { orderedItems } = getOrderedItemsAndQuantity(o);
    return orderedItems && orderedItems.length > 0;
  });
  if (log) {
    console.log("[DB] Orders matching query (before filter):", orders.length);
    console.log("[DB] Orders with non-empty orderedItems:", filtered.length);
  }
  return filtered;
}

async function dryRunReport(orders) {
  console.log("\n[DRY RUN] --- Per-order impact (no changes made) ---\n");
  const itemBefore = {};
  for (const order of orders) {
    const { orderedItems, quantity } = getOrderedItemsAndQuantity(order);
    for (const item of orderedItems) {
      const name = item.char;
      if (!itemBefore[name]) {
        const inv = await InventoryItem.findOne({ name }).select("name type quantityTotal quantityBooked").lean();
        itemBefore[name] = inv ? { total: inv.quantityTotal, booked: inv.quantityBooked ?? 0 } : null;
      }
    }
  }
  for (let i = 0; i < orders.length; i++) {
    const order = orders[i];
    const { orderedItems, quantity } = getOrderedItemsAndQuantity(order);
    const chars = orderedItems.map((o) => o.char).join(", ");
    console.log(`[DRY RUN] Order ${i + 1}/${orders.length}: ${order.orderId}`);
    console.log(`[DRY RUN]   _id: ${order._id}`);
    console.log(`[DRY RUN]   orderType: ${order.orderType}, quantity: ${quantity}, items: [${chars}]`);
    if (order.createdAt) console.log(`[DRY RUN]   createdAt: ${order.createdAt}`);
    for (const item of orderedItems) {
      const name = item.char;
      const before = itemBefore[name];
      if (before) {
        const releaseQty = quantity;
        const afterBooked = Math.max(0, before.booked - releaseQty);
        console.log(`[DRY RUN]   ${name}: quantityTotal=${before.total} quantityBooked=${before.booked} → ${afterBooked} (release ${releaseQty})`);
      } else {
        console.log(`[DRY RUN]   ${name}: (item not in inventory, release would still run)`);
      }
    }
    console.log("");
  }
}

async function main() {
  const execute = process.argv.includes("--execute");
  const dryRun = !execute; // default is dry run; only --execute turns it off
  const parsed = parseMongoUri(MONGO_URI);
  const useStaging = !process.env.MONGO_URI || process.env.MONGO_URI.includes("staging") || process.env.MONGO_URI.includes("localhost");

  console.log("\n========== RELEASE UNPAID ORDER INVENTORY (ghost booking correction) ==========\n");
  console.log("[CONFIG] Node version:", process.version);
  if (dryRun) {
    console.log("[CONFIG] Mode: DRY RUN — no changes will be made. Report only, no DB writes.");
  } else {
    console.log("[CONFIG] Mode: EXECUTE — will release inventory and set unpaidInventoryReleasedAt on orders.");
  }
  console.log("[CONFIG] MONGO_URI source:", process.env.MONGO_URI ? "environment (.env)" : "default (local)");
  console.log("[CONFIG] MongoDB host:", parsed.host);
  console.log("[CONFIG] MongoDB port:", parsed.port);
  console.log("[CONFIG] Database name:", parsed.database);
  console.log("[CONFIG] URI (masked):", parsed.uriMasked);
  console.log("[CONFIG] Environment hint:", useStaging ? "staging/local — safe to test." : "production — ensure you intend to run here.");
  console.log("");

  console.log("[DB] Connecting to MongoDB...");
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const dbName = db ? db.databaseName : "unknown";
  const readyState = mongoose.connection.readyState; // 0=disconnected, 1=connected, 2=connecting, 3=disconnecting
  const stateNames = ["disconnected", "connected", "connecting", "disconnecting"];
  console.log("[DB] Connected.");
  console.log("[DB] Database name:", dbName);
  console.log("[DB] Connection readyState:", readyState, stateNames[readyState] || "?");
  console.log("[DB] Connection host:", mongoose.connection.host || parsed.host);
  console.log("");

  const orders = await findUnpaidOrdersWithInventory(true);
  console.log("[RESULT] Found", orders.length, "unpaid order(s) with ordered items that have not been corrected yet.");
  if (orders.length > 0) {
    console.log("[RESULT] Order IDs:", orders.map((o) => o.orderId).join(", "));
  }
  console.log("");

  if (orders.length === 0) {
    console.log("[RESULT] Nothing to do. (All unpaid orders either have no items or were already corrected.)\n");
    console.log("[DB] Disconnecting from database:", dbName);
    await mongoose.disconnect();
    console.log("[DB] Disconnected.\n");
    return;
  }

  if (dryRun) {
    await dryRunReport(orders);
    console.log("[CONFIG] To apply changes, run with --execute. Always test on staging first.\n");
    console.log("[DB] Disconnecting from database:", dbName);
    await mongoose.disconnect();
    console.log("[DB] Disconnected.\n");
    return;
  }

  const results = { ok: 0, err: 0, errors: [] };
  const timestamp = new Date();
  console.log("[EXECUTE] Starting at", timestamp.toISOString());
  console.log("[EXECUTE] Database:", dbName);
  console.log("");
  for (let i = 0; i < orders.length; i++) {
    const order = orders[i];
    const { orderedItems, quantity } = getOrderedItemsAndQuantity(order);
    const chars = orderedItems.map((o) => o.char).join(", ");
    console.log(`[EXECUTE] ${i + 1}/${orders.length} Order ${order.orderId} (_id: ${order._id})`);
    console.log(`[EXECUTE]   Releasing quantity=${quantity} for items: [${chars}]`);
    try {
      await releaseInventoryItems(orderedItems, quantity);
      console.log(`[EXECUTE]   releaseInventoryItems() completed.`);
      const updateResult = await Order.updateOne(
        { _id: order._id },
        { $set: { unpaidInventoryReleasedAt: new Date() } }
      );
      console.log(`[EXECUTE]   Order.updateOne (unpaidInventoryReleasedAt): matched=${updateResult.matchedCount} modified=${updateResult.modifiedCount}`);
      results.ok++;
      console.log(`[EXECUTE]   ✅ Done.\n`);
    } catch (err) {
      results.err++;
      results.errors.push({ orderId: order.orderId, error: err.message });
      console.error(`[EXECUTE]   ❌ Error:`, err.message);
      console.error(`[EXECUTE]   Stack:`, err.stack);
      console.log("");
    }
  }

  console.log("\n========== SUMMARY ==========");
  console.log("[SUMMARY] Database:", dbName);
  console.log("[SUMMARY] Processed:", results.ok, "ok,", results.err, "errors");
  if (results.errors.length > 0) {
    console.log("[SUMMARY] Errors:");
    results.errors.forEach((e) => console.log(`  - ${e.orderId}: ${e.error}`));
  }
  console.log("========== END ==========\n");

  console.log("[DB] Disconnecting from database:", dbName);
  await mongoose.disconnect();
  console.log("[DB] Disconnected.\n");
}

main().catch((err) => {
  console.error("❌ Fatal:", err);
  process.exit(1);
});
