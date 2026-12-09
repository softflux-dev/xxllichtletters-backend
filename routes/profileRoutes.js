const express = require("express");
const router = express.Router();
const { updateProfile, getProfile, forgotPassword, resetPassword, changePassword, verifyOtp } = require("../controllers/profileController");
const { verifyAdminOrDriver } = require("../middleware/roleAuth");

router.get("/get", verifyAdminOrDriver, getProfile);
router.put("/update", verifyAdminOrDriver, updateProfile);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);
router.put("/change-password", verifyAdminOrDriver, changePassword);
router.post("/verify-otp", verifyOtp)

module.exports = router;

