require("dotenv").config();
const path = require("path");
const fs = require("fs");
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const bookingRoutes = require("./routes/booking");

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

const frontendDir = path.join(__dirname, "../frontend");
const adminHtmlPath = path.join(frontendDir, "admin.html");
const indexHtmlPath = path.join(frontendDir, "index.html");

if (fs.existsSync(frontendDir)) {
  app.use(express.static(frontendDir));
}

app.get("/admin", (req, res) => {
  if (fs.existsSync(adminHtmlPath)) {
    return res.sendFile(adminHtmlPath);
  }
  return res.status(404).json({ ok: false, message: "frontend/admin.html nahi mila" });
});

app.get("/", (req, res) => {
  if (fs.existsSync(indexHtmlPath)) {
    return res.sendFile(indexHtmlPath);
  }
  return res.json({ ok: true, message: "Backend server chal raha hai" });
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/booking", bookingRoutes);

app.use("/api", (req, res) => {
  return res.status(404).json({ ok: false, message: "API route nahi mila" });
});

if (!MONGO_URI) {
  console.error("MONGO_URI .env file mein nahi mila");
  process.exit(1);
}

mongoose
  .connect(MONGO_URI)
  .then(() => {
    console.log("MongoDB Atlas connect ho gaya");
    app.listen(PORT, () => {
      console.log(`Server port ${PORT} par chal raha hai`);
    });
  })
  .catch((err) => {
    console.error("MongoDB connection error:", err.message);
    process.exit(1);
  });