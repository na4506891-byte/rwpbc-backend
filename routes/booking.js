const express = require("express");
const User = require("../models/User");
const Setting = require("../models/Setting");
const Draw = require("../models/Draw");
const Voucher = require("../models/Voucher");
const { requireAuth } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(requireAuth);

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function roundMoney(val) {
  return Number(Number(val || 0).toFixed(2));
}

function detectType(numStr, requestedType) {
  const allowed = ["open", "akra", "ring", "pc"];
  if (requestedType && allowed.includes(String(requestedType).toLowerCase())) {
    return String(requestedType).toLowerCase();
  }
  const len = String(numStr || "").replace(/^\+\+/, "").trim().length;
  if (len === 1) return "open";
  if (len === 2) return "akra";
  if (len === 3) return "ring";
  if (len === 4) return "pc";
  return "akra";
}

function getPalti(numStr) {
  const s = String(numStr || "").trim();
  if (s.length <= 1) return s;
  return s.split("").reverse().join("");
}

function getEffectiveDrawRules(draw, globalSetting) {
  const types = ["open", "akra", "ring", "pc"];
  const dLimits =
    draw && draw.limits && typeof draw.limits.toObject === "function"
      ? draw.limits.toObject()
      : (draw && draw.limits) || {};
  const gLimits =
    globalSetting && globalSetting.limits && typeof globalSetting.limits.toObject === "function"
      ? globalSetting.limits.toObject()
      : (globalSetting && globalSetting.limits) || {};

  const limits = {};
  for (const t of types) {
    const srcD = dLimits[t] || (t === "ring" ? dLimits.tendola : null) || {};
    const srcG = gLimits[t] || (t === "ring" ? gLimits.tendola : null) || {};
    limits[t] = {
      first: Number(srcD.first ?? srcG.first ?? 500),
      second: Number(srcD.second ?? srcG.second ?? 500)
    };
  }

  const blockList =
    Array.isArray(draw && draw.blockNumbers) && draw.blockNumbers.length > 0
      ? draw.blockNumbers
      : (globalSetting && globalSetting.blockNumbers) ||
        (globalSetting && globalSetting.blockedNumbers) ||
        [];
  const shortList =
    Array.isArray(draw && draw.shortNumbers) && draw.shortNumbers.length > 0
      ? draw.shortNumbers
      : (globalSetting && globalSetting.shortNumbers) || [];

  return {
    limits,
    blockNumbers: blockList.map((n) => String(n).trim()).filter(Boolean),
    shortNumbers: shortList.map((n) => String(n).trim()).filter(Boolean)
  };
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

function isDrawOpenForBooking(draw) {
  if (!draw) return false;
  if (draw.isLocked || draw.isActive === false) return false;
  return !isDrawClosedByTime(draw);
}

function findCustomerFilterFromToken(userObj) {
  if (!userObj) return null;
  if (userObj.id || userObj._id) {
    return { _id: userObj.id || userObj._id };
  }
  if (userObj.userId) {
    const clean = String(userObj.userId).trim();
    return { userId: { $regex: new RegExp(`^${escapeRegex(clean)}$`, "i") } };
  }
  return null;
}

router.get("/draws", async (req, res) => {
  try {
    const draws = await Draw.find().sort({ createdAt: -1 });
    let setting = await Setting.findOne();
    if (!setting) setting = await Setting.create({});

    const formatted = draws.map((d) => {
      const rules = getEffectiveDrawRules(d, setting);
      const isOpen = isDrawOpenForBooking(d);
      return {
        ...d.toObject(),
        isActive: isOpen,
        isClosed: !isOpen,
        limits: rules.limits,
        blockNumbers: rules.blockNumbers,
        shortNumbers: rules.shortNumbers
      };
    });

    const lookupFilter = findCustomerFilterFromToken(req.user);
    const freshCustomer = lookupFilter
      ? await User.findOne(lookupFilter).select("-passwordHash")
      : null;

    res.json({ ok: true, draws: formatted, customer: freshCustomer });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.get("/my-vouchers", async (req, res) => {
  try {
    let filter;
    if (req.user.userId) {
      const cleanId = String(req.user.userId).trim();
      filter = { customerId: { $regex: new RegExp(`^${escapeRegex(cleanId)}$`, "i") } };
    } else {
      filter = { _id: req.user.id || req.user._id };
    }

    const vouchers = await Voucher.find(filter).sort({ createdAt: -1 });
    const activeDraws = await Draw.find({}, "_id");
    const validDrawIds = new Set(activeDraws.map((d) => String(d._id)));
    const cleanedVouchers = vouchers.filter((v) => v.drawId && validDrawIds.has(String(v.drawId)));
    const lookupFilter = findCustomerFilterFromToken(req.user);
    const freshCustomer = lookupFilter
      ? await User.findOne(lookupFilter).select("-passwordHash")
      : null;

    res.json({ ok: true, vouchers: cleanedVouchers, customer: freshCustomer });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.post("/submit", async (req, res) => {
  try {
    const drawId = req.body.drawId;
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const includePalti = Boolean(req.body.includePalti);
    const directBillMode = Boolean(req.body.directBillMode);

    if (!drawId || items.length === 0) {
      return res.status(400).json({ ok: false, message: "Draw aur kam az kam ek entry zaroori hai" });
    }

    const draw = await Draw.findById(drawId);
    if (!draw) {
      return res.status(404).json({ ok: false, message: "Draw nahi mila" });
    }
    if (req.body.drawDate && String(req.body.drawDate).trim() !== String(draw.drawDate).trim()) {
      return res.status(400).json({ ok: false, message: "Draw date slot match nahi kar rahi" });
    }
    if (
      req.body.closingTime &&
      String(req.body.closingTime).trim() !== String(draw.closingTime).trim()
    ) {
      return res.status(400).json({ ok: false, message: "Draw closing time slot match nahi kar raha" });
    }
    if (!isDrawOpenForBooking(draw)) {
      return res.status(400).json({
        ok: false,
        message: "Is draw ki date/time khatam ho chuki hai ya draw band hai, ab game nahi lag sakti"
      });
    }

    const lookupFilter = findCustomerFilterFromToken(req.user);
    const customer = lookupFilter ? await User.findOne(lookupFilter) : null;
    if (!customer || !customer.isActive) {
      return res.status(403).json({ ok: false, message: "Customer account inactive ya nahi mila" });
    }

    let setting = await Setting.findOne();
    if (!setting) {
      setting = await Setting.create({});
    }

    const rules = getEffectiveDrawRules(draw, setting);
    const blockedSet = new Set(rules.blockNumbers);
    const shortSet = new Set(rules.shortNumbers);

    const existingVouchers = await Voucher.find({ drawId: draw._id });
    const existingBookedMap = new Map();
    for (const v of existingVouchers) {
      for (const row of v.voucherItems || []) {
        const key = `${row.type}:${row.number}`;
        const prev = existingBookedMap.get(key) || { first: 0, second: 0 };
        prev.first += Number(row.first || 0);
        prev.second += Number(row.second || 0);
        existingBookedMap.set(key, prev);
      }
    }

    const expandedEntries = [];
    for (const raw of items) {
      const num = String(raw.number || raw.digits || "").trim();
      if (!num) continue;
      const type = detectType(num, raw.type);
      const firstAmt = Math.max(0, Number(raw.first || 0));
      const secondAmt = Math.max(0, Number(raw.second || 0));

      if (firstAmt > 0 || secondAmt > 0) {
        expandedEntries.push({ number: num, type, first: firstAmt, second: secondAmt });
      }

      if (includePalti) {
        const paltiNum = getPalti(num);
        if (paltiNum !== num) {
          const pFirst = raw.paltiFirst !== undefined ? Math.max(0, Number(raw.paltiFirst)) : firstAmt;
          const pSecond = raw.paltiSecond !== undefined ? Math.max(0, Number(raw.paltiSecond)) : secondAmt;
          if (pFirst > 0 || pSecond > 0) {
            expandedEntries.push({ number: paltiNum, type, first: pFirst, second: pSecond });
          }
        }
      }
    }

    if (expandedEntries.length === 0) {
      return res.status(400).json({ ok: false, message: "Valid numbers aur amount darj karein" });
    }

    const voucherItems = [];
    const redBoxItems = [];

    for (const entry of expandedEntries) {
      if (directBillMode) {
        voucherItems.push({
          number: entry.number,
          digits: entry.number,
          type: entry.type,
          first: entry.first,
          second: entry.second
        });
        continue;
      }

      const limitObj = (rules.limits && rules.limits[entry.type]) || { first: 0, second: 0 };
      const maxFirst = Math.max(0, Number(limitObj.first ?? 0));
      const maxSecond = Math.max(0, Number(limitObj.second ?? 0));

      const mapKey = `${entry.type}:${entry.number}`;
      const used = existingBookedMap.get(mapKey) || { first: 0, second: 0 };

      let vFirst = 0;
      let vSecond = 0;
      let rFirst = 0;
      let rSecond = 0;
      const reasons = [];

      const isBlocked = blockedSet.has(entry.number);
      const isShort = shortSet.has(entry.number);

      if (isBlocked) {
        rFirst = entry.first;
        rSecond = entry.second;
        reasons.push("Blocked Number");
      } else {
        if (entry.first > 0) {
          if (isShort) {
            rFirst = entry.first;
            reasons.push("Short Number");
          } else {
            const availFirst = Math.max(0, maxFirst - used.first);
            vFirst = Math.min(entry.first, availFirst);
            rFirst = Math.max(0, entry.first - vFirst);
            if (rFirst > 0) reasons.push("1st Limit Exceeded");
            used.first += vFirst;
          }
        }

        if (entry.second > 0) {
          if (isShort) {
            rSecond = entry.second;
            if (!reasons.includes("Short Number")) reasons.push("Short Number");
          } else {
            const availSecond = Math.max(0, maxSecond - used.second);
            vSecond = Math.min(entry.second, availSecond);
            rSecond = Math.max(0, entry.second - vSecond);
            if (rSecond > 0 && !reasons.includes("2nd Limit Exceeded")) reasons.push("2nd Limit Exceeded");
            used.second += vSecond;
          }
        }
      }

      existingBookedMap.set(mapKey, used);

      if (vFirst > 0 || vSecond > 0) {
        voucherItems.push({
          number: entry.number,
          digits: entry.number,
          type: entry.type,
          first: vFirst,
          second: vSecond
        });
      }

      if (rFirst > 0 || rSecond > 0) {
        redBoxItems.push({
          number: entry.number,
          digits: entry.number,
          type: entry.type,
          first: rFirst,
          second: rSecond,
          reason: reasons.join(", ") || "Red Box"
        });
      }
    }

    const totalFirst = voucherItems.reduce((sum, x) => sum + Number(x.first || 0), 0);
    const totalSecond = voucherItems.reduce((sum, x) => sum + Number(x.second || 0), 0);
    const voucherTotal = roundMoney(totalFirst + totalSecond);
    const redBoxTotal = roundMoney(
      redBoxItems.reduce((sum, x) => sum + Number(x.first || 0) + Number(x.second || 0), 0)
    );
    const totalAmount = voucherTotal;
    const commissionPercent = Math.max(0, Number(customer.commission || 0));
    const commissionAmount = roundMoney((voucherTotal * commissionPercent) / 100);
    const netAmount = roundMoney(Math.max(0, voucherTotal - commissionAmount));

    const isAdmin = String(req.user.role || "").toLowerCase() === "admin";
    let updatedCustomer = customer;

    if (!isAdmin) {
      updatedCustomer = await User.findOneAndUpdate(
        {
          _id: customer._id,
          isActive: true,
          balance: { $gte: voucherTotal }
        },
        {
          $inc: { balance: -voucherTotal }
        },
        {
          new: true,
          projection: "-passwordHash"
        }
      );

      if (!updatedCustomer) {
        const fresh = await User.findById(customer._id).select("balance");
        const currentBal = Number(fresh?.balance || 0);
        return res.status(400).json({
          ok: false,
          message: `Balance khatam ya kam hai. Zaroori: Rs.${voucherTotal}, Mojood: Rs.${currentBal}. Admin se balance lein.`
        });
      }
    }

    let savedVoucher;
    try {
      savedVoucher = await Voucher.create({
        customerId: updatedCustomer.userId,
        customerUserId: updatedCustomer.userId,
        drawId: draw._id,
        drawName: draw.name,
        drawDate: draw.drawDate,
        closingTime: draw.closingTime,
        voucherItems,
        redBoxItems,
        totalFirst,
        totalSecond,
        voucherTotal,
        redBoxTotal,
        totalAmount,
        grossAmount: voucherTotal,
        commissionPercent,
        commissionAmount,
        netAmount
      });
    } catch (createErr) {
      if (!isAdmin) {
        await User.findByIdAndUpdate(updatedCustomer._id, {
          $inc: { balance: voucherTotal }
        });
      }
      throw createErr;
    }

    const finalCustomer = await User.findById(updatedCustomer._id).select("-passwordHash");

    res.json({
      ok: true,
      voucher: savedVoucher,
      billing: {
        grossSale: voucherTotal,
        commissionPercent,
        commissionAmount,
        netPayable: netAmount
      },
      customer: finalCustomer
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

router.delete("/vouchers/:id", async (req, res) => {
  try {
    const voucherId = req.params.id;
    const voucher = await Voucher.findById(voucherId);
    if (!voucher) {
      return res.status(404).json({ ok: false, message: "Voucher nahi mila" });
    }

    const isAdmin = String(req.user.role || "").toLowerCase() === "admin";
    const isOwner =
      String(voucher.customerId || "").trim().toLowerCase() ===
      String(req.user.userId || "").trim().toLowerCase();

    if (!isAdmin && !isOwner) {
      return res.status(403).json({ ok: false, message: "Aap sirf apna voucher delete kar sakte hain" });
    }

    const draw = await Draw.findById(voucher.drawId);
    if (draw && !isDrawOpenForBooking(draw)) {
      return res.status(400).json({
        ok: false,
        message: "Draw ki date/time khatam ho chuki hai, ab voucher delete nahi ho sakta"
      });
    }

    const deletedVoucher = await Voucher.findOneAndDelete({ _id: voucherId });
    if (!deletedVoucher) {
      return res.status(404).json({ ok: false, message: "Voucher pehle hi delete ho chuka hai" });
    }

    const refundAmount = Number(deletedVoucher.voucherTotal ?? deletedVoucher.totalAmount ?? 0);
    let updatedCustomer = null;

    if (refundAmount > 0 && deletedVoucher.customerId) {
      const cleanCust = String(deletedVoucher.customerId).trim();
      updatedCustomer = await User.findOneAndUpdate(
        { userId: { $regex: new RegExp(`^${escapeRegex(cleanCust)}$`, "i") } },
        { $inc: { balance: refundAmount } },
        { new: true, projection: "-passwordHash" }
      );
    }

    if (!updatedCustomer) {
      updatedCustomer = await User.findById(req.user.id || req.user._id).select("-passwordHash");
    }

    res.json({
      ok: true,
      message: `Voucher delete ho gaya aur Rs.${refundAmount} balance wapas aa gaya.`,
      refundAmount,
      customer: updatedCustomer
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

module.exports = router;