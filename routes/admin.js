const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Setting = require("../models/Setting");
const Draw = require("../models/Draw");
const Voucher = require("../models/Voucher");
const { requireAuth, requireAdmin } = require("../middleware/authMiddleware");

const router = express.Router();

// Sab routes ke liye Admin login zaroori
router.use(requireAuth, requireAdmin);

const DEFAULT_LIMITS = {
  open: { first: 500, second: 500 },
  akra: { first: 200, second: 200 },
  ring: { first: 100, second: 100 },
  pc: { first: 50, second: 50 }
};

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeNumberList(arr) {
  if (!Array.isArray(arr)) return null;
  return arr.map((n) => String(n).trim()).filter(Boolean);
}

function normalizeLimits(rawLimits) {
  const types = ["open", "akra", "ring", "pc"];
  const srcRoot =
    rawLimits && typeof rawLimits.toObject === "function"
      ? rawLimits.toObject()
      : rawLimits || {};
  const out = {};
  for (const t of types) {
    const src = srcRoot[t] || (t === "ring" ? srcRoot.tendola : null) || {};
    const fVal = Number(src.first);
    const sVal = Number(src.second);
    out[t] = {
      first: Number.isFinite(fVal) && fVal >= 0 ? fVal : DEFAULT_LIMITS[t].first,
      second: Number.isFinite(sVal) && sVal >= 0 ? sVal : DEFAULT_LIMITS[t].second
    };
  }
  return out;
}

function mergeIncomingLimits(baseLimits, incomingLimits) {
  const merged = normalizeLimits(baseLimits);
  if (!incomingLimits || typeof incomingLimits !== "object") {
    return { ...merged, tendola: { ...merged.ring } };
  }
  for (const t of ["open", "akra", "ring", "pc"]) {
    const src = incomingLimits[t] || (t === "ring" ? incomingLimits.tendola : null);
    if (src && typeof src === "object") {
      if (src.first !== undefined && src.first !== "") {
        const v = Number(src.first);
        if (Number.isFinite(v) && v >= 0) merged[t].first = v;
      }
      if (src.second !== undefined && src.second !== "") {
        const v = Number(src.second);
        if (Number.isFinite(v) && v >= 0) merged[t].second = v;
      }
    }
  }
  return { ...merged, tendola: { ...merged.ring } };
}

function isDrawClosedByTime(draw) {
  if (!draw || !draw.drawDate || !draw.closingTime) return false;
  const datePart = String(draw.drawDate).trim();
  const timePart = String(draw.closingTime).trim();

  const mDate = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!mDate) return false;

  let hours = 0;
  let minutes = 0;
  const m12 = timePart.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const m24 = timePart.match(/^(\d{1,2}):(\d{2})$/);

  if (m12) {
    hours = parseInt(m12[1], 10);
    minutes = parseInt(m12[2], 10);
    const mer = m12[3].toUpperCase();
    if (mer === "PM" && hours !== 12) hours += 12;
    if (mer === "AM" && hours === 12) hours = 0;
  } else if (m24) {
    hours = parseInt(m24[1], 10);
    minutes = parseInt(m24[2], 10);
  } else {
    return false;
  }

  const closingDt = new Date(
    Number(mDate[1]),
    Number(mDate[2]) - 1,
    Number(mDate[3]),
    hours,
    minutes,
    0,
    0
  );
  return Date.now() >= closingDt.getTime();
}

function formatDrawForAdmin(draw) {
  const closedByTime = isDrawClosedByTime(draw);
  const isLocked = Boolean(draw.isLocked);
  return {
    ...draw.toObject(),
    isLocked,
    isClosedByTime: closedByTime,
    isActive: !isLocked && !closedByTime
  };
}

async function getOrCreateSetting() {
  let setting = await Setting.findOne();
  if (!setting) {
    setting = await Setting.create({
      limits: {
        ...DEFAULT_LIMITS,
        tendola: { ...DEFAULT_LIMITS.ring }
      },
      blockNumbers: [],
      shortNumbers: []
    });
  }
  return setting;
}

// 1. Nayi Customer ID banana
router.post("/customers", async (req, res) => {
  try {
    const userId = String(req.body.userId || "").trim();
    const password = String(req.body.password || "");
    const balance = Math.max(0, Number(req.body.balance ?? 0));
    const commission = Number(req.body.commission ?? 0);
    const isActive = req.body.isActive !== undefined ? Boolean(req.body.isActive) : true;

    if (!userId || !password) {
      return res.status(400).json({ ok: false, message: "Customer ID aur Password zaroori hain" });
    }

    const exists = await User.findOne({
      userId: { $regex: new RegExp(`^${escapeRegex(userId)}$`, "i") }
    });
    if (exists) {
      return res.status(400).json({ ok: false, message: "Yeh ID pehle se mojood hai" });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const customer = await User.create({
      userId,
      passwordHash,
      role: "customer",
      balance,
      commission,
      isActive
    });

    res.json({
      ok: true,
      customer: {
        id: customer._id,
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

// 2. Sab Customers ki list dekhna
router.get("/customers", async (req, res) => {
  try {
    const customers = await User.find({ role: "customer" })
      .select("-passwordHash")
      .sort({ createdAt: -1 });
    res.json({ ok: true, customers });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 3. Customer ka balance add/deduct karna
router.post("/customers/:userId/balance", async (req, res) => {
  try {
    const rawUserId = String(req.params.userId || "").trim();
    const customer = await User.findOne({
      userId: { $regex: new RegExp(`^${escapeRegex(rawUserId)}$`, "i") },
      role: "customer"
    });
    if (!customer) {
      return res.status(404).json({ ok: false, message: "Customer nahi mila" });
    }

    const amount = Number(req.body.amount || 0);
    const type = String(req.body.type || "add");
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ ok: false, message: "Durust rakam likhein" });
    }

    if (type === "deduct") {
      customer.balance = Math.max(0, Number(customer.balance || 0) - amount);
    } else {
      customer.balance = Number(customer.balance || 0) + amount;
    }

    await customer.save();
    res.json({ ok: true, balance: customer.balance });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 4. Customer ka balance, commission, status ya password update karna
router.put("/customers/:identifier", async (req, res) => {
  try {
    const identifier = String(req.params.identifier || "").trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    const customer = await User.findOne(
      isObjectId
        ? { _id: identifier, role: "customer" }
        : { userId: { $regex: new RegExp(`^${escapeRegex(identifier)}$`, "i") }, role: "customer" }
    );
    if (!customer) {
      return res.status(404).json({ ok: false, message: "Customer nahi mila" });
    }

    if (req.body.balance !== undefined) customer.balance = Math.max(0, Number(req.body.balance));
    if (req.body.commission !== undefined) customer.commission = Number(req.body.commission);
    if (req.body.isActive !== undefined) customer.isActive = Boolean(req.body.isActive);
    if (req.body.password) {
      customer.passwordHash = await bcrypt.hash(String(req.body.password), 10);
    }

    await customer.save();
    res.json({
      ok: true,
      customer: {
        id: customer._id,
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

// 5. Customer delete karna
router.delete("/customers/:identifier", async (req, res) => {
  try {
    const identifier = String(req.params.identifier || "").trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    const deleted = await User.findOneAndDelete(
      isObjectId
        ? { _id: identifier, role: "customer" }
        : { userId: { $regex: new RegExp(`^${escapeRegex(identifier)}$`, "i") }, role: "customer" }
    );
    if (!deleted) {
      return res.status(404).json({ ok: false, message: "Customer nahi mila" });
    }
    res.json({ ok: true, message: "Customer delete ho gaya" });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 6. Settings (Draw-specific ya Global: Block/Short numbers + 1st/2nd limits) dekhna
router.get("/settings", async (req, res) => {
  try {
    const drawId = String(req.query.drawId || "").trim();
    if (drawId) {
      const draw = await Draw.findById(drawId);
      if (!draw) {
        return res.status(404).json({ ok: false, message: "Draw nahi mila" });
      }
      const limits = normalizeLimits(draw.limits);
      return res.json({
        ok: true,
        drawId: draw._id,
        drawName: draw.name,
        settings: {
          limits,
          blockNumbers: draw.blockNumbers || [],
          shortNumbers: draw.shortNumbers || []
        }
      });
    }

    const setting = await getOrCreateSetting();
    const limits = normalizeLimits(setting.limits);
    res.json({
      ok: true,
      setting,
      settings: {
        limits,
        blockNumbers: setting.blockNumbers || [],
        shortNumbers: setting.shortNumbers || []
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 7. Settings update karna
router.put("/settings", async (req, res) => {
  try {
    const drawId = String(req.body.drawId || req.query.drawId || "").trim();
    const incomingBlocks = Array.isArray(req.body.blockNumbers)
      ? req.body.blockNumbers
      : Array.isArray(req.body.blockedNumbers)
      ? req.body.blockedNumbers
      : null;

    const cleanedBlocks = normalizeNumberList(incomingBlocks);
    const cleanedShorts = normalizeNumberList(req.body.shortNumbers);

    if (drawId) {
      const draw = await Draw.findById(drawId);
      if (!draw) {
        return res.status(404).json({ ok: false, message: "Draw nahi mila" });
      }

      if (cleanedBlocks !== null) draw.blockNumbers = cleanedBlocks;
      if (cleanedShorts !== null) draw.shortNumbers = cleanedShorts;
      if (req.body.limits) {
        draw.limits = mergeIncomingLimits(draw.limits, req.body.limits);
        draw.markModified("limits");
      }

      await draw.save();
      return res.json({
        ok: true,
        drawId: draw._id,
        settings: {
          limits: normalizeLimits(draw.limits),
          blockNumbers: draw.blockNumbers || [],
          shortNumbers: draw.shortNumbers || []
        }
      });
    }

    const setting = await getOrCreateSetting();
    if (cleanedBlocks !== null) setting.blockNumbers = cleanedBlocks;
    if (cleanedShorts !== null) setting.shortNumbers = cleanedShorts;
    if (req.body.limits) {
      setting.limits = mergeIncomingLimits(setting.limits, req.body.limits);
      setting.markModified("limits");
    }

    await setting.save();
    res.json({
      ok: true,
      setting,
      settings: {
        limits: normalizeLimits(setting.limits),
        blockNumbers: setting.blockNumbers || [],
        shortNumbers: setting.shortNumbers || []
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 8. Naya Draw banana
router.post("/draws", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const drawDate = String(req.body.drawDate || "").trim();
    const closingTime = String(req.body.closingTime || "").trim();

    if (!name || !drawDate || !closingTime) {
      return res.status(400).json({ ok: false, message: "Draw name, date aur closing time zaroori hain" });
    }

    const draw = await Draw.create({
      name,
      drawDate,
      closingTime,
      isLocked: false,
      limits: normalizeLimits(DEFAULT_LIMITS),
      blockNumbers: [],
      shortNumbers: []
    });

    res.json({
      ok: true,
      draw: formatDrawForAdmin(draw)
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 9. Sab Draws dekhna
router.get("/draws", async (req, res) => {
  try {
    const draws = await Draw.find().sort({ createdAt: -1 });
    const formatted = draws.map((d) => formatDrawForAdmin(d));
    res.json({ ok: true, draws: formatted });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 10. Draw update / band ya chalu karna
router.put("/draws/:id", async (req, res) => {
  try {
    const draw = await Draw.findById(req.params.id);
    if (!draw) {
      return res.status(404).json({ ok: false, message: "Draw nahi mila" });
    }

    if (req.body.name !== undefined) draw.name = String(req.body.name).trim();
    if (req.body.drawDate !== undefined) draw.drawDate = String(req.body.drawDate).trim();
    if (req.body.closingTime !== undefined) draw.closingTime = String(req.body.closingTime).trim();
    if (req.body.isActive !== undefined) draw.isLocked = !Boolean(req.body.isActive);
    if (req.body.isLocked !== undefined) draw.isLocked = Boolean(req.body.isLocked);

    await draw.save();
    res.json({
      ok: true,
      draw: formatDrawForAdmin(draw)
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 11. Draw delete karna
router.delete("/draws/:id", async (req, res) => {
  try {
    const deleted = await Draw.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, message: "Draw nahi mila" });
    }
    res.json({ ok: true, message: "Draw delete ho gaya" });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 12. Sab Vouchers aur Red Box entries dekhna
router.get("/vouchers", async (req, res) => {
  try {
    const filter = {};
    if (req.query.drawId) filter.drawId = String(req.query.drawId).trim();
    if (req.query.customerId) {
      const cust = String(req.query.customerId).trim();
      filter.customerId = { $regex: new RegExp(`^${escapeRegex(cust)}$`, "i") };
    }

    const vouchers = await Voucher.find(filter).sort({ createdAt: -1 });
    res.json({ ok: true, vouchers });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// 13. Voucher Hide / Unhide toggle karna
router.patch("/vouchers/:id/visibility", async (req, res) => {
  try {
    const voucher = await Voucher.findById(req.params.id);
    if (!voucher) {
      return res.status(404).json({ ok: false, message: "Voucher nahi mila" });
    }

    if (req.body.isHidden !== undefined) {
      voucher.isHidden = Boolean(req.body.isHidden);
    } else if (req.body.hidden !== undefined) {
      voucher.isHidden = Boolean(req.body.hidden);
    } else {
      voucher.isHidden = !Boolean(voucher.isHidden);
    }

    await voucher.save();
    res.json({ ok: true, voucher });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

module.exports = router;