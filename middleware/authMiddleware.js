const jwt = require("jsonwebtoken");

const JWT_SECRET = process.env.JWT_SECRET || "meri_secret_key_12345";

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!token) {
    return res.status(401).json({ ok: false, message: "Login token zaroori hai" });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = {
      ...decoded,
      id: decoded.id || decoded._id,
      _id: decoded._id || decoded.id
    };
    next();
  } catch (err) {
    return res.status(401).json({ ok: false, message: "Token expire ya galat hai" });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || String(req.user.role || "").toLowerCase() !== "admin") {
    return res.status(403).json({ ok: false, message: "Sirf admin ko ijazat hai" });
  }
  next();
}

module.exports = { requireAuth, requireAdmin };