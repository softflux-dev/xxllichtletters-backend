const AdminSettings = require("../models/adminSettings");
const Admin = require("../models/admin");
const { successHelper, errorHelper } = require("../utilities/helpers");

const getAdminSettings = async (req, res) => {
  try {
    const adminId = req.user.id;

    let settings = await AdminSettings.findOne({ adminId });

    if (!settings) {
      settings = new AdminSettings({
        adminId,
        emailPreferences: {
          pickupReminderEmail: true,
          overduePickupAlert: true,
          newOrderReceived: true,
        },
      });
      await settings.save();
    }

    return successHelper(res, settings, "Beheerderinstellingen succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get admin settings error:", error);
    return errorHelper(res, error, "Beheerderinstellingen ophalen mislukt", 500);
  }
};

const updateAdminSettings = async (req, res) => {
  try {
    const adminId = req.user.id;
    const { emailPreferences } = req.body;

    let settings = await AdminSettings.findOne({ adminId });

    if (!settings) {
      settings = new AdminSettings({
        adminId,
        emailPreferences: {
          pickupReminderEmail: true,
          overduePickupAlert: true,
          newOrderReceived: true,
        },
      });
    }

    if (emailPreferences) {
      if (emailPreferences.pickupReminderEmail !== undefined) {
        settings.emailPreferences.pickupReminderEmail = emailPreferences.pickupReminderEmail;
      }
      if (emailPreferences.overduePickupAlert !== undefined) {
        settings.emailPreferences.overduePickupAlert = emailPreferences.overduePickupAlert;
      }
      if (emailPreferences.newOrderReceived !== undefined) {
        settings.emailPreferences.newOrderReceived = emailPreferences.newOrderReceived;
      }
    }

    await settings.save();

    return successHelper(res, settings, "Beheerderinstellingen succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Update admin settings error:", error);
    return errorHelper(res, error, "Beheerderinstellingen bijwerken mislukt", 500);
  }
};

module.exports = {
  getAdminSettings,
  updateAdminSettings,
};
