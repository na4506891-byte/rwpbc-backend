const mongoose = require("mongoose");

const gameLimitSchema = new mongoose.Schema(
  {
    first: { type: Number, default: 5000, min: 0 },
    second: { type: Number, default: 5000, min: 0 }
  },
  { _id: false }
);

const settingSchema = new mongoose.Schema(
  {
    drawId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Draw",
      default: null,
      index: true
    },
    key: {
      type: String,
      default: "global_config",
      trim: true
    },
    limits: {
      open: { type: gameLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      akra: { type: gameLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      tendola: { type: gameLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      ring: { type: gameLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      pc: { type: gameLimitSchema, default: () => ({ first: 5000, second: 5000 }) }
    },
    blockNumbers: {
      type: [String],
      default: []
    },
    shortNumbers: {
      type: [String],
      default: []
    }
  },
  { timestamps: true }
);

settingSchema.pre("save", function (next) {
  if (Array.isArray(this.blockNumbers)) {
    this.blockNumbers = this.blockNumbers.map((n) => String(n).trim()).filter(Boolean);
  }
  if (Array.isArray(this.shortNumbers)) {
    this.shortNumbers = this.shortNumbers.map((n) => String(n).trim()).filter(Boolean);
  }
  next();
});

module.exports = mongoose.model("Setting", settingSchema);