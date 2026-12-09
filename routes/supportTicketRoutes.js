const express = require("express");
const router = express.Router();
const {
  createTicket,
  getAllTickets,
  getTicketById,
  updateTicketStatus,
  respondToTicket,
  deleteTicket,
} = require("../controllers/supportTicketController");
const { verifyAdmin } = require("../middleware/adminAuth");

router.post("/create", createTicket);
router.get("/all", verifyAdmin, getAllTickets);
router.get("/:id", verifyAdmin, getTicketById);
router.patch("/:id/status", verifyAdmin, updateTicketStatus);
router.post("/:id/respond", verifyAdmin, respondToTicket);
router.delete("/delete/:id", verifyAdmin, deleteTicket);

module.exports = router;
