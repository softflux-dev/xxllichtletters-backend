/**
 * Check Routes and Controllers — verify the codebase is intact after a merge.
 *
 * Ensures:
 * - All middleware modules load and export expected functions
 * - All controller modules load and export expected functions
 * - All route modules load (they pull in controllers + middleware)
 * - app.js loads successfully (full Express app)
 *
 * Does NOT start the server or connect to MongoDB.
 *
 * Usage (from project root):
 *   node scripts/check-routes-and-controllers.js
 *
 * Exit code: 0 if all checks pass, 1 otherwise.
 */

const path = require("path");
const fs = require("fs");

const ROOT = path.resolve(__dirname, "..");
const envPath = path.join(ROOT, ".env");
if (fs.existsSync(envPath)) {
  require("dotenv").config({ path: envPath });
}

process.chdir(ROOT);

const results = { ok: [], fail: [] };
function pass(label) {
  results.ok.push(label);
  console.log("  \u2713", label);
}
function fail(label, err) {
  results.fail.push({ label, err });
  console.log("  \u2717", label, ":", err.message || err);
}

console.log("\n========== Check Routes & Controllers ==========\n");

// --- Middleware ---
console.log("Middleware:");
try {
  const adminAuth = require("../middleware/adminAuth.js");
  if (typeof adminAuth.verifyAdmin !== "function" || typeof adminAuth.verifyAdminToken !== "function") {
    fail("middleware/adminAuth.js", new Error("Missing export: verifyAdmin or verifyAdminToken"));
  } else {
    pass("middleware/adminAuth.js");
  }
} catch (e) {
  fail("middleware/adminAuth.js", e);
}
try {
  const driverAuth = require("../middleware/driverAuth.js");
  if (typeof driverAuth.verifyDriver !== "function") {
    fail("middleware/driverAuth.js", new Error("Missing export: verifyDriver"));
  } else {
    pass("middleware/driverAuth.js");
  }
} catch (e) {
  fail("middleware/driverAuth.js", e);
}
try {
  const roleAuth = require("../middleware/roleAuth.js");
  if (typeof roleAuth.verifyAdminOrDriver !== "function") {
    fail("middleware/roleAuth.js", new Error("Missing export: verifyAdminOrDriver"));
  } else {
    pass("middleware/roleAuth.js");
  }
} catch (e) {
  fail("middleware/roleAuth.js", e);
}

// --- Controllers ---
const controllers = [
  "adminAuthController.js",
  "adminSettingsController.js",
  "blogController.js",
  "contactController.js",
  "driverController.js",
  "googleReviewsController.js",
  "inventoryItemsController.js",
  "notificationController.js",
  "ordersController.js",
  "profileController.js",
  "stripeWebhookController.js",
  "transportSettingsController.js",
];
console.log("\nControllers:");
for (const name of controllers) {
  const fullPath = path.join(ROOT, "controllers", name);
  if (!fs.existsSync(fullPath)) {
    fail("controllers/" + name, new Error("File not found"));
    continue;
  }
  try {
    const mod = require(fullPath);
    if (!mod || typeof mod !== "object") {
      fail("controllers/" + name, new Error("Module does not export an object"));
    } else {
      pass("controllers/" + name);
    }
  } catch (e) {
    fail("controllers/" + name, e);
  }
}

// --- Routes (each require pulls in its controllers + middleware) ---
const routeFiles = [
  "adminAuthRoutes.js",
  "blogRoutes.js",
  "contactRoutes.js",
  "driverRoutes.js",
  "googleReviewsRoutes.js",
  "inventoryItemRoutes.js",
  "notificationRoutes.js",
  "orderRoutes.js",
  "profileRoutes.js",
  "stripeWebhookRoutes.js",
  "transportSettingsRoutes.js",
];
console.log("\nRoutes:");
for (const name of routeFiles) {
  const fullPath = path.join(ROOT, "routes", name);
  if (!fs.existsSync(fullPath)) {
    fail("routes/" + name, new Error("File not found"));
    continue;
  }
  try {
    const router = require(fullPath);
    if (!router || (typeof router !== "function" && typeof router.stack === "undefined")) {
      fail("routes/" + name, new Error("Module does not export a router"));
    } else {
      pass("routes/" + name);
    }
  } catch (e) {
    fail("routes/" + name, e);
  }
}

// --- App (loads all routes and thus full chain) ---
console.log("\nApp:");
try {
  const app = require("../app.js");
  if (!app || typeof app.use !== "function") {
    fail("app.js", new Error("app does not look like an Express app"));
  } else {
    pass("app.js");
  }
} catch (e) {
  fail("app.js", e);
}

// --- Summary ---
console.log("\n----------------------------------------");
const failed = results.fail.length;
if (failed === 0) {
  console.log("Result: All checks passed (" + results.ok.length + " items). Codebase intact.\n");
  process.exit(0);
} else {
  console.log("Result: " + failed + " failure(s). Details above.");
  console.log("\nFailed items:");
  results.fail.forEach(({ label, err }) => {
    console.log("  -", label);
    console.log("    ", (err && err.message) || String(err));
    if (err && err.stack && process.env.DEBUG) {
      console.log(err.stack);
    }
  });
  console.log("");
  process.exit(1);
}
