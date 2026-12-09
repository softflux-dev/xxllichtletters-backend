/**
 * DEBUG: Request quote – customer emails for Sale and Custom sale orders
 *
 * Analysis:
 * 1. Custom orders: requestQuote returns early (line ~994) after saving custom order.
 *    The customer quote confirmation email (quoteConfirmation.ejs + PDF) is only
 *    pushed in the STANDARD flow (postOrderOperations at ~1591). So custom orders
 *    NEVER send a quote confirmation email to the customer.
 * 2. Standard Sale: Same standard flow builds basePriceBreakdown and pushes the
 *    PDF+email async. If basePriceBreakdown is missing/empty, the async throws and
 *    customer doesn't get email (error only logged).
 *
 * This script (dry run, no sends):
 * - Connects to DB using .env.staging
 * - Finds recent Sale and custom orders
 * - Reports which would have received customer email in requestQuote and why/why not
 *
 * Usage: node debug-request-quote-emails.js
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

const Order = require("./models/orders");

async function main() {
  console.log("\n========== DEBUG: Request Quote Customer Emails ==========\n");

  await mongoose.connect(MONGO_URI);
  const dbName = mongoose.connection.db?.databaseName || "unknown";
  console.log("[DB] Connected:", dbName);

  // Recent orders: Sale and those with customOrderStatus (custom)
  const recent = await Order.find({
    $or: [
      { orderType: "Sale" },
      { customOrderStatus: { $in: ["pending_admin_quote", "quote_sent"] } },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(30)
    .select(
      "orderId orderType customOrderStatus createdAt customerDetails.email customerDetails.fullName priceBreakdown.basePriceBreakdown saleDetails"
    )
    .lean();

  console.log(`\n--- Found ${recent.length} recent Sale/Custom orders ---\n`);

  let saleStandard = 0;
  let saleCustom = 0;
  let wouldGetEmail = 0;
  let wouldNotGetEmail = 0;
  const reasons = [];

  for (const o of recent) {
    const isCustom = !!o.customOrderStatus;
    const email = o.customerDetails?.email;
    const basePriceBreakdown = o.priceBreakdown?.basePriceBreakdown;
    const hasBreakdown = Array.isArray(basePriceBreakdown) && basePriceBreakdown.length > 0;

    if (o.orderType === "Sale") {
      if (isCustom) saleCustom++;
      else saleStandard++;
    }

    // In requestQuote:
    // - Custom path: returns early → no customer email
    // - Standard path: customer email only if basePriceBreakdown exists and length > 0
    let wouldReceive = false;
    let reason = "";

    if (isCustom) {
      wouldReceive = false;
      reason = "Custom order: requestQuote returns early; no customer quote email is sent.";
      wouldNotGetEmail++;
    } else {
      if (!hasBreakdown) {
        wouldReceive = false;
        reason = "Standard order: basePriceBreakdown missing or empty → PDF/email throws, customer gets no email.";
        wouldNotGetEmail++;
      } else if (!email) {
        wouldReceive = false;
        reason = "Standard order: no customer email on order.";
        wouldNotGetEmail++;
      } else {
        wouldReceive = true;
        reason = "Standard order: would send quote confirmation (PDF + email).";
        wouldGetEmail++;
      }
    }

    reasons.push({
      orderId: o.orderId,
      orderType: o.orderType,
      isCustom,
      hasEmail: !!email,
      hasBasePriceBreakdown: hasBreakdown,
      wouldReceive,
      reason,
    });

    console.log(`Order ${o.orderId} (${o.orderType}${isCustom ? ", custom" : ""})`);
    console.log(`  Customer email: ${email || "MISSING"}`);
    console.log(`  basePriceBreakdown: ${hasBreakdown ? `${basePriceBreakdown.length} items` : "MISSING/EMPTY"}`);
    console.log(`  Would receive quote email in requestQuote: ${wouldReceive ? "YES" : "NO"}`);
    console.log(`  Reason: ${reason}\n`);
  }

  console.log("--- Summary ---");
  console.log(`Standard Sale orders: ${saleStandard}`);
  console.log(`Custom (Sale) orders: ${saleCustom}`);
  console.log(`Would receive email (in standard flow): ${wouldGetEmail}`);
  console.log(`Would NOT receive email: ${wouldNotGetEmail}`);
  console.log("\n--- Root cause ---");
  console.log("1. Custom orders: requestQuote never sends customer email (early return before postOrderOperations).");
  console.log("2. Standard Sale: customer email is sent only in the non-custom path; if basePriceBreakdown is empty, the async throws and email is not sent.");
  console.log("\n--- Recommended fix ---");
  console.log("1. For custom orders: send a 'We received your custom request' email to the customer before returning success.");
  console.log("2. For standard Sale: ensure basePriceBreakdown is always set when orderType is Sale (already is in code); add logging and optional fallback email if PDF fails.");
  console.log("");

  await mongoose.disconnect();
  console.log("[DB] Disconnected.\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
