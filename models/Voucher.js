const mongoose = require("mongoose");

const itemSchema = new mongoose.Schema(
  {
    number: { type: String, required: true, trim: true },
    digits: { type: String, default: "", trim: true },
    type: { type: String, default: "akra", trim: true },
    first: { type: Number, default: 0, min: 0 },
    second: { type: Number, default: 0, min: 0 },
    reason: { type: String, default: "", trim: true }
  },
  { _id: false }
);

const voucherSchema = new mongoose.Schema(
  {
    voucherNo: {
      type: String,
      unique: true,
      sparse: true,
      default: () =>
        `VCH-${Date.now().toString(36).toUpperCase()}-${Math.random()
          .toString(36)
          .slice(2, 6)
          .toUpperCase()}`
    },
    customerId: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    customerUserId: {
      type: String,
      default: "",
      trim: true
    },
    drawId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Draw",
      required: true,
      index: true
    },
    drawName: {
      type: String,
      required: true,
      trim: true
    },
    drawDate: {
      type: String,
      default: "",
      trim: true
    },
    closingTime: {
      type: String,
      default: "",
      trim: true
    },
    isHidden: {
      type: Boolean,
      default: false,
      index: true
    },
    voucherItems: {
      type: [itemSchema],
      default: []
    },
    redBoxItems: {
      type: [itemSchema],
      default: []
    },
    voucherTotal: { type: Number, default: 0 },
    redBoxTotal: { type: Number, default: 0 },
    totalAmount: { type: Number, default: 0 },
    totalFirst: { type: Number, default: 0 },
    totalSecond: { type: Number, default: 0 },
    grossAmount: { type: Number, default: 0 },
    commissionPercent: { type: Number, default: 0, min: 0 },
    commissionAmount: { type: Number, default: 0 },
    netAmount: { type: Number, default: 0 }
  },
  { timestamps: true }
);

voucherSchema.pre("save", function (next) {
  if (!this.voucherNo) {
    this.voucherNo = `VCH-${Date.now().toString(36).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;
  }
  if (!this.customerUserId && this.customerId) {
    this.customerUserId = this.customerId;
  }
  if (!this.customerId && this.customerUserId) {
    this.customerId = this.customerUserId;
  }
  if (!this.drawDate && this.createdAt) {
    this.drawDate = new Date(this.createdAt).toISOString().slice(0, 10);
  }
  this.isHidden = Boolean(this.isHidden);

  const vItems = Array.isArray(this.voucherItems) ? this.voucherItems : [];
  const rItems = Array.isArray(this.redBoxItems) ? this.redBoxItems : [];

  vItems.forEach((it) => {
    const val = String(it.number || it.digits || "").trim();
    it.number = val;
    it.digits = val;
    it.first = Math.max(0, Number(it.first || 0));
    it.second = Math.max(0, Number(it.second || 0));
  });

  rItems.forEach((it) => {
    const val = String(it.number || it.digits || "").trim();
    it.number = val;
    it.digits = val;
    it.first = Math.max(0, Number(it.first || 0));
    it.second = Math.max(0, Number(it.second || 0));
  });

  const sumFirst = vItems.reduce((s, x) => s + Number(x.first || 0), 0);
  const sumSecond = vItems.reduce((s, x) => s + Number(x.second || 0), 0);
  const validSum = sumFirst + sumSecond;
  const redSum = rItems.reduce((s, x) => s + Number(x.first || 0) + Number(x.second || 0), 0);
  const commPct = Math.max(0, Number(this.commissionPercent || 0));
  const commAmt = (validSum * commPct) / 100;

  this.commissionPercent = commPct;
  this.totalFirst = sumFirst;
  this.totalSecond = sumSecond;
  this.voucherTotal = validSum;
  this.redBoxTotal = redSum;
  this.totalAmount = validSum;
  this.grossAmount = validSum;
  this.commissionAmount = commAmt;
  this.netAmount = validSum - commAmt;

  next();
});

module.exports = mongoose.model("Voucher", voucherSchema);