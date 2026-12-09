const express = require("express");
const router = express.Router();
const {
  createQA,
  getAllQA,
  getQAById,
  updateQA,
  deleteQA,
  getCategories,
} = require("../controllers/chatbotQAController");
const { verifyAdmin } = require("../middleware/adminAuth");

router.post("/create", verifyAdmin, createQA);
router.get("/all", verifyAdmin, getAllQA);
router.get("/categories", verifyAdmin, getCategories);
router.get("/:id", verifyAdmin, getQAById);
router.put("/update/:id", verifyAdmin, updateQA);
router.delete("/delete/:id", verifyAdmin, deleteQA);

module.exports = router;
