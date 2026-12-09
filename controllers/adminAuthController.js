const bcrypt = require("bcryptjs");
const Admin = require("../models/admin");
const AdminSettings = require("../models/adminSettings");
const Driver = require("../models/driver");
const crypto = require("crypto");
const {
  successHelper,
  errorHelper,
  hashPassword,
  signToken,
  generateOtp,
  hashOtp,
} = require("../utilities/helpers");
const { sendEmail } = require("../utilities/email");
const { renderEmailTemplate } = require("../utilities/renderEmailTemplate");

const registerAdmin = async (req, res) => {
  const { email, password, fullName } = req.body;
  
  if (!email || !password || !fullName)
    return errorHelper(res, null, "E-mail, wachtwoord en beheerdersnaam zijn vereist!", 400);

  try {
    const existing = await Admin.findOne({ email });
    if (existing)
      return errorHelper(
        res,
        null,
        "Beheerder met dit e-mailadres bestaat al",
        400
      );

    const hashedPassword = await hashPassword(password);

    const admin = await Admin.create({
      email,
      password: hashedPassword,
      fullName: fullName,
    });

    await AdminSettings.create({
      adminId: admin._id,
      emailPreferences: {
        pickupReminderEmail: true,
        overduePickupAlert: true,
        newOrderReceived: true,
      },
    });

    return successHelper(
      res,
      { id: admin._id, email: admin.email },
      "Admin succesvol aangemaakt",
      201
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beheerder registreren mislukt", 500);
  }
};

const verifyOtp = async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp)
    return errorHelper(res, null, "E-mail en OTP zijn vereist", 400);

  try {
    const admin = await Admin.findOne({ email });
    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    if (new Date() > admin.otpExpiresAt)
      return errorHelper(res, null, "OTP is verlopen", 400);

    const inputHashedOtp = await hashOtp(otp.toString());
    console.log("Input Hashed OTP:", inputHashedOtp);
    console.log("Stored Hashed OTP:", admin.otp);
    if (inputHashedOtp !== admin.otp)
      return errorHelper(res, null, "Ongeldige OTP", 400);

    admin.otp = null;
    admin.otpExpiresAt = null;
    await admin.save();

    const token = signToken({ id: admin._id, email: admin.email });

    return successHelper(
      res,
      {
        token,
        admin: {
          id: admin._id,
          fullName: admin.fullName || null,
          email: admin.email,
        },
      },
      "OTP succesvol geverifieerd!",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "OTP verifiëren mislukt", 500);
  }
};

const unifiedLogin = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return errorHelper(res, null, "E-mail en wachtwoord zijn vereist", 400);
  }

  try {
    let user;
    let role;
    
    if (email === "blogs@gmail.com") {
      user = await Admin.findOne({ email, role: "seo" });
      role = "seo";

      if (!user) {
        return errorHelper(res, null, "Ongeldig e-mailadres of wachtwoord", 400);
      }
    }
    else if (email === "info@xxllichtletters.nl" || email === "nomanalamty@gmail.com") {
      user = await Admin.findOne({ email });
      role = "admin";

      if (!user) {
        return errorHelper(res, null, "Ongeldig e-mailadres of wachtwoord", 400);
      }
    } else {
      user = await Driver.findOne({ email });
      role = "driver";

      if (!user) {
        return errorHelper(res, null, "Ongeldig e-mailadres of wachtwoord", 400);
      }

      if (!user.isActive) {
        return errorHelper(res, null, "Chauffeursaccount is gedeactiveerd", 403);
      }
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return errorHelper(res, null, "Ongeldig e-mailadres of wachtwoord", 400);
    }

    const token = signToken({
      id: user._id,
      email: user.email,
      role: role,
    });

    if (role === "admin" || role === "seo") {
      return successHelper(
        res,
        {
          token,
          user: {
            id: user._id,
            fullName: user.fullName || null,
            email: user.email,
            profilePicture: user.profilePicture || null,
            role: role,
          },
        },
        "Inloggen succesvol",
        200
      );
    } else {
      return successHelper(
        res,
        {
          token,
          user: {
            id: user._id,
            fullName: user.fullName || null,
            email: user.email,
            phoneNumber: user.phoneNumber,
            isActive: user.isActive,
            role: role,
          },
        },
        "Inloggen succesvol",
        200
      );
    }
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Inloggen mislukt", 500);
  }
};

const getAllAdmins = async (req, res) => {
  try {
    const admins = await Admin.find().select("-password -otp -otpExpiresAt");
    if (!admins || admins.length === 0)
      return errorHelper(res, null, "Geen beheerders gevonden", 404);

    return successHelper(res, admins, "Beheerders succesvol opgehaald", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beheerders ophalen mislukt", 500);
  }
};

const updateAdmin = async (req, res) => {
  const adminId = req.user.id;
  const { fullName, profilePicture, phoneNumber } = req.body;

  try {
    const updates = {};
    if (fullName) updates.fullName = fullName;
    if (profilePicture) updates.profilePicture = profilePicture;
    if (phoneNumber) updates.phoneNumber = phoneNumber;

    const admin = await Admin.findByIdAndUpdate(adminId, updates, {
      new: true,
    }).select("id fullName email profilePicture phoneNumber");

    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    return successHelper(
      res,
      { admin },
      "Beheerderprofiel succesvol bijgewerkt",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beheerder bijwerken mislukt", 500);
  }
};

const deleteAdmin = async (req, res) => {
  const adminId = req.user.id;

  try {
    const admin = await Admin.findByIdAndDelete(adminId);
    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    return successHelper(res, admin, "Beheerder succesvol verwijderd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beheerder verwijderen mislukt", 500);
  }
};

const getAdminById = async (req, res) => {
  const { id } = req.params;
  try {
    const admin = await Admin.findById(id).select(
      "-password -otp -otpExpiresAt"
    );
    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    return successHelper(res, admin, "Beheerder succesvol opgehaald", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beheerder ophalen mislukt", 500);
  }
};

const forgotPassword = async (req, res) => {
  const { email } = req.body;
  if (!email) return errorHelper(res, null, "E-mail is vereist", 400);

  try {
    const admin = await Admin.findOne({ email });
    if (!admin)
      return errorHelper(
        res,
        null,
        "Beheerder met dit e-mailadres bestaat niet",
        404
      );

    const otp = generateOtp();
    const hashedOtp = await hashOtp(otp);
    const otpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    admin.otp = hashedOtp;
    admin.otpExpiresAt = otpExpiresAt;
    await admin.save();

    const emailHTML = await renderEmailTemplate("passwordReset.ejs", {
      fullName: admin.fullName || "Beheerder",
      otp: otp,
      year: new Date().getFullYear()
    });

    await sendEmail(
      email,
      "Wachtwoord Reset OTP",
      `Uw wachtwoord reset OTP is: ${otp}. Deze verloopt over 15 minuten.`,
      emailHTML
    );

    return successHelper(
      res,
      { admin: { email } },
      "Wachtwoord reset OTP verzonden naar uw e-mail",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "OTP verzenden mislukt", 500);
  }
};

const resetPassword = async (req, res) => {
  const { email, otp, newPassword } = req.body;
  if (!email || !otp || !newPassword)
    return errorHelper(
      res,
      null,
      "E-mail, OTP en nieuw wachtwoord zijn vereist",
      400
    );

  try {
    const admin = await Admin.findOne({ email });
    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    if (!admin.otp || !admin.otpExpiresAt)
      return errorHelper(
        res,
        null,
        "Geen OTP gevonden. Vraag een nieuwe aan",
        400
      );

    if (new Date() > admin.otpExpiresAt) {
      admin.otp = null;
      admin.otpExpiresAt = null;
      await admin.save();
      return errorHelper(
        res,
        null,
        "OTP is verlopen. Vraag een nieuwe aan",
        400
      );
    }

    const inputHashedOtp = await hashOtp(otp.toString());
    if (inputHashedOtp !== admin.otp)
      return errorHelper(res, null, "Ongeldige OTP", 400);

    const hashedPassword = await hashPassword(newPassword);

    admin.password = hashedPassword;
    admin.otp = null;
    admin.otpExpiresAt = null;
    await admin.save();

    return successHelper(res, null, "Wachtwoord succesvol gereset", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Wachtwoord resetten mislukt", 500);
  }
};

const changePassword = async (req, res) => {
  const adminId = req.user.id;
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword)
    return errorHelper(res, null, "Huidig en nieuw wachtwoord zijn vereist", 400);

  if (currentPassword === newPassword)
    return errorHelper(res, null, "Nieuw wachtwoord moet anders zijn", 400);

  try {
    const admin = await Admin.findById(adminId);
    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    const isMatch = await bcrypt.compare(currentPassword, admin.password);
    if (!isMatch)
      return errorHelper(res, null, "Huidig wachtwoord is onjuist", 400);

    admin.password = await hashPassword(newPassword);
    await admin.save();

    return successHelper(res, null, "Wachtwoord succesvol gewijzigd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Wachtwoord wijzigen mislukt", 500);
  }
};

const resendOtp = async (req, res) => {
  const { email } = req.body;

  if (!email) return errorHelper(res, null, "E-mail is vereist", 400);

  try {
    const admin = await Admin.findOne({ email });
    if (!admin) return errorHelper(res, null, "Beheerder niet gevonden", 404);

    const otp = generateOtp();
    const hashedOtp = await hashOtp(otp);
    const otpExpiresAt = new Date(Date.now() + 30 * 60 * 1000);

    admin.otp = hashedOtp;
    admin.otpExpiresAt = otpExpiresAt;
    await admin.save();

    const emailHTML = await renderEmailTemplate("otpVerification.ejs", {
      fullName: admin.fullName || "Beheerder",
      otp: otp,
      year: new Date().getFullYear()
    });

    await sendEmail(
      email,
      "Uw OTP Code",
      `Uw OTP is: ${otp}. Deze verloopt over 30 minuten.`,
      emailHTML
    );

    return successHelper(
      res,
      { admin, email: admin.email },
      "OTP succesvol opnieuw verzonden",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "OTP opnieuw verzenden mislukt", 500);
  }
};

module.exports = {
  registerAdmin,
  verifyOtp,
  unifiedLogin,
  getAllAdmins,
  updateAdmin,
  deleteAdmin,
  getAdminById,
  forgotPassword,
  resetPassword,
  changePassword,
  resendOtp,
};
