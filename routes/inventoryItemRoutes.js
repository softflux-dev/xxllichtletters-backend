const express = require("express");
const router = express.Router();

const {
  createInventoryItem,
  getAllInventoryItems,
  getInventoryItemById,
  updateInventoryItem,
  deleteInventoryItem,
  checkAvailability,
  addStock,
  addOrRemoveStock,
  getAllSymbols,
  getItemOrderHistory,
  getInventorySnapshot
} = require("../controllers/inventoryItemsController.js");

const { verifyAdmin } = require("../middleware/adminAuth.js");

router.get("/snapshot", getInventorySnapshot);
router.post("/create", verifyAdmin, createInventoryItem);
router.get("/history/:itemName", getItemOrderHistory);
router.get("/symbols/all", getAllSymbols);
router.get("/getAll", getAllInventoryItems);
router.get("/:id", getInventoryItemById);
router.put("/update/:id", verifyAdmin, updateInventoryItem);
router.delete("/delete/:id", verifyAdmin, deleteInventoryItem);
router.post("/check-availability", checkAvailability);
router.post("/:id/add-stock", verifyAdmin, addStock);
router.post("/:id/add-or-remove-stock", verifyAdmin, addOrRemoveStock);

module.exports = router;
