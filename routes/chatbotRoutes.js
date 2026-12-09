const express = require("express");
const router = express.Router();
const { sendMessage, deleteSession } = require("../controllers/chatbotController");

router.post("/message", sendMessage);
router.delete("/session/:sessionId", deleteSession);
router.delete("/session", deleteSession);

module.exports = router;
