const Notification = require("../models/notification");
const Order = require("../models/orders");
const { successHelper, errorHelper } = require("../utilities/helpers");

const getNotifications = async (req, res) => {
  try {
    const { status, type, page = 1, limit = 20, search } = req.query;
    const role = req.role;
    const userId = req.user.id;

    let filter = {};

    if (role === "admin") {
      filter = {
        recipientType: "admin",
        driverId: null
      };
    } else if (role === "driver") {
      const rejectedOrders = await Order.find({
        "rejectedByDrivers.driverId": userId,
      }).select("_id");
      const rejectedOrderIds = rejectedOrders.map((o) => o._id);

      filter = {
        recipientType: "driver",
        driverId: userId,
        $and: [
          {
            $or: [
              { orderId: { $nin: rejectedOrderIds } },
              { orderId: null },
            ],
          },
          {
            $or: [
              { type: { $ne: "unassigned_order" } },
              { actionStatus: { $ne: "rejected" } },
            ],
          },
        ],
      };
    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    if (status) filter.status = status;
    if (type) filter.type = type;

    if (search) {
      const matchingOrders = await Order.find({
        orderId: { $regex: search, $options: "i" }
      }).select("_id");
      const matchingOrderIds = matchingOrders.map((o) => o._id);
      
      if (matchingOrderIds.length > 0) {
        if (role === "admin") {
          filter.orderId = { $in: matchingOrderIds };
        } else if (role === "driver") {
          filter.$and.push({
            orderId: { $in: matchingOrderIds }
          });
        }
      } else {
        if (role === "admin") {
          filter.orderId = { $in: [] };
        } else if (role === "driver") {
          filter.$and.push({
            orderId: { $in: [] }
          });
        }
      }
    }

    const skip = (page - 1) * limit;

    const populateFields = role === "admin"
      ? "orderId customerDetails.fullName totalAmount"
      : "orderId customerDetails totalAmount rentalDetails saleDetails assignedDriver priceBreakdown";

    const [notifications, total] = await Promise.all([
      Notification.find(filter)
        .populate("orderId", populateFields)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Notification.countDocuments(filter),
    ]);

    return successHelper(
      res,
      {
        notifications,
        role,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
      `${role === "admin" ? "Beheerder" : "Chauffeur"} meldingen succesvol opgehaald`,
      200
    );
  } catch (error) {
    console.error(`Get ${req.role} Notifications Error:`, error);
    return errorHelper(res, error, `${req.role === "admin" ? "Beheerder" : "Chauffeur"} meldingen ophalen mislukt`, 500);
  }
};

const getAllNotifications = async (req, res) => {
  try {
    const { status, type, page = 1, limit = 20 } = req.query;

    const filter = { 
      recipientType: "admin",
      driverId: null 
    };
    if (status) filter.status = status;
    if (type) filter.type = type;

    const skip = (page - 1) * limit;

    const [notifications, total] = await Promise.all([
      Notification.find(filter)
        .populate("orderId", "orderId customerDetails.fullName totalAmount")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Notification.countDocuments(filter),
    ]);

    return successHelper(
      res,
      {
        notifications,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
      "Beheerdermeldingen succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get Admin Notifications Error:", error);
    return errorHelper(res, error, "Beheerdermeldingen ophalen mislukt", 500);
  }
};

const markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const role = req.role;
    const userId = req.user.id;

    const filter = { _id: id };
    if (role === "admin") {
      filter.recipientType = "admin";
      filter.driverId = null;
    } else if (role === "driver") {
      filter.recipientType = "driver";
      filter.driverId = userId;
    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    const notification = await Notification.findOneAndUpdate(
      filter,
      {
        status: "read",
        readAt: new Date(),
      },
      { new: true }
    );

    if (!notification) {
      return errorHelper(res, null, "Melding niet gevonden", 404);
    }

    return successHelper(res, notification, "Melding gemarkeerd als gelezen", 200);
  } catch (error) {
    return errorHelper(res, error, "Melding als gelezen markeren mislukt", 500);
  }
};

const markAllAsRead = async (req, res) => {
  try {
    const role = req.role;
    const userId = req.user.id;

    const filter = {
      status: "unread"
    };
    
    if (role === "admin") {
      filter.recipientType = "admin";
      filter.driverId = null;
    } else if (role === "driver") {
      filter.recipientType = "driver";
      filter.driverId = userId;
    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    const result = await Notification.updateMany(
      filter,
      {
        status: "read",
        readAt: new Date(),
      }
    );

    return successHelper(
      res,
      { modifiedCount: result.modifiedCount },
      "Alle meldingen gemarkeerd als gelezen",
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Alle meldingen als gelezen markeren mislukt", 500);
  }
};

const deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const role = req.role;
    const userId = req.user.id;

    const filter = { _id: id };
    if (role === "admin") {
      filter.recipientType = "admin";
      filter.driverId = null;
    } else if (role === "driver") {
      filter.recipientType = "driver";
      filter.driverId = userId;
    } else {
      return errorHelper(res, null, "Ongeldige rol", 403);
    }

    const notification = await Notification.findOneAndDelete(filter);

    if (!notification) {
      return errorHelper(res, null, "Melding niet gevonden", 404);
    }

    return successHelper(res, null, "Melding succesvol verwijderd", 200);
  } catch (error) {
    return errorHelper(res, error, "Melding verwijderen mislukt", 500);
  }
};

const updateOverbookedBanner = async (req, res) => {
  try {
    const { updateOverbookedBannerNotification } = require("../utilities/notifications");
    const bannerNotification = await updateOverbookedBannerNotification();
    
    if (bannerNotification) {
      return successHelper(
        res,
        bannerNotification,
        "Banner notification updated successfully",
        200
      );
    } else {
      return successHelper(
        res,
        null,
        "No overbooked items found. Banner notification removed if it existed.",
        200
      );
    }
  } catch (error) {
    console.error("Error updating banner:", error);
    return errorHelper(res, error, "Banner notification update failed", 500);
  }
};

const createBannerNotification = async (req, res) => {
  try {
    const { title, description, subject, recipientType = "admin" } = req.body;

    if (!title || !description || !subject) {
      return errorHelper(res, null, "Title, description, and subject are required", 400);
    }

    if (recipientType !== "admin" && recipientType !== "driver") {
      return errorHelper(res, null, "Recipient type must be 'admin' or 'driver'", 400);
    }

    const existingBanner = await Notification.findOne({
      type: "banner",
      recipientType: recipientType,
      driverId: recipientType === "driver" ? req.user.id : null
    });

    let bannerNotification;

    if (existingBanner) {
      existingBanner.title = title;
      existingBanner.description = description;
      existingBanner.subject = subject;
      existingBanner.status = "unread";
      await existingBanner.save();
      bannerNotification = existingBanner;
      console.log("✅ Banner notification updated");
    } else {
      bannerNotification = await Notification.create({
        title,
        description,
        subject,
        type: "banner",
        recipientType: recipientType,
        driverId: recipientType === "driver" ? req.user.id : null,
        status: "unread"
      });
      console.log("✅ Banner notification created");
    }

    return successHelper(
      res,
      bannerNotification,
      "Banner notification created successfully",
      201
    );
  } catch (error) {
    console.error("Error creating banner:", error);
    return errorHelper(res, error, "Banner notification creation failed", 500);
  }
};

module.exports = {
  getNotifications,
  getAllNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  updateOverbookedBanner,
  createBannerNotification,
};
