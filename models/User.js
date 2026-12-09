const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    passwordHash: {
      type: String,
      required: true
    },
    role: {
      type: String,
      enum: ["admin", "customer"],
      default: "customer"
    },
    balance: {
      type: Number,
      default: 0,
      min: 0
    },
    commission: {
      type: Number,
      default: 0,
      min: 0,
      max: 100
    },
    isActive: {
      type: Boolean,
      default: true
    }
  },
  { timestamps: true }
);

userSchema.pre("save", function (next) {
  if (typeof this.userId === "string") {
    this.userId = this.userId.trim();
  }
  if (typeof this.role === "string") {
    this.role = this.role.trim().toLowerCase();
  }
  next();
});

module.exports = mongoose.model("User", userSchema);