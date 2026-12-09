const bcrypt = require("bcryptjs");
const Driver = require("../models/driver");
const {
  successHelper,
  errorHelper,
  hashPassword,
  signToken,
} = require("../utilities/helpers");
const { isPastOrderByAmsterdam } = require("../utilities/dateTimeHelpers");

const createDriver = async (req, res) => {
  const { fullName, email, phoneNumber, password, isActive } = req.body;
  console.log(req.body, "ohdoishjdfoihfoisdhfohsdfodf");
  if (!email || !phoneNumber || !password || typeof isActive !== "boolean") {
    return errorHelper(
      res,
      null,
      "E-mail, telefoonnummer, wachtwoord en isActive zijn vereist",
      400
    );
  }
  try {
    const existingDriver = await Driver.findOne({ email });
    if (existingDriver) {
      return errorHelper(
        res,
        null,
        "Chauffeur met dit e-mailadres bestaat al",
        400
      );
    }

    const hashedPassword = await hashPassword(password);

    const defaultAvailability = [
      {
        day: "Monday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      },
      {
        day: "Tuesday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      },
      {
        day: "Wednesday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      },
      {
        day: "Thursday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      },
      {
        day: "Friday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      },
      {
        day: "Saturday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      },
      {
        day: "Sunday",
        isAvailable: true,
        timeSlots: [
          {
            id: "morning",
            label: "Ochtend",
            shift: "morning",
            startTime: "08:00",
            endTime: "12:00",
            time: "08:00 - 12:00",
            isSelected: true
          },
          {
            id: "afternoon",
            label: "Middag",
            shift: "afternoon",
            startTime: "12:00",
            endTime: "17:00",
            time: "12:00 - 17:00",
            isSelected: true
          },
          {
            id: "evening",
            label: "Avond",
            shift: "evening",
            startTime: "17:00",
            endTime: "22:00",
            time: "17:00 - 22:00",
            isSelected: true
          }
        ]
      }
    ];

    const driver = await Driver.create({
      fullName,
      email,
      phoneNumber,
      password: hashedPassword,
      isActive: isActive,
      role: "driver",
      availability: defaultAvailability,
    });

    const token = signToken({ id: driver._id, email: driver.email });

    return successHelper(
      res,
      {
        token: { accessToken: token },
        id: driver._id,
        fullName: driver.fullName,
        email: driver.email,
        phoneNumber: driver.phoneNumber,
      },
      "Chauffeur succesvol aangemaakt",
      201
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur aanmaken mislukt", 500);
  }
};

const getAllDrivers = async (req, res) => {
  console.log("OKKK");
  try {
     console.log("✅ getAllDrivers called"); 
    const { search, isActive, page = 1, limit = 10 } = req.query;

    const filter = {};
    if (isActive !== undefined) filter.isActive = isActive;

    if (search) { 
      filter.$or = [
        { fullName: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    const total = await Driver.countDocuments(filter);

    const drivers = await Driver.find(filter)
      .skip((page - 1) * limit)
      .limit(Number(limit))
      .sort({ createdAt: -1 });

    return successHelper(
      res,
      {
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
        data: drivers,
      },
      "Chauffeurs succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeurs ophalen mislukt", 500);
  }
};

const getAllDriversWithoutPagination = async (req, res) => {
  try {
    const { search, isActive } = req.query;

    const filter = {};
    if (isActive !== undefined) {
      filter.isActive = isActive === "true" || isActive === true;
    } else {
      filter.isActive = true;
    }

    if (search) { 
      filter.$or = [
        { fullName: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    const drivers = await Driver.find(filter)
      .select("-password")
      .sort({ createdAt: -1 });

    return successHelper(
      res,
      drivers,
      "Chauffeurs succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeurs ophalen mislukt", 500);
  }
};

const getDriverById = async (req, res) => {
  console.log("❌ getDriverById called with id:", req.params.id);
  const { id } = req.params;

  try {
    const driver = await Driver.findById(id).select("-password");

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Chauffeur succesvol opgehaald", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur ophalen mislukt", 500);
  }
};

const updateDriver = async (req, res) => {
  const driverId = req.params.id;
  const { fullName, email, phoneNumber, password, confirmPassword, isActive } = req.body;
  console.log("Driver ID from params:", req.params.id);

  try {
    console.log("Update request received for driver:", driverId);
    console.log("Payload:", req.body);

    if (!fullName && !email && !phoneNumber && !password && isActive === undefined) {
      return errorHelper(res, null, "Geen velden opgegeven om bij te werken", 400);
    }

    const existingDriver = await Driver.findById(driverId);
    if (!existingDriver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    const updates = {};

    if (fullName) {
      updates.fullName = fullName;
    }

    if (email) {
      if (email !== existingDriver.email) {
        const emailExists = await Driver.findOne({ email: email.trim() });
        if (emailExists) {
          return errorHelper(
            res,
            null,
            "E-mailadres wordt al gebruikt door een andere chauffeur",
            400
          );
        }
        updates.email = email.trim();
      }
    }

    if (phoneNumber) {
      updates.phoneNumber = phoneNumber;
    }

    if (password) {
      if (password.length < 8) {
        return errorHelper(
          res,
          null,
          "Wachtwoord moet minimaal 8 tekens lang zijn",
          400
        );
      }

      if (!/[A-Z]/.test(password)) {
        return errorHelper(
          res,
          null,
          "Wachtwoord moet minimaal één hoofdletter bevatten",
          400
        );
      }

      if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
        return errorHelper(
          res,
          null,
          "Wachtwoord moet minimaal één symbool bevatten",
          400
        );
      }

      if (!confirmPassword) {
        return errorHelper(
          res,
          null,
          "Bevestigingswachtwoord is vereist",
          400
        );
      }

      if (password !== confirmPassword) {
        return errorHelper(
          res,
          null,
          "Wachtwoord en bevestigingswachtwoord komen niet overeen",
          400
        );
      }

      updates.password = await hashPassword(password);
    }

    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") {
        return errorHelper(res, null, "isActive moet een boolean zijn", 400);
      }
      updates.isActive = isActive;
    }

    console.log("Final update object:", { ...updates, password: updates.password ? "***HIDDEN***" : undefined });

    const driver = await Driver.findByIdAndUpdate(driverId, updates, {
      new: true,
      runValidators: true,
    }).select("-password");

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Chauffeur succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Update Driver Error:", error);
    return errorHelper(res, error, "Chauffeur bijwerken mislukt", 500);
  }
};


const deleteDriver = async (req, res) => {
  const { id } = req.params;

  try {
    const driver = await Driver.findByIdAndDelete(id);

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Chauffeur succesvol verwijderd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur verwijderen mislukt", 500);
  }
};

const deactivateDriver = async (req, res) => {
  const { id } = req.params;

  try {
    const driver = await Driver.findByIdAndUpdate(
      id,
      { isActive: false },
      { new: true }
    ).select("-password");

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Chauffeur succesvol gedeactiveerd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur deactiveren mislukt", 500);
  }
};

const activateDriver = async (req, res) => {
  const { id } = req.params;

  try {
    const driver = await Driver.findByIdAndUpdate(
      id,
      { isActive: true },
      { new: true }
    ).select("-password");

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Chauffeur succesvol geactiveerd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur activeren mislukt", 500);
  }
};

const changeDriverPassword = async (req, res) => {
  const driverId = req.user.id;
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return errorHelper(res, null, "Huidig en nieuw wachtwoord zijn vereist", 400);
  }

  if (currentPassword === newPassword) {
    return errorHelper(res, null, "Nieuw wachtwoord moet anders zijn", 400);
  }

  try {
    const driver = await Driver.findById(driverId);

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    const isMatch = await bcrypt.compare(currentPassword, driver.password);
    if (!isMatch) {
      return errorHelper(res, null, "Huidig wachtwoord is onjuist", 400);
    }

    driver.password = await hashPassword(newPassword);
    await driver.save();

    return successHelper(res, null, "Wachtwoord succesvol gewijzigd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Wachtwoord wijzigen mislukt", 500);
  }
};

const setDriverAvailability = async (req, res) => {
  const driverId = req.user.id;
  const { availability } = req.body;

  if (!availability || !Array.isArray(availability)) {
    return errorHelper(res, null, "Geldige beschikbaarheidsarray is vereist", 400);
  }

  try {
    const driver = await Driver.findByIdAndUpdate(
      driverId,
      { availability },
      { new: true }
    ).select("-password");

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Beschikbaarheid succesvol bijgewerkt", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beschikbaarheid bijwerken mislukt", 500);
  }
};

const getDriverAvailability = async (req, res) => {
  const driverId = req.user.id;

  try {
    const driver = await Driver.findById(driverId).select(
      "availability fullName"
    );

    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    return successHelper(res, driver, "Beschikbaarheid succesvol opgehaald", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Beschikbaarheid ophalen mislukt", 500);
  }
};

const getDriverOrders = async (req, res) => {
  const driverId = req.user.id;
  const { status, search, orderType, deliveryStatus, page = 1, limit = 10 } = req.query;

  try {
    const Order = require("../models/orders");
    let filter = { 
      assignedDriver: driverId,
      $nor: [
        { "orderStatus.sale": "closed" },
        { "orderStatus.rental": "closed" }
      ]
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const todayEnd = new Date(today);
    todayEnd.setHours(23, 59, 59, 999);

    let statusFilter = {};

    if (status) {
      if (status === "today") {
        statusFilter = {
          orderType: "Rental",
          "rentalDetails.deliveryDate": { $gte: today, $lte: todayEnd },
          driverStatus: { $in: ["assigned", "accepted", "picked-up"] },
        };
      } else if (status === "upcoming") {
        statusFilter = {
          $or: [
            { 
              orderType: "Rental",
              "rentalDetails.deliveryDate": { $gte: tomorrow },
              driverStatus: { $in: ["assigned", "accepted"] }
            },
            {
              orderType: "Sale",
              driverStatus: { $in: ["assigned", "accepted"] }
            }
          ]
        };
      } else if (status === "completed") {
        statusFilter = {
          $or: [
            { 
              orderType: "Rental",
              $or: [
                { "orderStatus.rental": "completed" },
                { deliveryStatus: "picked-up" }
              ]
            },
            { 
              orderType: "Sale",
              deliveryStatus: "delivered"
            }
          ]
        };
      } else if (status === "overdue") {
        statusFilter = {
          $or: [
            { deliveryStatus: "overdue" },
            {
              driverStatus: { $nin: ["delivered"] },
              $or: [
                { 
                  orderType: "Rental",
                  $or: [
                    { "rentalDetails.deliveryDate": { $lt: today } },
                    { "rentalDetails.pickupDate": { $lt: today } }
                  ]
                },
                { 
                  orderType: "Sale",
                  "saleDetails.expectedDeliveryDate": { $lt: today }
                }
              ]
            }
          ]
        };
      }
    }

    if (orderType && ["Rental", "Sale"].includes(orderType)) {
      filter.orderType = orderType;
    }

    if (deliveryStatus) {
      filter.deliveryStatus = deliveryStatus;
    }

    if (search) {
      const searchFilter = {
        $or: [
          { orderId: { $regex: search, $options: "i" } },
          { "customerDetails.fullName": { $regex: search, $options: "i" } },
          { "customerDetails.city": { $regex: search, $options: "i" } },
          { "customerDetails.deliveryAddress": { $regex: search, $options: "i" } },
        ]
      };
      
      if (statusFilter.$or) {
        filter.$and = [
          statusFilter,
          searchFilter
        ];
      } else {
        Object.assign(filter, statusFilter);
        Object.assign(filter, searchFilter);
      }
    } else {
      Object.assign(filter, statusFilter);
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Order.countDocuments(filter),
    ]);

    return successHelper(
      res,
      {
        orders,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / Number(limit)),
        },
      },
      "Chauffeur bestellingen succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur bestellingen ophalen mislukt", 500);
  }
};

const getDriverOrderDetails = async (req, res) => {
  const driverId = req.user.id;
  const { orderId } = req.params;
  const { status } = req.query;
  try { 
    const Order = require("../models/orders");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    let statusFilter = {};

    const order = await Order.findOne({
      _id: orderId,
      assignedDriver: driverId,
      $nor: [
        { "orderStatus.sale": "closed" },
        { "orderStatus.rental": "closed" }
      ]
    }).populate("assignedDriver", "fullName email phoneNumber");

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden of niet aan u toegewezen", 404);
    }

    if (status) {
      if (status === "today") {
        statusFilter = {
          $or: [
            { "rentalDetails.deliveryDate": { $gte: today, $lte: todayEnd } },
            { "saleDetails.expectedDeliveryDate": { $gte: today, $lte: todayEnd } },
          ],
          driverStatus: { $in: ["assigned", "accepted", "picked-up"] },
        };
      } else if (status === "upcoming") {
        statusFilter = {
          $or: [
            { "rentalDetails.deliveryDate": { $gte: tomorrow } },
            { "saleDetails.expectedDeliveryDate": { $gte: tomorrow } },
          ],
          driverStatus: { $in: ["assigned", "accepted"] },
        };
      } else if (status === "completed") {
        statusFilter = {
          $or: [
            { 
              orderType: "Rental",
              $or: [
                { "orderStatus.rental": "completed" },
                { deliveryStatus: "picked-up" }
              ]
            },
            { 
              orderType: "Sale",
              deliveryStatus: "delivered"
            }
          ]
        };
      } else if (status === "overdue") {
        statusFilter = {
          $or: [
            { deliveryStatus: "overdue" },
            {
              driverStatus: { $nin: ["delivered"] },
              $or: [
                { 
                  orderType: "Rental",
                  $or: [
                    { "rentalDetails.deliveryDate": { $lt: today } },
                    { "rentalDetails.pickupDate": { $lt: today } }
                  ]
                },
                { 
                  orderType: "Sale",
                  "saleDetails.expectedDeliveryDate": { $lt: today }
                }
              ]
            }
          ]
        };
      }
    }

    const orderDetails = {
      _id: order._id,
      orderId: order.orderId,
      orderType: order.orderType,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      driverStatus: order.driverStatus,
      deliveryStatus: order.deliveryStatus,
      customerDetails: {
        fullName: order.customerDetails?.fullName,
        email: order.customerDetails?.email,
        phoneNumber: order.customerDetails?.phoneNumber,
        city: order.customerDetails?.city,
        deliveryAddress: order.customerDetails?.deliveryAddress,
      },
      deliveryInfo: {
        deliveryDate: order.orderType === "Rental" 
          ? order.rentalDetails?.deliveryDate 
          : order.saleDetails?.expectedDeliveryDate,
        deliveryTime: order.orderType === "Rental"
          ? order.rentalDetails?.deliveryTime
          : order.saleDetails?.deliveryTime,
        pickupDate: order.rentalDetails?.pickupDate,
        pickupTime: order.rentalDetails?.pickupTime,
      },
      packageDetails: {
        orderType: order.orderType,
        quantity: order.orderType === "Rental" 
          ? order.rentalDetails?.quantity 
          : order.saleDetails?.quantity,
        enteredItem: order.orderType === "Rental"
          ? order.rentalDetails?.enteredItem
          : order.saleDetails?.enteredItem,
        additionalNotes: order.orderType === "Rental"
          ? order.rentalDetails?.additionalNotes
          : order.saleDetails?.additionalNotes,
      },
      priceBreakdown: order.priceBreakdown,
      totalAmount: order.priceBreakdown?.grandTotal || order.totalAmount,
      statusHistory: order.statusHistory,
      timestamps: {
        assignedAt: order.assignedAt,
        acceptedAt: order.acceptedAt,
        pickedUpAt: order.pickedUpAt,
        deliveredAt: order.deliveredAt,
        createdAt: order.createdAt,
      },
    };

    return successHelper(res, orderDetails, "Bestelgegevens succesvol opgehaald", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Bestelgegevens ophalen mislukt", 500);
  }
};

const acceptOrder = async (req, res) => {
  const driverId = req.user.id;
  const { orderId } = req.params;
  const { notificationId } = req.body;

  try {
    const Order = require("../models/orders");
    const Notification = require("../models/notification");
    const { createNotification } = require("../utilities/notifications");

    const order = await Order.findById(orderId);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    const driver = await Driver.findById(driverId);
    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    if (!driver.isActive) {
      return errorHelper(
        res,
        null,
        "Uw account is gedeactiveerd. U kunt geen bestellingen accepteren",
        403
      );
    }

    const now = new Date();

    if (order.assignedDriver) {
      if (order.assignedDriver.toString() !== driverId) {
        if (notificationId) {
          await Notification.findByIdAndUpdate(notificationId, {
            actionStatus: "rejected",
            actionAt: now,
          });
        }
        return errorHelper(
          res,
          null,
          "Deze bestelling is al toegewezen aan een andere chauffeur",
          400
        );
      }
      
      order.driverStatus = "accepted";
      order.acceptedAt = now;
    } else {
      const hasRejected = order.rejectedByDrivers?.some(
        (r) => r.driverId.toString() === driverId
      );
      if (hasRejected) {
        return errorHelper(res, null, "U heeft deze bestelling al geweigerd", 400);
      }

      order.assignedDriver = driverId;
      order.driverStatus = "accepted";
      order.assignedAt = now;
      order.acceptedAt = now;

      const deletedNotifications = await Notification.deleteMany({
        orderId: order._id,
        type: "unassigned_order",
        driverId: { $ne: driverId }
      });
      console.log(`🗑️ [ACCEPT ORDER] Deleted ${deletedNotifications.deletedCount} unassigned order notifications for order ${order.orderId} (notifications sent to other drivers)`);

      await createNotification(
        `Bestelling Geaccepteerd - ${order.orderId}`,
        `Chauffeur ${driver.fullName} heeft bestelling ${order.orderId} geaccepteerd`,
        `Chauffeur Heeft Bestelling Geaccepteerd`,
        order._id,
        "driver_assignment"
      );
    }

    if (!order.statusHistory) {
      order.statusHistory = [];
    }
    order.statusHistory.push({
      status: "accepted",
      driverId: driver._id,
      driverName: driver.fullName,
      driverEmail: driver.email,
      timestamp: now,
      note: `Chauffeur ${driver.fullName} heeft de bestelling geaccepteerd`,
    });

    await order.save();
    
    if (order.assignedDriver) {
      const assignedDriverId = order.assignedDriver.toString();
      await Notification.deleteMany({
        orderId: order._id,
        type: "unassigned_order",
        driverId: { $ne: assignedDriverId },
      });
    }

    if (notificationId) {
      await Notification.findByIdAndUpdate(notificationId, {
        actionStatus: "accepted",
        actionAt: now,
        status: "read",
        readAt: now,
      });
    }

    return successHelper(res, order, "Bestelling succesvol geaccepteerd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Bestelling accepteren mislukt", 500);
  }
};

const markAsPickedUp = async (req, res) => {
  const { orderId } = req.params;

  try {
    const Order = require("../models/orders");
    const {
      releaseInventoryItems,
      shouldSkipInventoryReleaseAfterAutoPickupDay,
    } = require("../utilities/orderPricing");
    const { sendEmail } = require("../utilities/email");
    
    const order = await Order.findOne({
      _id: orderId,
    }).populate("assignedDriver", "fullName email");

    if (!order) {
      return errorHelper(
        res,
        null,
        "Bestelling niet gevonden of niet aan u toegewezen",
        404
      );
    }

    const isSelf = order.deliveryMethod === "Self";

    // Self orders do not need a driver; admin marks them directly
    if (!isSelf) {
      if (!order.assignedDriver) {
        return errorHelper(
          res,
          null,
          "Bestelling heeft geen toegewezen chauffeur. Kan niet als opgehaald worden gemarkeerd.",
          400
        );
      }

      const assignedDriverId = order.assignedDriver._id || order.assignedDriver;
      const assignedDriver = await Driver.findById(assignedDriverId);
      if (!assignedDriver || !assignedDriver.isActive) {
        return errorHelper(
          res,
          null,
          "De toegewezen chauffeur is inactief. Kan bestellingstatus niet bijwerken.",
          403
        );
      }

      if (req.role === "driver") {
        const driverId = req.user.id;
        const assignedId = assignedDriverId.toString();
        if (assignedId !== driverId) {
          return errorHelper(
            res,
            null,
            "U bent niet toegewezen aan deze bestelling",
            403
          );
        }
        if (!assignedDriver.isActive) {
          return errorHelper(
            res,
            null,
            "Uw account is gedeactiveerd. U kunt geen bestellingstatus bijwerken",
            403
          );
        }
      }
    } else {
      console.log('  ✅ Self order — skipping driver checks for pickup');
    }

    let orderedItems = null;
    let quantity = 1;
    
    if (order.orderType === "Rental" && order.rentalDetails?.orderedItems) {
      orderedItems = order.rentalDetails.orderedItems;
      quantity = order.rentalDetails.quantity || 1;
    } else if (order.orderType === "Sale" && order.saleDetails?.orderedItems) {
      orderedItems = order.saleDetails.orderedItems;
      quantity = order.saleDetails.quantity || 1;
    }

    const skipInventoryRelease =
      shouldSkipInventoryReleaseAfterAutoPickupDay(order);
    if (skipInventoryRelease) {
      console.log(
        `⏭️ Skipping inventory release for order ${order.orderId} — auto pickup-day release already applied (autoPickupReleasedAt: ${order.autoPickupReleasedAt})`,
      );
    }

    if (!skipInventoryRelease && orderedItems && orderedItems.length > 0) {
      try {
        await releaseInventoryItems(orderedItems, quantity);
        console.log(`✅ Inventory items released for ${order.orderType.toLowerCase()} pickup - Order ${order.orderId} (${orderedItems.length} items, quantity: ${quantity})`);
        
        const { updateOverbookedBannerNotification } = require("../utilities/notifications");
        await updateOverbookedBannerNotification().catch(err => 
          console.error("Failed to update banner notification after pickup:", err.message)
        );
        const InventoryItem = require("../models/inventoryItem");
        const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
        for (const item of orderedItems) {
          try {
            const inventoryItem = await InventoryItem.findOne({ name: item.char });
            if (inventoryItem) {
              await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after release - pickup");
            }
          } catch (err) {
            console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
          }
        }
      } catch (inventoryError) {
        console.error("❌ Error releasing inventory on pickup:", inventoryError);
      }
    } else if (!skipInventoryRelease) {
      console.log(`⚠️ No ordered items found to release for order ${order.orderId}`);
    }

    const now = new Date();
    order.driverStatus = "picked-up";
    order.pickedUpAt = now;
    order.deliveryStatus = "picked-up";

    if (order.orderType === "Rental") {
      order.orderStatus.rental = "completed";
    }

    if (!order.statusHistory) {
      order.statusHistory = [];
    }
    
    const driver = order.assignedDriver;
    order.statusHistory.push({
      status: "picked-up",
      driverId: driver?._id || null,
      driverName: isSelf ? "Self" : (driver?.fullName || "Onbekend"),
      driverEmail: isSelf ? "N/A" : (driver?.email || "Onbekend"),
      timestamp: now,
      note: isSelf
        ? `Bestelling opgehaald via zelfophaling (admin)`
        : `Bestelling opgehaald door chauffeur ${driver?.fullName || "Onbekend"}`,
    });

    await order.save();

    if (!isPastOrderByAmsterdam(order)) {
      const customerEmail = order.customerDetails?.email;
      const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "admin@sirldital.com";
      const customerName = order.customerDetails?.fullName || "Klant";

      const emailSubject = `Bestelling ${order.orderId} - Opgehaald`;
      const emailHtml = `
      <h2>Bestelling Opgehaald</h2>
      <p>Beste ${customerName},</p>
      <p>Uw bestelling <strong>${order.orderId}</strong> is opgehaald.</p>
      <p>Bedankt voor het huren bij XXL Lichtletters!</p>
      <br/>
      <p>Met vriendelijke groet,<br/>XXL Lichtletters Team</p>
    `;

      const emailPromises = [];
      if (customerEmail) {
        emailPromises.push(
          sendEmail(customerEmail, emailSubject, "", emailHtml)
            .then(() => console.log(`✅ Customer email sent successfully to ${customerEmail} for order ${order.orderId}`))
            .catch(err => {
              console.error(`❌ Customer email failed for order ${order.orderId}:`, err.message);
              console.error(`❌ Customer email address: ${customerEmail}`);
              console.error(`❌ Full error:`, err);
            })
        );
      }
      emailPromises.push(sendEmail(adminEmail, emailSubject, "", emailHtml).catch(err => console.error("Admin email failed:", err)));
      
      await Promise.all(emailPromises);
    } else {
      console.log(`🔕 Skipping pickup emails for past order ${order.orderId}`);
    }

    return successHelper(res, order, "Bestelling gemarkeerd als opgehaald", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Bestelling als opgehaald markeren mislukt", 500);
  }
};

const markAsDelivered = async (req, res) => {
  const { orderId } = req.params;

  try {
    const Order = require("../models/orders");
    const InventoryItem = require("../models/inventoryItem");
    const { notifyOrderDelivered } = require("../utilities/notifications");
    const { sendEmail } = require("../utilities/email");
    
    const order = await Order.findOne({
      _id: orderId,
    }).populate("assignedDriver", "fullName email");

    if (!order) {
      return errorHelper(
        res,
        null,
        "Bestelling niet gevonden of niet aan u toegewezen",
        404
      );
    }

    const isSelf = order.deliveryMethod === "Self";

    console.log('🚚 Checking driver assignment');
    console.log('  - assignedDriver:', order.assignedDriver);
    console.log('  - isAssginedToDriver:', order.isAssginedToDriver);
    console.log('  - deliveryMethod:', order.deliveryMethod);

    // Self orders do not need a driver; admin marks them directly
    if (!isSelf) {
      if (!order.assignedDriver && !order.isAssginedToDriver) {
        console.log('  ❌ No driver assigned to this order');
        return errorHelper(
          res,
          null,
          "Kan bestelling niet als afgeleverd markeren: er is geen chauffeur toegewezen aan deze bestelling",
          400
        );
      }

      if (!order.assignedDriver) {
        console.log('  ❌ assignedDriver is null but isAssginedToDriver is true (data inconsistency)');
        return errorHelper(
          res,
          null,
          "Kan bestelling niet als afgeleverd markeren: chauffeurinformatie ontbreekt",
          400
        );
      }

      console.log('  ✅ Driver is assigned, proceeding with delivery');

      const assignedDriverId = order.assignedDriver?._id || order.assignedDriver;

      if (assignedDriverId) {
        const assignedDriver = await Driver.findById(assignedDriverId);
        if (!assignedDriver || !assignedDriver.isActive) {
          return errorHelper(
            res,
            null,
            "De toegewezen chauffeur is inactief. Kan bestellingstatus niet bijwerken.",
            403
          );
        }

        if (req.role === "driver") {
          const driverId = req.user.id;
          const assignedId = assignedDriverId.toString();
          if (assignedId !== driverId) {
            return errorHelper(
              res,
              null,
              "U bent niet toegewezen aan deze bestelling",
              403
            );
          }
          if (!assignedDriver.isActive) {
            return errorHelper(
              res,
              null,
              "Uw account is gedeactiveerd. U kunt geen bestellingstatus bijwerken",
              403
            );
          }
        }
      }
    } else {
      console.log('  ✅ Self order — skipping driver checks');
    }

    const now = new Date();
    order.driverStatus = "delivered";
    order.deliveredAt = now;
    order.deliveryStatus = "delivered";

    if (order.orderType === "Sale") {
      order.orderStatus.sale = "delivered";
      
      if (order.saleDetails?.orderedItems && order.saleDetails.orderedItems.length > 0) {
        const inventoryUpdates = [];
        
        for (const item of order.saleDetails.orderedItems) {
          const inventoryItem = await InventoryItem.findOne({ name: item.char });
          
          if (!inventoryItem) {
            console.warn(`⚠️ Inventory item not found for character: ${item.char}`);
            continue;
          }
          
          if (inventoryItem.quantityTotal < 1) {
            console.error(`❌ Insufficient inventory for ${item.char}. Available: ${inventoryItem.quantityTotal}`);
            return errorHelper(
              res,
              null,
              `Onvoldoende voorraad voor ${item.char}. Beschikbaar: ${inventoryItem.quantityTotal}`,
              400
            );
          }

          // 🛡️ Do not allow quantityTotal to go below quantityBooked (reserved for paid orders)
          const quantityBooked = inventoryItem.quantityBooked ?? 0;
          if (inventoryItem.quantityTotal - 1 < quantityBooked) {
            const available = inventoryItem.quantityTotal - quantityBooked;
            console.error(
              `❌ Cannot mark as delivered: ${item.char} would go below booked. Total: ${inventoryItem.quantityTotal}, Booked: ${quantityBooked}, Available: ${available}`
            );
            return errorHelper(
              res,
              null,
              `Kan niet afleveren: voorraad voor ${item.char} mag niet onder de geboekte hoeveelheid (${quantityBooked}) komen. Totaal: ${inventoryItem.quantityTotal}, beschikbaar: ${available}.`,
              400
            );
          }
          
          inventoryItem.quantityTotal -= 1;
          
          await inventoryItem.save();
          // Real-time low stock check after decrementing quantityTotal
          try {
            const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
            await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after delivery - quantityTotal decreased");
          } catch (err) {
            console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
          }
          inventoryUpdates.push({
            char: item.char,
            reducedBy: 1,
            newTotal: inventoryItem.quantityTotal
          });
        }
        
        console.log(`✅ Inventory updated for Sale order ${order.orderId}:`, inventoryUpdates);
      }
      
    } else if (order.orderType === "Rental") {
      order.orderStatus.rental = "active";
    }
   
    if (!order.statusHistory) {
      order.statusHistory = [];
    }
    
    const driver = order.assignedDriver;
    order.statusHistory.push({
      status: "delivered",
      driverId: driver?._id || null,
      driverName: isSelf ? "Self" : (driver?.fullName || "Onbekend"),
      driverEmail: isSelf ? "N/A" : (driver?.email || "Onbekend"),
      timestamp: now,
      note: isSelf
        ? `Bestelling afgeleverd via zelfophaling (admin)`
        : `Bestelling afgeleverd door chauffeur ${driver?.fullName || "Onbekend"}`,
    });

    await order.save();

    await notifyOrderDelivered(order);

    if (!isPastOrderByAmsterdam(order)) {
      const customerEmail = order.customerDetails?.email;
      const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "admin@sirldital.com";
      const customerName = order.customerDetails?.fullName || "Klant";

      console.log('📧 Preparing delivery confirmation email');
      console.log('  - Order Type:', order.orderType);
      console.log('  - Sale Type:', order.saleDetails?.saleType);
      
      let orderTypeDisplay = order.orderType;
      if (order.orderType === "Sale") {
        if (order.saleDetails?.saleType === "custom") {
          orderTypeDisplay = "Aangepaste Verkoop";
          console.log('  ✅ Detected custom order - using "Aangepaste Verkoop"');
        } else {
          orderTypeDisplay = "Standaard Verkoop";
          console.log('  ✅ Detected standard order - using "Standaard Verkoop"');
        }
      } else if (order.orderType === "Rental") {
        orderTypeDisplay = "Verhuur";
        console.log('  ✅ Detected rental order - using "Verhuur"');
      }
      
      console.log('  - Final Order Type Display:', orderTypeDisplay);

      const emailSubject = `Bestelling ${order.orderId} - Afgeleverd`;
      const emailHtml = `
      <h2>Bestelling Afgeleverd</h2>
      <p>Beste ${customerName},</p>
      <p>Uw bestelling <strong>${order.orderId}</strong> is succesvol afgeleverd.</p>
      <p><strong>Besteltype:</strong> ${orderTypeDisplay}</p>
      <p>Bedankt voor uw bestelling bij XXL Lichtletters!</p>
      <br/>
      <p>Met vriendelijke groet,<br/>XXL Lichtletters Team</p>
    `;

      console.log('📧 Email HTML generated with order type:', orderTypeDisplay);

      const emailPromises = [];
      if (customerEmail) {
        emailPromises.push(
          sendEmail(customerEmail, emailSubject, "", emailHtml)
            .then(() => console.log(`✅ Customer email sent successfully to ${customerEmail} for order ${order.orderId}`))
            .catch(err => {
              console.error(`❌ Customer email failed for order ${order.orderId}:`, err.message);
              console.error(`❌ Customer email address: ${customerEmail}`);
              console.error(`❌ Full error:`, err);
            })
        );
      }
      emailPromises.push(sendEmail(adminEmail, emailSubject, "", emailHtml).catch(err => console.error("Admin email failed:", err)));
      
      await Promise.all(emailPromises);
    } else {
      console.log(`🔕 Skipping delivery emails for past order ${order.orderId}`);
    }

    return successHelper(res, order, "Bestelling gemarkeerd als afgeleverd", 200);
  } catch (error) {
    console.error(error);
    console.log(error, "EOEOREORIEORIEORI")
    return errorHelper(res, error, "Bestelling als afgeleverd markeren mislukt", 500);
  }
};

const getDriverNotifications = async (req, res) => {
  const driverId = req.user.id;
  const { status, type, page = 1, limit = 20 } = req.query;

  try {
    const Notification = require("../models/notification");
    const Order = require("../models/orders");

    const rejectedOrders = await Order.find({
      "rejectedByDrivers.driverId": driverId,
    }).select("_id");
    const rejectedOrderIds = rejectedOrders.map((o) => o._id);

    const filter = { 
      driverId: driverId,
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
    if (status) filter.status = status;
    if (type) filter.type = type;

    const skip = (page - 1) * limit;

    const [notifications, total] = await Promise.all([
      Notification.find(filter)
        .populate("orderId", "orderId customerDetails totalAmount rentalDetails saleDetails assignedDriver priceBreakdown")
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
      "Chauffeur meldingen succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur meldingen ophalen mislukt", 500);
  }
};

const markDriverNotificationAsRead = async (req, res) => {
  const driverId = req.user.id;
  const { notificationId } = req.params;

  try {
    const Notification = require("../models/notification");

    const notification = await Notification.findOneAndUpdate(
      { _id: notificationId, driverId: driverId },
      { status: "read", readAt: new Date() },
      { new: true }
    );

    if (!notification) {
      return errorHelper(res, null, "Melding niet gevonden", 404);
    }

    return successHelper(res, notification, "Melding gemarkeerd als gelezen", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Melding als gelezen markeren mislukt", 500);
  }
};

const markAllDriverNotificationsAsRead = async (req, res) => {
  const driverId = req.user.id;

  try {
    const Notification = require("../models/notification");

    const result = await Notification.updateMany(
      { driverId: driverId, status: "unread" },
      { status: "read", readAt: new Date() }
    );

    return successHelper(
      res,
      { modifiedCount: result.modifiedCount },
      "Alle meldingen gemarkeerd als gelezen",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Alle meldingen als gelezen markeren mislukt", 500);
  }
};

const rejectOrder = async (req, res) => {
  const driverId = req.user.id;
  const { orderId } = req.params;
  const { notificationId } = req.body;

  try {
    const Order = require("../models/orders");
    const Notification = require("../models/notification");
    const { createNotification } = require("../utilities/notifications");

    const order = await Order.findById(orderId);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    const driver = await Driver.findById(driverId);
    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    const now = new Date();

    if (order.assignedDriver) {
      if (order.assignedDriver.toString() !== driverId) {
        return errorHelper(res, null, "Bestelling is niet aan u toegewezen", 400);
      }

      if (order.driverStatus !== "assigned") {
        return errorHelper(res, null, "Bestelling kan niet worden geweigerd in de huidige status", 400);
      }

      if (!order.statusHistory) {
        order.statusHistory = [];
      }
      order.statusHistory.push({
        status: "rejected",
        driverId: driver._id,
        driverName: driver.fullName,
        driverEmail: driver.email,
        timestamp: now,
      });

      order.assignedDriver = null;
      order.driverStatus = null;
      order.assignedAt = null;

      await createNotification(
        `Bestelling Geweigerd - ${order.orderId}`,
        `Chauffeur ${driver.fullName} heeft bestelling ${order.orderId} geweigerd.`,
        `Chauffeur Heeft Bestelling Geweigerd`,
        order._id,
        "order_created"
      );
    } else {
      const hasRejected = order.rejectedByDrivers?.some(
        (r) => r.driverId.toString() === driverId
      );
      if (hasRejected) {
        return errorHelper(res, null, "U heeft deze bestelling al geweigerd", 400);
      }

      if (!order.rejectedByDrivers) {
        order.rejectedByDrivers = [];
      }
      order.rejectedByDrivers.push({
        driverId: driverId,
        rejectedAt: now,
      });
    }

    await order.save();

    if (notificationId) {
      const notification = await Notification.findById(notificationId);
      
      if (notification && notification.driverId && notification.driverId.toString() === driverId) {
        await Notification.findByIdAndDelete(notificationId);
        console.log(`✅ Deleted notification ${notificationId} for driver ${driverId} after order rejection`);
      } else if (notification) {
        console.log(`⚠️ Notification ${notificationId} does not belong to driver ${driverId}, skipping deletion`);
      }
    } else if (!order.assignedDriver) {
      await Notification.deleteMany({
        orderId: order._id,
        type: "unassigned_order",
        driverId: driverId,
        actionStatus: "pending",
      });
      console.log(`✅ Deleted all pending unassigned_order notifications for driver ${driverId} and order ${order.orderId}`);
    }

    return successHelper(res, { orderId: order.orderId }, "Bestelling succesvol geweigerd", 200);
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Bestelling weigeren mislukt", 500);
  }
};

const checkAndNotifyOverdueOrders = async (req, res) => {
  try {
    const Order = require("../models/orders");
    const { createDriverNotification, notifyAdminOverduePickup } = require("../utilities/notifications");
    const { isPastOrderByAmsterdam } = require("../utilities/dateTimeHelpers");

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const overdueOrders = await Order.find({
      assignedDriver: { $ne: null },
      driverStatus: { $nin: ["delivered"] },
      $or: [
        { "rentalDetails.deliveryDate": { $lt: today } },
        { "rentalDetails.pickupDate": { $lt: today } },
        { "saleDetails.expectedDeliveryDate": { $lt: today } },
      ],
    }).populate("assignedDriver", "fullName email");

    const overduePickups = await Order.find({
      orderType: "Rental",
      paymentStatus: "paid",
      "rentalDetails.pickupDate": { $lt: today },
      deliveryStatus: { $ne: "delivered" },
    });

    let notificationsSent = 0;
    let statusUpdated = 0;

    for (const order of overdueOrders) {
      if (order.deliveryStatus !== "overdue") {
        order.deliveryStatus = "overdue";
        await order.save();
        statusUpdated++;
      }

      if (isPastOrderByAmsterdam(order)) {
        continue;
      }
      if (order.assignedDriver) {
        await createDriverNotification(
          `Achterstallige Taak - ${order.orderId}`,
          `Bestelling ${order.orderId} is nu achterstallig. Lever zo snel mogelijk.`,
          `Achterstallige Bestelling Waarschuwing`,
          order._id,
          order.assignedDriver._id,
          "overdue_order"
        );
        notificationsSent++;
      }
    }

    for (const order of overduePickups) {
      if (isPastOrderByAmsterdam(order)) continue;
      await notifyAdminOverduePickup(order);
    }

    return successHelper(
      res,
      {
        overdueOrdersCount: overdueOrders.length,
        overduePickupsCount: overduePickups.length,
        notificationsSent,
        statusUpdated,
      },
      "Meldingen voor achterstallige bestellingen en ophaalmomenten verzonden",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Achterstallige bestellingen controleren mislukt", 500);
  }
};

const checkAndNotifyTodaysDeliveries = async (req, res) => {
  try {
    const Order = require("../models/orders");
    const { createDriverNotification, notifyAdminPickupReminder } = require("../utilities/notifications");
    const { isPastOrderByAmsterdam } = require("../utilities/dateTimeHelpers");

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const todaysOrders = await Order.find({
      assignedDriver: { $ne: null },
      driverStatus: { $in: ["assigned", "accepted", "picked-up"] },
      $or: [
        { "rentalDetails.deliveryDate": { $gte: today, $lt: tomorrow } },
        { "saleDetails.expectedDeliveryDate": { $gte: today, $lt: tomorrow } },
      ],
    }).populate("assignedDriver", "fullName email");

    const todaysPickups = await Order.find({
      orderType: "Rental",
      paymentStatus: "paid",
      "rentalDetails.pickupDate": { $gte: today, $lt: tomorrow },
    });

    let notificationsSent = 0;

    for (const order of todaysOrders) {
      if (isPastOrderByAmsterdam(order)) {
        continue;
      }
      if (order.assignedDriver) {
        const customerName = order.customerDetails?.fullName || "Onbekend";
        const address = order.rentalDetails?.deliveryAddress || order.customerDetails?.deliveryAddress || "Niet opgegeven";
        const deliveryTime = order.rentalDetails?.deliveryTime || "Niet opgegeven";

        await createDriverNotification(
          `Aankomende Levering - ${order.orderId}`,
          `Herinnering: Bestelling ${order.orderId} voor ${customerName} op ${address} is vandaag gepland voor levering om ${deliveryTime}.`,
          `Leveringsherinnering voor Vandaag`,
          order._id,
          order.assignedDriver._id,
          "upcoming_delivery"
        );
        notificationsSent++;
      }
    }

    for (const order of todaysPickups) {
      if (isPastOrderByAmsterdam(order)) continue;
      await notifyAdminPickupReminder(order);
    }

    return successHelper(
      res,
      {
        todaysOrdersCount: todaysOrders.length,
        todaysPickupsCount: todaysPickups.length,
        notificationsSent,
      },
      "Herinneringsmeldingen voor leveringen en ophaalmomenten van vandaag verzonden",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Bezorgmeldingen van vandaag verzenden mislukt", 500);
  }
};

const getDriverDashboard = async (req, res) => {
  const driverId = req.user.id;
  const { status } = req.query;

  try {
    const Order = require("../models/orders");

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const todayEnd = new Date(today);
    todayEnd.setHours(23, 59, 59, 999);

    const baseFilter = { 
      assignedDriver: driverId,
      $nor: [
        { "orderStatus.sale": "closed" },
        { "orderStatus.rental": "closed" }
      ]
    };
    let statusFilter = {};

    if (status) {
      if (status === "today") {
        statusFilter = {
          orderType: "Rental",
          "rentalDetails.deliveryDate": { $gte: today, $lte: todayEnd },
          driverStatus: { $in: ["assigned", "accepted", "picked-up"] },
        };
      } else if (status === "upcoming") {
        statusFilter = {
          $or: [
            { 
              orderType: "Rental",
              "rentalDetails.deliveryDate": { $gte: tomorrow },
              driverStatus: { $in: ["assigned", "accepted"] }
            },
            {
              orderType: "Sale",
              driverStatus: { $in: ["assigned", "accepted"] }
            }
          ]
        };
      } else if (status === "completed") {
        statusFilter = {
          $or: [
            { 
              orderType: "Rental",
              $or: [
                { "orderStatus.rental": "completed" },
                { deliveryStatus: "picked-up" }
              ]
            },
            { 
              orderType: "Sale",
              deliveryStatus: "delivered"
            }
          ]
        };
      } else if (status === "overdue") {
        statusFilter = {
          $or: [
            { deliveryStatus: "overdue" },
            {
              driverStatus: { $nin: ["delivered"] },
              $or: [
                { 
                  orderType: "Rental",
                  $or: [
                    { "rentalDetails.deliveryDate": { $lt: today } },
                    { "rentalDetails.pickupDate": { $lt: today } }
                  ]
                },
                { 
                  orderType: "Sale",
                  "saleDetails.expectedDeliveryDate": { $lt: today }
                }
              ]
            }
          ]
        };
      }
    }

    const [
      todaysOrdersCount,
      upcomingOrdersCount,
      completedOrdersCount,
      overdueOrdersCount,
      allOrders
    ] = await Promise.all([
      Order.countDocuments({
        ...baseFilter,
        orderType: "Rental",
        "rentalDetails.deliveryDate": { $gte: today, $lt: tomorrow },
        driverStatus: { $in: ["assigned", "accepted", "picked-up"] },
      }),

      Order.countDocuments({
        ...baseFilter,
        $or: [
          { 
            orderType: "Rental",
            "rentalDetails.deliveryDate": { $gte: tomorrow },
            driverStatus: { $in: ["assigned", "accepted"] }
          },
          {
            orderType: "Sale",
            driverStatus: { $in: ["assigned", "accepted"] }
          }
        ]
      }),

      Order.countDocuments({
        ...baseFilter,
        $or: [
          { 
            orderType: "Rental",
            $or: [
              { "orderStatus.rental": "completed" },
              { deliveryStatus: "picked-up" }
            ]
          },
          { 
            orderType: "Sale",
            deliveryStatus: "delivered"
          }
        ]
      }),

      Order.countDocuments({
        ...baseFilter,
        $or: [
          { deliveryStatus: "overdue" },
          {
            driverStatus: { $nin: ["delivered"] },
            $or: [
              { 
                orderType: "Rental",
                $or: [
                  { "rentalDetails.deliveryDate": { $lt: today } },
                  { "rentalDetails.pickupDate": { $lt: today } }
                ]
              },
              { 
                orderType: "Sale",
                "saleDetails.expectedDeliveryDate": { $lt: today }
              }
            ]
          }
        ]
      }),

      Order.find({ ...baseFilter, ...statusFilter })
        .sort({ assignedAt: -1 })
        .lean()
    ]);

    const formattedOrders = allOrders.map((order) => {
      const isRental = order.orderType === "Rental";
      const isSale = order.orderType === "Sale";

      let deliveryDate = null;
      let deliveryTime = null;
      let quantity = null;
      let notes = null;

      if (isRental && order.rentalDetails) {
        deliveryDate = order.rentalDetails.deliveryDate;
        deliveryTime = order.rentalDetails.deliveryTime;
        quantity = order.rentalDetails.quantity;
        notes = order.rentalDetails.additionalNotes;
      } else if (isSale && order.saleDetails) {
        deliveryDate = order.saleDetails.expectedDeliveryDate;
        deliveryTime = null;
        quantity = order.saleDetails.quantity;
        notes = order.saleDetails.additionalNotes;
      }

      let address = null;
      if (isRental && order.rentalDetails?.deliveryAddress) {
        address = order.rentalDetails.deliveryAddress;
      } else if (order.customerDetails?.deliveryAddress) {
        address = order.customerDetails.deliveryAddress;
      }

      return {
        _id: order._id,
        orderId: order.orderId,
        clientName: order.customerDetails?.fullName || null,
        address: address,
        deliveryDate: deliveryDate,
        deliveryTime: deliveryTime,
        contactNumber: order.customerDetails?.phoneNumber || null,
        orderType: order.orderType,
        quantity: quantity,
        notes: notes,
        assignedAt: order.assignedAt || null,
        acceptedAt: order.acceptedAt || null,
        driverStatus: order.driverStatus,
        orderStatus: order.orderStatus,
        deliveryStatus: order.deliveryStatus,
      };
    });

    return successHelper(
      res,
      {
        stats: {
          todaysOrders: todaysOrdersCount,
          upcomingOrders: upcomingOrdersCount,
          completedOrders: completedOrdersCount,
          overdueOrders: overdueOrdersCount,
        },
        orders: formattedOrders,
      },
      "Chauffeur dashboard succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error(error);
    return errorHelper(res, error, "Chauffeur dashboard ophalen mislukt", 500);
  }
};

module.exports = {
  createDriver,
  getAllDrivers,
  getAllDriversWithoutPagination,
  getDriverById,
  updateDriver,
  deleteDriver,
  deactivateDriver,
  activateDriver,
  changeDriverPassword,
  setDriverAvailability,
  getDriverAvailability,
  getDriverOrders,
  getDriverOrderDetails,
  acceptOrder,
  rejectOrder,
  markAsPickedUp,
  markAsDelivered,
  getDriverDashboard,
  getDriverNotifications,
  markDriverNotificationAsRead,
  markAllDriverNotificationsAsRead,
  checkAndNotifyOverdueOrders,
  checkAndNotifyTodaysDeliveries,
};
