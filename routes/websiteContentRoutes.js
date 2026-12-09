const express = require("express");
const router = express.Router();
const {
  createContent,
  getAllContent,
  getContentById,
  updateContent,
  deleteContent,
} = require("../controllers/websiteContentController");
const { verifyAdmin } = require("../middleware/adminAuth");

router.post("/create", verifyAdmin, createContent);
router.get("/all", verifyAdmin, getAllContent);
router.get("/:id", verifyAdmin, getContentById);
router.put("/update/:id", verifyAdmin, updateContent);
router.delete("/delete/:id", verifyAdmin, deleteContent);

module.exports = router;
