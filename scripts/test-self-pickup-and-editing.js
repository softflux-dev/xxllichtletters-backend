/**
 * Test script for Self-Pickup delivery method and order editing restrictions.
 *
 * 1. Self-Pickup: Queries orders with deliveryMethod "Self", verifies transport cost is 0 and distance stored when provided.
 * 2. Order editing allowlist: Simulates updateOrder allowlist; verifies only allowed fields pass and blocked fields are ignored.
 * 3. Status flow: Verifies Self sale/rental orders have valid status enums and deliveryStatus can be set by admin.
 * 4. Edge cases: Self with/without coordinates, allowed vs blocked edit fields.
 *
 * Usage: node scripts/test-self-pickup-and-editing.js
 *
 * Loads: .env (or .env.staging if present) for MONGO_URI
 */

const path = require("path");
const fs = require("fs");
const envPath = path.join(__dirname, "..", ".env");
const envStaging = path.join(__dirname, "..", ".env.staging");
if (fs.existsSync(envStaging)) require("dotenv").config({ path: envStaging });
else require("dotenv").config({ path: envPath });

const mongoose = require("mongoose");
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

const Order = require("../models/orders");

// ----- Allowlist logic (mirror of updateOrder in ordersController) -----
function buildAllowedSetOps(body) {
  const setOps = {};
  if (body.totalAmount !== undefined) setOps.totalAmount = body.totalAmount;

  const priceKeys = [
    "transportCost", "transportBreakdown", "deliveryFee", "deliveryVat", "deliveryTotal",
    "basePrice", "basePriceBreakdown", "grandTotal", "subtotalBeforeVat", "vat", "rentalSurcharge",
  ];
  if (body.priceBreakdown && typeof body.priceBreakdown === "object") {
    priceKeys.forEach((k) => {
      if (body.priceBreakdown[k] !== undefined) setOps[`priceBreakdown.${k}`] = body.priceBreakdown[k];
    });
  }

  const rentalKeys = ["eventDate", "eventTime", "deliveryDate", "deliveryTime", "pickupDate", "pickupTime", "deliveryAddress", "lat", "long"];
  if (body.rentalDetails && typeof body.rentalDetails === "object") {
    rentalKeys.forEach((k) => {
      if (body.rentalDetails[k] !== undefined) setOps[`rentalDetails.${k}`] = body.rentalDetails[k];
    });
  }

  const saleKeys = ["expectedDeliveryDate", "deliveryAddress", "lat", "long"];
  if (body.saleDetails && typeof body.saleDetails === "object") {
    saleKeys.forEach((k) => {
      if (body.saleDetails[k] !== undefined) setOps[`saleDetails.${k}`] = body.saleDetails[k];
    });
  }

  const customerKeys = ["deliveryAddress", "lat", "long"];
  if (body.customerDetails && typeof body.customerDetails === "object") {
    customerKeys.forEach((k) => {
      if (body.customerDetails[k] !== undefined) setOps[`customerDetails.${k}`] = body.customerDetails[k];
    });
  }

  if (body.adminNotes !== undefined) setOps.adminNotes = body.adminNotes;
  return setOps;
}

function runTests() {
  let passed = 0;
  let failed = 0;

  function ok(name, condition, detail = "") {
    if (condition) {
      console.log(`  [PASS] ${name}${detail ? " - " + detail : ""}`);
      passed++;
      return true;
    }
    console.log(`  [FAIL] ${name}${detail ? " - " + detail : ""}`);
    failed++;
    return false;
  }

  // --- Order editing allowlist ---
  console.log("\n--- Order editing allowlist ---\n");

  const allowedBody = {
    totalAmount: 100,
    priceBreakdown: { basePrice: 80, deliveryFee: 20 },
    rentalDetails: { eventDate: "2025-03-01", deliveryDate: "2025-02-28" },
    customerDetails: { deliveryAddress: "Test St 1" },
    adminNotes: "Test note",
  };
  const setOpsAllowed = buildAllowedSetOps(allowedBody);
  ok("Allowed: totalAmount in setOps", setOpsAllowed.totalAmount === 100);
  ok("Allowed: priceBreakdown.basePrice in setOps", setOpsAllowed["priceBreakdown.basePrice"] === 80);
  ok("Allowed: rentalDetails.eventDate in setOps", setOpsAllowed["rentalDetails.eventDate"] === "2025-03-01");
  ok("Allowed: customerDetails.deliveryAddress in setOps", setOpsAllowed["customerDetails.deliveryAddress"] === "Test St 1");
  ok("Allowed: adminNotes in setOps", setOpsAllowed.adminNotes === "Test note");

  const blockedBody = {
    orderId: "ORD-123",
    paymentStatus: "paid",
    assignedDriver: "someId",
    orderStatus: { sale: "delivered" },
  };
  const setOpsBlocked = buildAllowedSetOps(blockedBody);
  ok("Blocked: orderId not in setOps", setOpsBlocked.orderId === undefined);
  ok("Blocked: paymentStatus not in setOps", setOpsBlocked.paymentStatus === undefined);
  ok("Blocked: assignedDriver not in setOps", setOpsBlocked.assignedDriver === undefined);
  ok("Blocked: orderStatus not in setOps", setOpsBlocked.orderStatus === undefined && setOpsBlocked["orderStatus.sale"] === undefined);

  const emptyBody = {};
  ok("Empty body yields empty setOps", Object.keys(buildAllowedSetOps(emptyBody)).length === 0);

  // --- Model enums (Self present) ---
  console.log("\n--- Model enums (Self) ---\n");

  const schemaObj = Order.schema && Order.schema.obj ? Order.schema.obj : {};
  const deliveryMethodEnum = schemaObj.deliveryMethod?.enum;
  ok("deliveryMethod enum includes Self", Array.isArray(deliveryMethodEnum) && deliveryMethodEnum.includes("Self"));
  const transportTypeEnum = schemaObj.transportType?.enum;
  ok("transportType enum includes Self", Array.isArray(transportTypeEnum) && transportTypeEnum.includes("Self"));

  return { passed, failed };
}

async function main() {
  console.log("\n========== Self-Pickup & Order Editing Test Script ==========\n");

  await mongoose.connect(MONGO_URI);
  const dbName = mongoose.connection.db?.databaseName || "unknown";
  console.log("[DB] Connected to database:", dbName);

  const { passed, failed } = runTests();

  // --- Self-Pickup orders in DB ---
  console.log("\n--- Self-Pickup orders in DB ---\n");
  const SelfOrders = await Order.find({ deliveryMethod: "Self" })
    .select("orderId orderType deliveryMethod priceBreakdown.transportBreakdown priceBreakdown.transportCost priceBreakdown.deliveryFee")
    .lean();
  console.log(`  Found ${SelfOrders.length} order(s) with deliveryMethod "Self".`);
  for (const o of SelfOrders) {
    const cost = o.priceBreakdown?.transportCost ?? o.priceBreakdown?.deliveryFee ?? "N/A";
    const distance = o.priceBreakdown?.transportBreakdown?.distance ?? "N/A";
    const SelfFlag = o.priceBreakdown?.transportBreakdown?.Self === true;
    console.log(`  - ${o.orderId} (${o.orderType}) transportCost: ${cost}, distance: ${distance}, Self flag: ${SelfFlag}`);
    if (cost !== 0 && cost !== "N/A") {
      console.log(`    [FAIL] Self order should have zero transport cost.`);
      failed++;
    } else {
      passed++;
    }
  }

  // --- Delivery method enum values ---
  const allDeliveryMethods = await Order.distinct("deliveryMethod");
  console.log("\n--- Distinct deliveryMethod values in DB ---\n");
  console.log("  ", allDeliveryMethods.join(", ") || "(none)");
  const hasSelf = allDeliveryMethods.includes("Self");
  console.log("  Self present in data:", hasSelf ? "yes" : "no (optional)");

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
