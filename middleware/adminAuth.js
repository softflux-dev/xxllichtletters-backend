const jwt = require("jsonwebtoken");
const { errorHelper } = require("../utilities/helpers.js");
const Admin = require("../models/admin.js");

const verifyAdmin = async (req, res, next) => {
  const authHeader = req.headers.authorization || req.headers.Authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return errorHelper(res, null, "Unauthorized: No token provided", 401);
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const admin = await Admin.findById(decoded.id).select("id username email");

    if (!admin) {
      return errorHelper(res, null, "Unauthorized: Admin not found", 401);
    }

    req.user = admin;

    next();
  } catch (error) {
    console.error("JWT Verification Error:", error);
    return errorHelper(res, null, "Unauthorized: Invalid or expired token", 401);
  }
};

const optionalAdmin = async (req, res, next) => {
  const authHeader = req.headers.authorization || req.headers.Authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next();
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const admin = await Admin.findById(decoded.id).select("id username email");
    if (admin) {
      req.user = admin;
    }
  } catch (error) {
    // Invalid/expired token — proceed as unauthenticated public request
  }

  next();
};

module.exports = { verifyAdmin, verifyAdminToken: verifyAdmin, optionalAdmin };
