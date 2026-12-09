const dotenv = require("dotenv"); 
const mongoose = require("mongoose");
const app = require("./app");
const { startScheduledJobs } = require("./utilities/scheduler");

const envFile =
  process.env.NODE_ENV === "staging"
    ? ".env.staging"
    : ".env"; 
dotenv.config({ path: envFile });

const PORT = process.env.PORT || 6000;
const MONGO_URI =
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/licht-letters";

mongoose
  .connect(MONGO_URI)
  .then(() => {
    console.log(
      `✅ Connected to MongoDB successfully: ${mongoose.connection.name}`
    );
    console.log(
      `🌐 Running in NODE_ENV: ${process.env.NODE_ENV || "development"}`
    );

    app.listen(PORT, () => {
      console.log(`🚀 Server running on http://localhost:${PORT}`);
      startScheduledJobs();
    });
  })
  .catch((err) => {
    console.error("❌ Failed to connect to MongoDB:", err.message);
    process.exit(1);
  });
