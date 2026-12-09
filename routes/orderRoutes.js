const express = require("express");
const router = express.Router();
const {
  requestQuote,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  updatePaymentStatus,
  markAsPaid,
  setCustomOrderPaymentAmount,
  updateDeliveryStatus,
  assignDriver,
  getUnassignedOrders,
  notifyAllDriversUnassignedOrderAPI,
  updateOrder,
  deleteAdminNote,
  deleteOrder,
  createPaymentIntentAPI,
  confirmPayment,
  getCalendarOrders,
  getRevenueDashboard,
  getAllPaidOrders,
  getAdminDashboard,
  getTodaysTasks,
  getItemsOverview,
  createClientSecret,
  getOrderPaymentInfo,
  updatePaymentStatusAfterPayment,
  revenueDashboardOrders,
  closeOrder,
  reopenOrder,
  updateAutoPickupSetting,
  reReserveAutoReleasedOrder,
} = require("../controllers/ordersController.js");
const { verifyAdmin, optionalAdmin } = require("../middleware/adminAuth.js");
const { verifyDriver } = require("../middleware/driverAuth.js");


router.post("/request-quote", optionalAdmin, requestQuote);
router.post("/calendar", verifyAdmin, getCalendarOrders);
router.post(
  "/notify-drivers/:id",
  verifyAdmin,
  notifyAllDriversUnassignedOrderAPI
);
router.post("/payment-intent/:id", createPaymentIntentAPI);
router.post("/confirm-payment/:id", confirmPayment);
router.get("/details/:orderId", getOrderPaymentInfo);
router.get("/unassigned", getUnassignedOrders);
router.get("/reports/revenue-dashboard", verifyAdmin, getRevenueDashboard);
router.get("/reports/revenue-dashboard/orders", verifyAdmin, revenueDashboardOrders);
router.get("/paid-orders", verifyAdmin, getAllPaidOrders);
router.get("/dashboard", verifyAdmin, getAdminDashboard);
router.get("/tasks/today", verifyAdmin, getTodaysTasks);
router.get("/items/overview", verifyAdmin, getItemsOverview); 
router.get("/getAll", verifyAdmin, getAllOrders);
router.get("/:id", verifyAdmin, getOrderById);
router.put("/update/:id", verifyAdmin, updateOrder);
router.put("/updateStatus/:id", verifyAdmin, updateOrderStatus);
router.put("/updatePaymentStatus/:id", updatePaymentStatus);
router.put("/mark-as-paid/:id", markAsPaid);
router.put("/set-custom-payment/:orderId", verifyAdmin, setCustomOrderPaymentAmount);
router.put("/updateDeliveryStatus/:id", verifyAdmin, updateDeliveryStatus);
router.put("/assignDriver/:id", verifyAdmin, assignDriver);
router.put("/auto-pickup-toggle/:id", verifyAdmin, updateAutoPickupSetting);
router.put("/auto-pickup-rereserve/:id", verifyAdmin, reReserveAutoReleasedOrder);
router.put("/closed/:id", verifyAdmin, closeOrder);
router.put("/reopen/:id", verifyAdmin, reopenOrder);
router.delete("/delete/:id", verifyAdmin, deleteOrder);
router.delete("/:id/admin-notes/:noteId", verifyAdmin, deleteAdminNote);
router.post("/create-client-secret", createClientSecret);

// Public payment routes (no auth required)
router.post("/update-payment-status/:orderId", updatePaymentStatusAfterPayment);

module.exports = router;
