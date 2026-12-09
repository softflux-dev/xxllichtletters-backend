const bcrypt = require("bcryptjs");
const Admin = require("../models/admin");
const Driver = require("../models/driver");
const {
  successHelper,
  errorHelper,
  generateOtp,
  hashOtp,
  hashPassword,
} = require("../utilities/helpers");
const { sendEmail } = require("../utilities/email");
const { renderEmailTemplate } = require("../utilities/renderEmailTemplate");

const updateProfile = async (req, res) => {
  try {
    const { name, email, phoneNumber, profilePicture } = req.body;
    const role = req.role;
    const userId = req.user.id;

    if (!name && !email && !phoneNumber && !profilePicture) {
      return errorHelper(res, null, "Ten minste één veld (naam, e-mail, telefoonnummer, profielfoto) is vereist", 400);
    }

    let updatedUser = null;

    if (role === "admin") {
      const updateData = {};
      if (name) updateData.fullName = name;
      if (email) updateData.email = email;
      if (phoneNumber) updateData.phoneNumber = phoneNumber;
      if (profilePicture !== undefined) updateData.profilePicture = profilePicture;

      updatedUser = await Admin.findByIdAndUpdate(
        userId,
        updateData,
        { new: true }
      ).select("-password -otp -otpExpiresAt");

    } else if (role === "driver") {
      const updateData = {};
      if (name) updateData.fullName = name;
      if (email) updateData.email = email;
      if (phoneNumber) updateData.phoneNumber = phoneNumber;
      if (profilePicture !== undefined) updateData.profilePicture = profilePicture;

      updatedUser = await Driver.findByIdAndUpdate(
        userId,
        updateData,
        { new: true }
      ).select("-password");

    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    if (!updatedUser) {
      return errorHelper(res, null, "Gebruiker niet gevonden", 404);
    }

    return successHelper(
      res,
      {
        user: updatedUser,
        role,
      },
      "Profiel succesvol bijgewerkt",
      200
    );
  } catch (error) {
    console.error("Update Profile Error:", error);
    return errorHelper(res, error, "Profiel bijwerken mislukt", 500);
  }
};

const getProfile = async (req, res) => {
  try {
    const role = req.role;
    const userId = req.user.id;

    let user = null;

    if (role === "admin") {
      user = await Admin.findById(userId).select("-password -otp -otpExpiresAt");
    } else if (role === "driver") {
      user = await Driver.findById(userId).select("-password");
    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    if (!user) {
      return errorHelper(res, null, "Gebruiker niet gevonden", 404);
    }

    return successHelper(
      res,
      {
        user,
        role,
      },
      "Profiel succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get Profile Error:", error);
    return errorHelper(res, error, "Profiel ophalen mislukt", 500);
  }
};

const forgotPassword = async (req, res) => {
  const { email } = req.body;
  if (!email) return errorHelper(res, null, "E-mail is vereist", 400);

  try {
    let user;
    let role;
    
    if (email === "nomanalamty@gmail.com") {
      user = await Admin.findOne({ email });
      role = "admin";
    } else {
      const adminUser = await Admin.findOne({ email });
      const driverUser = await Driver.findOne({ email });
      
      if (adminUser) {
        user = adminUser;
        role = "admin";
      } else if (driverUser) {
        user = driverUser;
        role = "driver";
      } else {
        return errorHelper(res, null, "E-mail niet geregistreerd", 404);
      }
    }
    
    if (!user) {
      return errorHelper(res, null, "E-mail niet geregistreerd", 404);
    }
    
    const otp = generateOtp();
    const hashedOtp = hashOtp(otp);
    const otpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    user.otp = hashedOtp;
    user.otpExpiresAt = otpExpiresAt;
    await user.save();
    
    const emailHTML = await renderEmailTemplate("passwordReset.ejs", {
      fullName: user.fullName || (role === "admin" ? "Beheerder" : "Chauffeur"),
      otp: otp,
      year: new Date().getFullYear()
    });
    
    await sendEmail(
      email,
      "Wachtwoord Reset OTP",
      `Uw wachtwoord reset OTP is: ${otp}. Het verloopt over 15 minuten.`,
      emailHTML
    );
    
    return successHelper(
      res,
      null,
      "Wachtwoord reset OTP verzonden naar uw e-mail",
      200
    );
  } catch (error) {
    console.error("Forgot Password Error:", error);
    return errorHelper(res, error, "Wachtwoord vergeten mislukt", 500);
  }
};

const verifyOtp = async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp)
    return errorHelper(res, null, "E-mail en OTP zijn vereist", 400);

  try {
    let user;
    let role;

    if (email === "nomanalamty@gmail.com") {
      user = await Admin.findOne({ email });
      role = "admin";
    } else {
      user = await Driver.findOne({ email });
      role = "driver";
    }

    if (!user) {
      return errorHelper(
        res,
        null,
        role === "admin" ? "Beheerder niet gevonden" : "Chauffeur niet gevonden",
        404
      );
    }

    if (!user.otp || !user.otpExpiresAt) {
      return errorHelper(
        res,
        null,
        "Geen OTP gevonden. Vraag een nieuwe aan",
        400
      );
    }

    if (new Date() > user.otpExpiresAt) {
      user.otp = null;
      user.otpExpiresAt = null;
      await user.save();
      return errorHelper(
        res,
        null,
        "OTP is verlopen. Vraag een nieuwe aan",
        400
      );
    }

    const inputHashedOtp = hashOtp(otp.toString());
    console.log("Input Hashed OTP:", inputHashedOtp);
    console.log("Stored Hashed OTP:", user.otp);
    console.log("Stored OTP length:", user.otp ? user.otp.length : 0);
    
    if (inputHashedOtp !== user.otp) {
      return errorHelper(res, null, "Ongeldige OTP", 400);
    }

    user.otp = null;
    user.otpExpiresAt = null;
    await user.save();

    return successHelper(
      res,
      {
        email: user.email,
        role,
      },
      "OTP succesvol geverifieerd!",
      200
    );
  } catch (error) {
    console.error("Verify OTP Error:", error);
    return errorHelper(res, error, "OTP verifiëren mislukt", 500);
  }
};

const resetPassword = async (req, res) => {
  const { email, newPassword } = req.body;
  if (!email || !newPassword)
    return errorHelper(
      res,
      null,
      "E-mail en nieuw wachtwoord zijn vereist",
      400
    );

  try {
    let user;
    let role;

    if (email === "nomanalamty@gmail.com") {
      user = await Admin.findOne({ email });
      role = "admin";
    } else {
      user = await Driver.findOne({ email });
      role = "driver";
    }

    if (!user) {
      return errorHelper(
        res,
        null,
        role === "admin" ? "Beheerder niet gevonden" : "Chauffeur niet gevonden",
        404
      );
    }

    const hashedPassword = await hashPassword(newPassword);

    user.password = hashedPassword;
    user.otp = null;
    user.otpExpiresAt = null;
    await user.save();

    return successHelper(res, null, "Wachtwoord succesvol gereset", 200);
  } catch (error) {
    console.error("Reset Password Error:", error);
    return errorHelper(res, error, "Wachtwoord resetten mislukt", 500);
  }
};

const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const role = req.role;
  const userId = req.user.id;

  if (!currentPassword || !newPassword) {
    return errorHelper(
      res,
      null,
      "Huidig en nieuw wachtwoord zijn vereist",
      400
    );
  }

  if (currentPassword === newPassword) {
    return errorHelper(
      res,
      null,
      "Nieuw wachtwoord moet anders zijn",
      400
    );
  }

  try {
    let user;

    if (role === "admin") {
      user = await Admin.findById(userId);
      if (!user) {
        return errorHelper(res, null, "Beheerder niet gevonden", 404);
      }
    } else if (role === "driver") {
      user = await Driver.findById(userId);
      if (!user) {
        return errorHelper(res, null, "Chauffeur niet gevonden", 404);
      }
    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return errorHelper(res, null, "Huidig wachtwoord is onjuist", 400);
    }

    user.password = await hashPassword(newPassword);
    await user.save();

    return successHelper(res, null, "Wachtwoord succesvol gewijzigd", 200);
  } catch (error) {
    console.error("Change Password Error:", error);
    return errorHelper(res, error, "Wachtwoord wijzigen mislukt", 500);
  }
};

module.exports = {
  updateProfile,
  getProfile,
  forgotPassword,
  verifyOtp,
  resetPassword,
  changePassword,
};

