const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { requireAuth, requireAdmin } = require("../middleware/authMiddleware");

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || "meri_secret_key_12345";

const FIXED_ADMIN_EMAILS = [
  "ranawaheed1707@gmail.com",
  "testproject6098@gmail.com"
];

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findUserByIdentifier(identifier, extraFilter = {}) {
  const clean = String(identifier || "").trim();
  return User.findOne({
    userId: { $regex: new RegExp(`^${escapeRegex(clean)}$`, "i") },
    ...extraFilter
  });
}

async function ensureFixedAdmins() {
  const defaults = [
    { userId: "Ranawaheed1707@gmail.com", pass: "Admin@1707" },
    { userId: "testproject6098@gmail.com", pass: "Secret@6098" }
  ];

  for (const acc of defaults) {
    const exists = await findUserByIdentifier(acc.userId);
    if (!exists) {
      const passwordHash = await bcrypt.hash(acc.pass, 10);
      await User.create({
        userId: acc.userId,
        passwordHash,
        role: "admin",
        isActive: true
      });
    } else if (exists.role !== "admin" || exists.isActive === false) {
      exists.role = "admin";
      exists.isActive = true;
      await exists.save();
    }
  }
}

ensureFixedAdmins().catch((err) => {
  console.error("Default admin setup error:", err.message);
});

// Admin Login (Sirf 2 allowed Gmail IDs + Password)
router.post("/admin/login", async (req, res) => {
  try {
    await ensureFixedAdmins();
    const email = String(req.body.userId || req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!FIXED_ADMIN_EMAILS.includes(email)) {
      return res.status(403).json({ ok: false, message: "Yeh Gmail admin login ke liye allow nahi hai" });
    }

    const adminUser = await findUserByIdentifier(email, { role: "admin" });
    if (!adminUser || !adminUser.isActive) {
      return res.status(401).json({ ok: false, message: "Admin account inactive ya mojood nahi" });
    }

    const isMatch = await bcrypt.compare(password, adminUser.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ ok: false, message: "Password galat hai" });
    }

    const token = jwt.sign(
      { id: adminUser._id, userId: adminUser.userId, role: "admin" },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      ok: true,
      token,
      admin: { userId: adminUser.userId, role: adminUser.role }
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Admin Change Password (Gmail fix rahega, sirf password badlega)
router.post("/admin/change-password", requireAuth, requireAdmin, async (req, res) => {
  try {
    const oldPassword = String(req.body.oldPassword || "");
    const newPassword = String(req.body.newPassword || "");

    if (newPassword.length < 4) {
      return res.status(400).json({ ok: false, message: "Naya password kam az kam 4 characters ka ho" });
    }

    const adminUser = await User.findById(req.user.id);
    if (!adminUser) {
      return res.status(404).json({ ok: false, message: "Admin nahi mila" });
    }

    const isMatch = await bcrypt.compare(oldPassword, adminUser.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ ok: false, message: "Purana password galat hai" });
    }

    adminUser.passwordHash = await bcrypt.hash(newPassword, 10);
    await adminUser.save();

    res.json({ ok: true, message: "Admin password change ho gaya" });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Customer Login (Simple ID + Password, koi OTP nahi)
router.post("/customer/login", async (req, res) => {
  try {
    const userId = String(req.body.userId || "").trim();
    const password = String(req.body.password || "");

    if (!userId || !password) {
      return res.status(400).json({ ok: false, message: "ID aur Password dono zaroori hain" });
    }

    const customer = await findUserByIdentifier(userId, { role: "customer" });
    if (!customer) {
      return res.status(401).json({ ok: false, message: "Customer ID galat hai" });
    }

    if (!customer.isActive) {
      return res.status(403).json({ ok: false, message: "Aapki ID is waqt lock/inactive hai" });
    }

    const isMatch = await bcrypt.compare(password, customer.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ ok: false, message: "Password galat hai" });
    }

    const token = jwt.sign(
      { id: customer._id, userId: customer.userId, role: "customer" },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      ok: true,
      token,
      customer: {
        userId: customer.userId,
        balance: customer.balance,
        commission: customer.commission,
        isActive: customer.isActive
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

module.exports = router;