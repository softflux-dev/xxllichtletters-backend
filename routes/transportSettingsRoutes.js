const express = require("express");
const router = express.Router();
const {
  getTransportSettings,
  updateSaleTransportCharges,
  getAvailableOptions,
  updateSettings,
  estimatePostNLCost,
  estimateOnDeliveryCost,
  estimateOnDeliveryCostByCoordinates,
  initializeDefaultSettings,
} = require("../controllers/transportSettingsController");
const { verifyAdminToken } = require("../middleware/adminAuth");


router.get("/options", getAvailableOptions);

router.post("/estimate/postnl", estimatePostNLCost);

router.post("/estimate/ondelivery", estimateOnDeliveryCost);

router.post("/estimate/ondelivery/coordinates", estimateOnDeliveryCostByCoordinates);

router.post("/initialize/defaults", verifyAdminToken, initializeDefaultSettings);

router.get("/", verifyAdminToken, getTransportSettings);

router.put("/", verifyAdminToken, updateSettings);

router.put("/delivery-charges", verifyAdminToken, updateSaleTransportCharges);

module.exports = router;
