/**
 * Generate Postman Collection v2.1 from backend routes.
 * Aligned with app.js mount paths and POSTMAN_COLLECTION_ANALYSIS.md.
 *
 * Usage: node scripts/generate-postman-collection.js
 * Output: postman/Lichtletters_Postman_Collection.json
 *
 * Variables (set in Postman environment): baseUrl, admin, driver, testUrl, stagingUrl, stagingAdmin, testAdmin, stripeSignature
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "postman");
const OUT_FILE = path.join(OUT_DIR, "Lichtletters_Postman_Collection.json");

// baseUrl = https://host/api/ (trailing slash). All paths are relative to api.
function item(name, children) {
  return { name, id: "folder-" + name.replace(/\s/g, ""), item: children };
}

function r(name, method, pathSegments, opts = {}) {
  const pathStr = Array.isArray(pathSegments) ? pathSegments.join("/") : pathSegments;
  const pathParts = pathStr.split("/").filter(Boolean);
  const pathVars = (pathStr.match(/:[a-zA-Z]+/g) || []).map((p) => p.slice(1));
  const variables = pathVars.map((k) => ({ key: k, value: opts.vars && opts.vars[k] !== undefined ? opts.vars[k] : "" }));
  const raw = "{{baseUrl}}" + pathParts.join("/");
  const host = ["{{baseUrl}}" + (pathParts[0] || "")];
  const path = pathParts.slice(1);

  const urlObj = {
    raw,
    host,
    path,
    query: opts.query ? opts.query.map((q) => ({ key: q.key, value: q.value })) : undefined,
  };
  if (variables.length) urlObj.variable = variables;

  const reqObj = {
    name,
    protocolProfileBehavior: { disableBodyPruning: true },
    request: {
      method,
      header: opts.header || [],
      url: urlObj,
    },
    response: [],
  };
  if (opts.body !== undefined) {
    reqObj.request.body = {
      mode: "raw",
      raw: typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body, null, 2),
      options: { raw: { language: "json" } },
    };
  }
  if (opts.auth) {
    reqObj.request.auth = {
      type: "bearer",
      bearer: [{ key: "token", value: "{{" + opts.auth + "}}", type: "string" }],
    };
  }
  return reqObj;
}

const collection = {
  info: {
    _postman_id: "36954d5a-23fa-4738-92a6-1ba34b70d712",
    name: "Lichtletters",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  item: [
    item("admin", [
      item("auth", [
        r("register", "POST", "admin/register", { body: { email: "", password: "", fullName: "" } }),
        r("verifyOtp", "POST", "admin/verify-otp", { body: { email: "", otp: "" } }),
        r("login (Admin and Driver)", "POST", "admin/login", { body: { email: "", password: "" } }),
        r("forgot-password", "POST", "admin/forgot-password", { body: { email: "" } }),
        r("reset-password", "POST", "admin/reset-password", { body: { email: "", otp: "", newPassword: "" } }),
        r("resendOtp", "POST", "admin/resend-otp", { body: { email: "" } }),
        r("getAllAdmins", "GET", "admin/all"),
        r("getAdminById", "GET", "admin/:id", { vars: { id: "" } }),
        r("updateAdmin", "PUT", "admin/update", { auth: "admin", body: { adminName: "", profilePicture: "" } }),
        r("change-password", "PUT", "admin/change-password", { auth: "admin", body: { currentPassword: "", newPassword: "" } }),
        r("delete", "DELETE", "admin/delete", { auth: "admin" }),
      ]),
      r("dashboard", "GET", "orders/dashboard", { auth: "admin" }),
      r("fetchAdminSettings", "GET", "admin/settings", { auth: "admin" }),
      r("updateAdminSettings", "PUT", "admin/settings", { auth: "admin", body: { emailPreferences: {} } }),
    ]),
    item("driver", [
      r("createDriver", "POST", "driver/create", { auth: "admin", body: { fullName: "", email: "", phoneNumber: "", password: "", isActive: true } }),
      r("getAllDrivers", "GET", "driver/all", { query: [{ key: "page", value: "1" }, { key: "limit", value: "10" }] }),
      r("w/o pagination", "GET", "driver/all-list"),
      r("getDriverById", "GET", "driver/:driverId", { vars: { driverId: "" } }),
      r("updateDriver", "PUT", "driver/update/:driverId", { auth: "admin", vars: { driverId: "" }, body: { fullName: "", phoneNumber: "" } }),
      r("deactivateDriver", "PUT", "driver/deactivate/:driverId", { auth: "admin", vars: { driverId: "" } }),
      r("activateDriver", "PUT", "driver/activate/:driverId", { auth: "admin", vars: { driverId: "" } }),
      r("deleteDriverById", "DELETE", "driver/delete/:driverId", { auth: "admin", vars: { driverId: "" } }),
      r("dashboard", "GET", "driver/dashboard", { auth: "driver" }),
      r("getDriverAvailability", "GET", "driver/availability", { auth: "driver" }),
      r("getAllDriversOrders", "GET", "driver/orders", { auth: "driver", query: [{ key: "page", value: "1" }, { key: "limit", value: "10" }] }),
      r("getDriverOrderById", "GET", "driver/orders/:orderId", { auth: "driver", vars: { orderId: "" } }),
      r("acceptOrder", "PUT", "driver/orders/accept/:orderId", { auth: "driver", vars: { orderId: "" }, body: { notificationId: "" } }),
      r("rejectOrder", "PUT", "driver/orders/reject/:orderId", { auth: "driver", vars: { orderId: "" }, body: { notificationId: "" } }),
      r("markOrderPickedUp", "PUT", "driver/orders/pick-up/:orderId", { auth: "driver", vars: { orderId: "" } }),
      r("markOrderDelivered", "PUT", "driver/orders/deliver/:orderId", { auth: "driver", vars: { orderId: "" } }),
      r("setAvailability", "PUT", "driver/set-availability", { auth: "driver", body: { availability: [] } }),
      r("change-password", "PUT", "driver/change-password", { auth: "driver", body: { currentPassword: "", newPassword: "" } }),
      r("AllNotifications", "GET", "driver/notifications", { auth: "driver", query: [{ key: "status", value: "unread" }, { key: "type", value: "unassigned_order" }] }),
      r("setNotificationToRead", "PUT", "driver/notifications/:notificationId/read", { auth: "driver", vars: { notificationId: "" } }),
      r("markAllNotificationsAsRead", "PUT", "driver/notifications/mark-all-read", { auth: "driver" }),
      r("notifyOverdue (Admin)", "POST", "driver/notify-overdue", { auth: "admin" }),
      r("notifyTodayDeliveries (Admin)", "POST", "driver/notify-today-deliveries", { auth: "admin" }),
    ]),
    item("inventoryItem", [
      r("getInventorySnapshot", "GET", "inventory-item/snapshot"),
      r("create", "POST", "inventory-item/create", { auth: "admin", body: { type: "Letter", name: "", quantityTotal: 0, rentalPrice: 0, salePrice: 0 } }),
      r("getAllItems", "GET", "inventory-item/getAll", { query: [{ key: "page", value: "1" }] }),
      r("getItemById", "GET", "inventory-item/:id", { vars: { id: "" } }),
      r("AllSymbols", "GET", "inventory-item/symbols/all"),
      r("itemHistory", "GET", "inventory-item/history/:itemName", { vars: { itemName: "" } }),
      r("checkAvailability", "POST", "inventory-item/check-availability", { body: { characters: [{ name: "A" }] } }),
      r("updateItem", "PUT", "inventory-item/update/:id", { auth: "admin", vars: { id: "" }, body: { quantityTotal: 0 } }),
      r("addStock", "POST", "inventory-item/:id/add-stock", { auth: "admin", vars: { id: "" }, body: { quantityToAdd: 1 } }),
      r("addOrRemoveStock", "POST", "inventory-item/:id/add-or-remove-stock", { auth: "admin", vars: { id: "" }, body: { addStock: 0, outStock: 0 } }),
      r("deleteItem", "DELETE", "inventory-item/delete/:id", { auth: "admin", vars: { id: "" } }),
    ]),
    item("orders", [
      r("requestQuote", "POST", "orders/request-quote", { body: { fullName: "", email: "", phoneNumber: "", city: "", deliveryAddress: "", orderType: "Rental", deliveryMethod: "Self", lat: 52.37, long: 4.89, rentalDetails: {}, language: "nl" } }),
      r("calendar", "POST", "orders/calendar", { auth: "admin", body: { year: 2026, month: 1, orderType: "Rental" } }),
      r("notifyDrivers", "POST", "orders/notify-drivers/:orderId", { auth: "admin", vars: { orderId: "" } }),
      r("createPaymentIntent", "POST", "orders/payment-intent/:orderId", { vars: { orderId: "" } }),
      r("confirmPayment", "POST", "orders/confirm-payment/:orderId", { vars: { orderId: "" }, body: { paymentIntentId: "" } }),
      r("createClientSecret", "POST", "orders/create-client-secret", { body: { amount: 0, orderId: "" } }),
      r("publicUpdatePaymentStatus", "POST", "orders/update-payment-status/:orderId", { vars: { orderId: "" }, body: { paymentIntentId: "" } }),
      r("getOrderPaymentInfo", "GET", "orders/details/:orderId", { vars: { orderId: "" } }),
      r("getUnassignedOrders", "GET", "orders/unassigned", { auth: "admin" }),
      r("getAllOrders", "GET", "orders/getAll", { auth: "admin" }),
      r("getOrderById", "GET", "orders/:id", { auth: "admin", vars: { id: "" } }),
      r("revenue-dashboard", "GET", "orders/reports/revenue-dashboard", { auth: "admin" }),
      r("revenueDashboardOrders", "GET", "orders/reports/revenue-dashboard/orders", { auth: "admin" }),
      r("fetchAllPaidOrders", "GET", "orders/paid-orders", { auth: "admin", query: [{ key: "page", value: "1" }, { key: "limit", value: "10" }] }),
      r("dashboard", "GET", "orders/dashboard", { auth: "admin" }),
      r("today'sTasks", "GET", "orders/tasks/today", { auth: "admin", query: [{ key: "filter", value: "all" }] }),
      r("itemsOverview", "GET", "orders/items/overview", { auth: "admin" }),
      r("updateOrder", "PUT", "orders/update/:id", { auth: "admin", vars: { id: "" }, body: { totalAmount: 0, priceBreakdown: {}, rentalDetails: {}, adminNotes: [] } }),
      r("updateOrderStatus", "PUT", "orders/updateStatus/:id", { auth: "admin", vars: { id: "" }, body: { status: "" } }),
      r("updateDeliveryStatus", "PUT", "orders/updateDeliveryStatus/:id", { auth: "admin", vars: { id: "" }, body: { deliveryStatus: "" } }),
      r("markAsPaid", "PUT", "orders/mark-as-paid/:id", { auth: "admin", vars: { id: "" } }),
      r("setCustomPaymentAmount", "PUT", "orders/set-custom-payment/:orderId", { auth: "admin", vars: { orderId: "" } }),
      r("assignDriver", "PUT", "orders/assignDriver/:id", { auth: "admin", vars: { id: "" }, body: { driverId: "" } }),
      r("closeOrder", "PUT", "orders/closed/:orderId", { auth: "admin", vars: { orderId: "" } }),
      r("reopenOrder", "PUT", "orders/reopen/:orderId", { auth: "admin", vars: { orderId: "" } }),
      r("updatePaymentStatus", "PUT", "orders/updatePaymentStatus/:id", { body: { paymentStatus: "paid" } }),
      r("deleteOrder", "DELETE", "orders/delete/:orderId", { auth: "admin", vars: { orderId: "" } }),
    ]),
    item("transportSettings", [
      r("getTransportSettings", "GET", "transport-settings/", { auth: "admin" }),
      r("transportSettingsOptions", "GET", "transport-settings/options"),
      r("SettingsInitialized", "POST", "transport-settings/initialize/defaults", { auth: "admin" }),
      r("estimatePriceViaPostNl", "POST", "transport-settings/estimate/postnl", { body: { totalItems: 5 } }),
      r("estimateOnDeliveryCost", "POST", "transport-settings/estimate/ondelivery", { body: {} }),
      r("estimateOnDeliveryCostByCoordinates", "POST", "transport-settings/estimate/ondelivery/coordinates", { body: { lat: 51.92, long: 4.48 } }),
      r("update", "PUT", "transport-settings/", { auth: "admin", body: { deliveryCharges: 0 } }),
      r("updateDeliveryCharges", "PUT", "transport-settings/delivery-charges", { auth: "admin", body: { deliveryType: "OnDelivery", rentalSurcharge: { applySurchargeAfterDays: 3, surchargePercentage: 50 } } }),
    ]),
    item("notifications", [
      r("getNotifications", "GET", "notifications/", { auth: "driver" }),
      r("getAllAdminNotifications", "GET", "notifications/admin", { auth: "admin" }),
      r("createBannerNotification", "POST", "notifications/banner", { auth: "admin", body: { title: "", message: "", type: "banner" } }),
      r("updateOverbookedBanner", "POST", "notifications/update-banner", { auth: "admin" }),
      r("markNotificationRead", "PUT", "notifications/mark-read/:id", { auth: "admin", vars: { id: "" } }),
      r("markAllNotificationsRead", "PUT", "notifications/mark-all-read", { auth: "admin" }),
      r("deleteNotification", "DELETE", "notifications/:id", { auth: "admin", vars: { id: "" } }),
    ]),
    item("profile", [
      r("getProfile", "GET", "profile/get", { auth: "admin" }),
      r("updateProfile", "PUT", "profile/update", { auth: "admin", body: { fullName: "", profilePicture: "" } }),
      r("forgotpassword", "POST", "profile/forgot-password", { body: { email: "" } }),
      r("verifyOtp", "POST", "profile/verify-otp", { body: { email: "", otp: "" } }),
      r("resetPassword", "POST", "profile/reset-password", { body: { email: "", newPassword: "" } }),
      r("changePasswordProfile", "PUT", "profile/change-password", { auth: "admin", body: { currentPassword: "", newPassword: "" } }),
    ]),
    item("contact", [
      r("submitContactForm", "POST", "contact/submit", { body: { firstName: "", lastName: "", email: "", phone: "", message: "" } }),
    ]),
    item("blogs", [
      r("createBlog", "POST", "blogs/create", { body: { image: "", title: "", description: "", metaTitle: "", metaDescription: "", keywords: "" } }),
      r("getAllBlogs", "GET", "blogs/all"),
      r("getBlogBySlug", "GET", "blogs/slug/:slug", { vars: { slug: "" } }),
      r("getBlogById", "GET", "blogs/:id", { vars: { id: "" } }),
      r("updateBlog", "PUT", "blogs/update/:id", { vars: { id: "" }, body: { title: "", description: "", metaTitle: "", metaDescription: "", keywords: "" } }),
      r("deleteBlog", "DELETE", "blogs/delete/:id", { vars: { id: "" } }),
    ]),
    item("googleReviews", [
      r("getGoogleReviews", "GET", "google-reviews"),
      r("searchPlaceId", "GET", "search-place-id"),
    ]),
    item("stripe", [
      r("stripeWebhook", "POST", "stripe/webhook", { header: [{ key: "stripe-signature", value: "{{stripeSignature}}", type: "text" }], body: {} }),
    ]),
  ],
  variable: [
    { key: "baseUrl", value: "https://licht-letters-85fcfbf363ab.herokuapp.com/api/", type: "default" },
    { key: "admin", value: "", type: "default" },
    { key: "driver", value: "", type: "default" },
    { key: "testUrl", value: "http://localhost:6000/api/", type: "default" },
    { key: "stagingUrl", value: "https://letters-staging-ee2c521c5f45.herokuapp.com/api/", type: "default" },
    { key: "stagingAdmin", value: "", type: "default" },
    { key: "testAdmin", value: "", type: "default" },
    { key: "stripeSignature", value: "", type: "default" },
  ],
};

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(collection, null, 2), "utf8");
console.log("Wrote:", OUT_FILE);
