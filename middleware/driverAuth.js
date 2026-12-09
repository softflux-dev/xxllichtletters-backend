const jwt = require("jsonwebtoken");
const { errorHelper } = require("../utilities/helpers.js");
const Driver = require("../models/driver.js");

const verifyDriver = async (req, res, next) => {
  const authHeader = req.headers.authorization || req.headers.Authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return errorHelper(res, null, "Unauthorized: No token provided", 401);
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const driver = await Driver.findById(decoded.id).select("id fullName email phoneNumber isActive");

    if (!driver) {
      return errorHelper(res, null, "Unauthorized: Driver not found", 401);
    }

    if (!driver.isActive) {
      return errorHelper(res, null, "Unauthorized: Driver account is deactivated", 401);
    }

    req.user = driver;

    next();
  } catch (error) {
    console.error("JWT Verification Error:", error);
    return errorHelper(res, null, "Unauthorized: Invalid or expired token", 401);
  }
};

module.exports = { verifyDriver };