const express = require("express");
const router = express.Router();
const {
  createDriver,
  getDriverById,
  updateDriver,
  deleteDriver,
  deactivateDriver,
  activateDriver,
  changeDriverPassword,
  setDriverAvailability,
  getDriverAvailability,
  getDriverOrders,
  getDriverOrderDetails,
  acceptOrder,
  rejectOrder,
  markAsPickedUp,
  markAsDelivered,
  getAllDrivers,
  getAllDriversWithoutPagination,
  getDriverDashboard,
  getDriverNotifications,
  markDriverNotificationAsRead,
  markAllDriverNotificationsAsRead,
  checkAndNotifyOverdueOrders,
  checkAndNotifyTodaysDeliveries,
} = require("../controllers/driverController");
const { verifyAdminOrDriver } = require("../middleware/roleAuth.js");
const { verifyDriver } = require("../middleware/driverAuth");
const { verifyAdmin } = require("../middleware/adminAuth");

router.post("/create", verifyAdmin, createDriver);
router.post("/notify-overdue", verifyAdmin, checkAndNotifyOverdueOrders);
router.post("/notify-today-deliveries", verifyAdmin, checkAndNotifyTodaysDeliveries);

router.get("/all", getAllDrivers);
router.get("/all-list", getAllDriversWithoutPagination);
router.get("/dashboard", verifyDriver, getDriverDashboard);
router.get("/orders", verifyDriver, getDriverOrders);
router.get("/orders/:orderId", verifyDriver, getDriverOrderDetails);
router.get("/notifications", verifyDriver, getDriverNotifications);
router.get("/availability", verifyDriver, getDriverAvailability);
router.get("/:id", getDriverById);

router.put("/update/:id", updateDriver);
router.put("/set-availability", verifyAdminOrDriver, setDriverAvailability);
router.put("/deactivate/:id", verifyAdmin, deactivateDriver);
router.put("/activate/:id", verifyAdmin, activateDriver);
router.put("/change-password", verifyDriver, changeDriverPassword);
router.put("/orders/accept/:orderId", verifyDriver, acceptOrder);
router.put("/orders/reject/:orderId", verifyDriver, rejectOrder);
router.put("/orders/pick-up/:orderId", verifyAdminOrDriver, markAsPickedUp);
router.put("/orders/deliver/:orderId", verifyAdminOrDriver, markAsDelivered);
router.put("/notifications/mark-all-read", verifyDriver, markAllDriverNotificationsAsRead);
router.put("/notifications/:notificationId/read", verifyDriver, markDriverNotificationAsRead);

router.delete("/delete/:id", verifyAdmin, deleteDriver);

module.exports = router;
