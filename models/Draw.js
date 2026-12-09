const mongoose = require("mongoose");

const pairLimitSchema = new mongoose.Schema(
  {
    first: { type: Number, default: 5000 },
    second: { type: Number, default: 5000 }
  },
  { _id: false }
);

const drawSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },
    drawDate: {
      type: String,
      required: true,
      trim: true
    },
    closingTime: {
      type: String,
      required: true,
      trim: true
    },
    isLocked: {
      type: Boolean,
      default: false
    },
    isActive: {
      type: Boolean,
      default: true
    },
    limits: {
      open: { type: pairLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      akra: { type: pairLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      ring: { type: pairLimitSchema, default: () => ({ first: 5000, second: 5000 }) },
      pc: { type: pairLimitSchema, default: () => ({ first: 5000, second: 5000 }) }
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

drawSchema.pre("save", function (next) {
  if (Array.isArray(this.blockNumbers)) {
    this.blockNumbers = this.blockNumbers.map((n) => String(n).trim()).filter(Boolean);
  }
  if (Array.isArray(this.shortNumbers)) {
    this.shortNumbers = this.shortNumbers.map((n) => String(n).trim()).filter(Boolean);
  }
  if (this.isLocked) {
    this.isActive = false;
  } else if (this.isModified("isLocked") && !this.isModified("isActive")) {
    this.isActive = true;
  } else if (this.isActive === undefined) {
    this.isActive = true;
  }
  next();
});

module.exports = mongoose.model("Draw", drawSchema);