const express = require("express");
const router = express.Router();
const {
  registerAdmin,
  verifyOtp,
  unifiedLogin,
  getAllAdmins,
  updateAdmin,
  deleteAdmin,
  getAdminById,
  forgotPassword,
  resetPassword,
  changePassword,
  resendOtp,
} = require("../controllers/adminAuthController.js");
const {
  getAdminSettings,
  updateAdminSettings,
} = require("../controllers/adminSettingsController.js");
const { verifyAdmin } = require("../middleware/adminAuth.js");

router.post("/register", registerAdmin);
router.post("/verify-otp", verifyOtp);
router.post("/login", unifiedLogin);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);
router.post("/resend-otp", resendOtp);
router.get("/all", getAllAdmins);
router.get("/settings", verifyAdmin, getAdminSettings);
router.get("/:id", getAdminById);
router.put("/update", verifyAdmin, updateAdmin);
router.put("/settings", verifyAdmin, updateAdminSettings);
router.put("/change-password", verifyAdmin, changePassword);
router.delete("/delete", verifyAdmin, deleteAdmin);

module.exports = router;