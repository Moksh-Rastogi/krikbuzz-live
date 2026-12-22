const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");

const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Not authorized, missing or invalid token format" });
  }

  const token = authHeader.slice("Bearer ".length).trim();

  if (!token) {
    return res.status(401).json({ message: "Not authorized, token is required" });
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    console.error("JWT_SECRET is not configured in environment variables.");
    return res.status(500).json({ message: "Authentication configuration error" });
  }

  try {
    const decoded = jwt.verify(token, jwtSecret);
    if (!decoded || !decoded.id || !mongoose.isValidObjectId(decoded.id)) {
      return res.status(401).json({ message: "Not authorized, invalid token payload" });
    }
    const user = await User.findById(decoded.id).select("-password");

    if (!user) {
      return res.status(401).json({ message: "Not authorized, user no longer exists" });
    }

    req.user = user;
    return next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ message: "Not authorized, token has expired" });
    }
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "NotBeforeError" ||
      error.name === "CastError"
    ) {
      return res.status(401).json({ message: "Not authorized, invalid token" });
    }
    return next(error);
  }
};

const adminOnly = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: "Not authorized" });
  }

  if (req.user.role !== "admin") {
    return res.status(403).json({ message: "Forbidden: admin access required" });
  }

  return next();
};

module.exports = { protect, adminOnly };
