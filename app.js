const express = require("express");
const app = express();

app.use((req, res, next) => {
  console.log("\n========================================");
  console.log("🔍 INCOMING REQUEST:");
  console.log("Method:", req.method);
  console.log("Original URL:", req.originalUrl);
  console.log("Base URL:", req.baseUrl);
  console.log("Path:", req.path);
  console.log("Params:", req.params);
  console.log("========================================\n");
  next();
});

const adminAuthRoutes = require("./routes/adminAuthRoutes");
const driverRoutes = require("./routes/driverRoutes");
const inventoryItemRoutes = require("./routes/inventoryItemRoutes");
const orderRoutes = require("./routes/orderRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const transportSettingsRoutes = require("./routes/transportSettingsRoutes");
const stripeWebhookRoutes = require("./routes/stripeWebhookRoutes");
const profileRoutes = require("./routes/profileRoutes");
const contactRoutes = require("./routes/contactRoutes");
const googleReviewsRoutes = require("./routes/googleReviewsRoutes");
const blogRoutes = require("./routes/blogRoutes");
const chatbotQARoutes = require("./routes/chatbotQARoutes");
const supportTicketRoutes = require("./routes/supportTicketRoutes");
const websiteContentRoutes = require("./routes/websiteContentRoutes");
const chatbotRoutes = require("./routes/chatbotRoutes");
const cors = require("cors");

app.use("/api/stripe", stripeWebhookRoutes);
app.use(express.json());

const corsOptions = {
  origin: "*",
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};
app.use(cors(corsOptions));

app.use((req, res, next) => {
  console.log("🌐 INCOMING REQUEST:", req.method, req.url);
  next();
});

app.use("/api/admin", adminAuthRoutes);

app.use("/api/driver", (req, res, next) => {
  console.log("🚨 ENTERING /api/driver MOUNT POINT");
  console.log("Path after mount:", req.path);
  next();
});
app.use("/api/driver", driverRoutes);
app.use("/api/inventory-item", inventoryItemRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/transport-settings", transportSettingsRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api", googleReviewsRoutes);
app.use("/api/blogs", blogRoutes);
app.use("/api/chatbot-qa", chatbotQARoutes);
app.use("/api/support-tickets", supportTicketRoutes);
app.use("/api/website-content", websiteContentRoutes);
app.use("/api/chatbot", chatbotRoutes);

app.use((req, res) => {
  console.log("⚠️ REQUEST FELL THROUGH ALL ROUTES:", req.originalUrl);
  res.status(404).json({
    success: false,
    message: "Route not found"
  });
});


module.exports = app;

 