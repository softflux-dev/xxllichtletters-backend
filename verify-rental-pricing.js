/**
 * Verify rental pricing: one-time base, one-time surcharge when days > threshold.
 *
 * Test cases: A, B, C at €10 each (€30 base), 50% surcharge after 3 days.
 * - 1 day  → base €30, surcharge €0
 * - 3 days → base €30, surcharge €0 (edge case)
 * - 4 days → base €30, surcharge €15 (same for 10 and 20 days)
 *
 * Usage: node verify-rental-pricing.js
 *
 * Uses .env.staging if present, else .env for MONGO_URI (needed for TransportSettings).
 */

const path = require("path");
const fs = require("fs");
const envStaging = path.join(__dirname, ".env.staging");
if (fs.existsSync(envStaging)) {
  require("dotenv").config({ path: envStaging });
} else {
  require("dotenv").config({ path: path.join(__dirname, ".env") });
}

const mongoose = require("mongoose");
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

// Mock data: A, B, C at €10 each → €30 base per set
const ORDERED_ITEMS = [
  { char: "A" },
  { char: "B" },
  { char: "C" },
];

const AVAILABILITY_MAP = {
  A: {
    available: 10,
    total: 10,
    booked: 0,
    rentalPrice: 10,
    salePrice: 10,
    discount: 0,
    discountedRentalPrice: 10,
    discountedSalePrice: 10,
    itemId: "A",
    _id: "mock-a",
    isInactive: false,
  },
  B: {
    available: 10,
    total: 10,
    booked: 0,
    rentalPrice: 10,
    salePrice: 10,
    discount: 0,
    discountedRentalPrice: 10,
    discountedSalePrice: 10,
    itemId: "B",
    _id: "mock-b",
    isInactive: false,
  },
  C: {
    available: 10,
    total: 10,
    booked: 0,
    rentalPrice: 10,
    salePrice: 10,
    discount: 0,
    discountedRentalPrice: 10,
    discountedSalePrice: 10,
    itemId: "C",
    _id: "mock-c",
    isInactive: false,
  },
};

const EXPECTED_BASE = 30;
const SURCHARGE_THRESHOLD = 3;
const SURCHARGE_PERCENT = 50;
// When over threshold: rentalSurcharge = base + (base × 50%) = 30 + 15 = €45
const EXPECTED_SURCHARGE_WHEN_APPLIED = 45;

function rentalDetailsForDays(rentalDays) {
  const base = new Date("2025-06-01T00:00:00.000Z");
  const eventDate = new Date(base);
  const pickupDate = new Date(base.getTime() + rentalDays * 24 * 60 * 60 * 1000);
  return {
    eventDate,
    pickupDate,
  };
}

function pad(str, n) {
  const s = String(str);
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

async function run() {
  console.log("\n========== Rental pricing verification ==========\n");
  console.log("Setup: letters A, B, C @ €10 each → base €30 | surcharge 50% after 3 days\n");

  await mongoose.connect(MONGO_URI);
  const { calculateOrderTotal } = require("./utilities/orderPricing");

  const testCases = [
    { rentalDays: 1, expectedBase: EXPECTED_BASE, expectedSurcharge: 0 },
    { rentalDays: 3, expectedBase: EXPECTED_BASE, expectedSurcharge: 0 },
    { rentalDays: 4, expectedBase: EXPECTED_BASE, expectedSurcharge: EXPECTED_SURCHARGE_WHEN_APPLIED },
    { rentalDays: 10, expectedBase: EXPECTED_BASE, expectedSurcharge: EXPECTED_SURCHARGE_WHEN_APPLIED },
    { rentalDays: 20, expectedBase: EXPECTED_BASE, expectedSurcharge: EXPECTED_SURCHARGE_WHEN_APPLIED },
  ];

  const results = [];

  const log = console.log;
  console.log = () => {};

  for (const tc of testCases) {
    const rentalDetails = rentalDetailsForDays(tc.rentalDays);
    const breakdown = await calculateOrderTotal(
      ORDERED_ITEMS,
      AVAILABILITY_MAP,
      "Rental",
      rentalDetails,
      1
    );
    const actualBase = breakdown.basePrice;
    const actualSurcharge = breakdown.rentalSurcharge ?? 0;
    const baseOk = Math.abs(actualBase - tc.expectedBase) < 0.01;
    const surchargeOk = Math.abs(actualSurcharge - tc.expectedSurcharge) < 0.01;
    results.push({
      rentalDays: tc.rentalDays,
      expectedBase: tc.expectedBase,
      expectedSurcharge: tc.expectedSurcharge,
      actualBase,
      actualSurcharge,
      pass: baseOk && surchargeOk,
    });
  }

  console.log = log;

  // Table
  const w = (n, width) => pad(n, width);
  console.log("| Rental days | Expected base | Expected surcharge | Actual base | Actual surcharge | Pass/Fail |");
  console.log("|-------------|---------------|---------------------|-------------|-------------------|------------|");
  for (const r of results) {
    const passStr = r.pass ? "Pass" : "Fail";
    console.log(
      `| ${w(r.rentalDays, 11)} | ${w("€" + r.expectedBase, 13)} | ${w("€" + r.expectedSurcharge, 19)} | ${w("€" + r.actualBase, 11)} | ${w("€" + r.actualSurcharge, 17)} | ${w(passStr, 10)} |`
    );
  }
  console.log("");

  const allPass = results.every((r) => r.pass);
  if (allPass) {
    console.log("All tests passed: one-time base (same for all durations), one-time surcharge only when days > 3.\n");
  } else {
    const failed = results.filter((r) => !r.pass);
    console.log(`Failed: ${failed.length} case(s). Check actual vs expected above.\n`);
    process.exitCode = 1;
  }

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
