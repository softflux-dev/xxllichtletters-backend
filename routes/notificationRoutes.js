const express = require("express");
const router = express.Router();
const {
  getNotifications,
  getAllNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  updateOverbookedBanner,
  createBannerNotification,
} = require("../controllers/notificationController");
const { verifyAdmin } = require("../middleware/adminAuth");
const { verifyAdminOrDriver } = require("../middleware/roleAuth");

router.get("/", verifyAdminOrDriver, getNotifications);
router.get("/admin", verifyAdmin, getAllNotifications);
router.post("/banner", verifyAdminOrDriver, createBannerNotification);
router.post("/update-banner", verifyAdmin, updateOverbookedBanner);
router.put("/mark-read/:id", verifyAdminOrDriver, markAsRead);
router.put("/mark-all-read", verifyAdminOrDriver, markAllAsRead);
router.delete("/:id", verifyAdminOrDriver, deleteNotification);

module.exports = router;