const InventoryItem = require("../models/inventoryItem.js");
const Notification = require("../models/notification.js");
const Order = require("../models/orders.js");
const {
  formatDateDDMMYY,
  getAmsterdamStartOfDay,
  getAmsterdamEndOfDay,
} = require("../utilities/dateTimeHelpers");
const { successHelper, errorHelper } = require("../utilities/helpers.js");

const createInventoryItem = async (req, res) => {
  try {
    const {
      type,
      name,
      quantityTotal,
      rentalPrice,
      salePrice,
      images,
      discount,
    } = req.body;

    if (
      !type ||
      !name ||
      quantityTotal === undefined ||
      !rentalPrice ||
      !salePrice
    ) {
      return errorHelper(
        res,
        null,
        "Alle verplichte velden moeten worden ingevuld",
        400,
      );
    }

    if (!["Letter", "Number", "Symbol", "Accessory"].includes(type)) {
      return errorHelper(
        res,
        null,
        "Type moet een van de volgende zijn: Letter, Number, Symbol, Accessory",
        400,
      );
    }

    if (discount !== undefined) {
      if (discount < 0 || discount > 100) {
        return errorHelper(
          res,
          null,
          "Korting moet tussen 0 en 100 procent liggen",
          400,
        );
      }
    }

    const existingItem = await InventoryItem.findOne({ name: name.trim() });
    if (existingItem) {
      return errorHelper(
        res,
        null,
        `Item met naam "${name}" bestaat al in de inventaris`,
        400,
      );
    }

    const inventoryItem = new InventoryItem({
      type,
      name: name.trim(),
      quantityTotal,
      quantityBooked: 0,
      rentalPrice,
      salePrice,
      warehouseLocation: "Newton street 13 4004 kd tiel",
      images: images || [],
      lat: 51.915549,
      long: 5.433945,
      status: "Active",
      discount: discount !== undefined ? discount : 0,
    });

    const savedItem = await inventoryItem.save();
    return successHelper(
      res,
      savedItem,
      "Inventarisitem succesvol aangemaakt",
      201,
    );
  } catch (error) {
    console.error("Create Inventory Error:", error);
    return errorHelper(res, error, "Inventarisitem aanmaken mislukt", 500);
  }
};

const getAllInventoryItems = async (req, res) => {
  try {
    const {
      search,
      type,
      status,
      itemId,
      stockStatus,
      page = 1,
      limit = 50,
    } = req.query;
    const filter = {};

    if (itemId) {
      const item = await InventoryItem.findOne({ itemId });

      if (!item) {
        return errorHelper(res, null, "Inventarisitem niet gevonden", 404);
      }

      return successHelper(
        res,
        {
          data: [item],
          stats: null,
          pagination: {
            total: 1,
            page: 1,
            limit: 1,
            totalPages: 1,
          },
        },
        "Inventarisitem succesvol opgehaald",
        200,
      );
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { itemId: { $regex: search, $options: "i" } },
      ];
    }
    if (type) {
      filter.type = type;
    }
    if (status) {
      filter.status = status;
    }
    if (stockStatus) {
      if (stockStatus === "in_stock") {
        filter.quantityTotal = { $gt: 0 };
      } else if (stockStatus === "out_of_stock") {
        filter.quantityTotal = { $lte: 0 };
      }
    }

    const skip = (page - 1) * limit;
    const amsterdamTodayStart = getAmsterdamStartOfDay().toJSDate();
    const amsterdamTodayEnd = getAmsterdamEndOfDay().toJSDate();

    const [items, total, stats, todaysPickupOrders] = await Promise.all([
      InventoryItem.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      InventoryItem.countDocuments(filter),
      InventoryItem.aggregate([
        { $match: { status: "Active" } },
        {
          $group: {
            _id: "$type",
            totalItems: { $sum: 1 },
          },
        },
      ]),
      Order.find({
        orderType: "Rental",
        paymentStatus: "paid",
        // Include both waiting pickups (delivered) and already picked up today.
        deliveryStatus: { $in: ["delivered", "picked-up"] },
        "rentalDetails.pickupDate": {
          $gte: amsterdamTodayStart,
          $lte: amsterdamTodayEnd,
        },
      })
        .select("rentalDetails.orderedItems rentalDetails.quantity")
        .lean(),
    ]);

    const pickupLetters = todaysPickupOrders.reduce((sum, order) => {
      const lettersInOrder = order.rentalDetails?.orderedItems?.length || 0;
      const quantity = order.rentalDetails?.quantity || 1;
      return sum + lettersInOrder * quantity;
    }, 0);

    const inventoryStats = {
      totalLetters: stats.find((s) => s._id === "Letter")?.totalItems || 0,
      totalNumbers: stats.find((s) => s._id === "Number")?.totalItems || 0,
      totalSymbols: stats.find((s) => s._id === "Symbol")?.totalItems || 0,
      pickupLetters,
    };

    return successHelper(
      res,
      {
        data: items,
        stats: inventoryStats,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
      "Inventarisitems succesvol opgehaald",
      200,
    );
  } catch (error) {
    console.error("Get All Inventory Error:", error);
    return errorHelper(res, error, "Inventarisitems ophalen mislukt", 500);
  }
};

const getInventoryItemById = async (req, res) => {
  try {
    const { id } = req.params;

    const item = await InventoryItem.findById(id);
    if (!item) {
      return errorHelper(res, null, "Inventarisitem niet gevonden", 404);
    }

    return successHelper(res, item, "Inventarisitem succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get Inventory Error:", error);
    return errorHelper(res, error, "Inventarisitem ophalen mislukt", 500);
  }
};

const updateInventoryItem = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      type,
      name,
      quantityTotal,
      rentalPrice,
      salePrice,
      images,
      status,
      discount,
    } = req.body;

    const item = await InventoryItem.findById(id);

    if (!item) {
      return errorHelper(res, null, "Inventarisitem niet gevonden", 404);
    }

    if (type && !["Letter", "Number", "Symbol", "Accessory"].includes(type)) {
      return errorHelper(
        res,
        null,
        "Type moet een van de volgende zijn: Letter, Number, Symbol, Accessory",
        400,
      );
    }

    if (discount !== undefined) {
      if (discount < 0 || discount > 100) {
        return errorHelper(
          res,
          null,
          "Korting moet tussen 0 en 100 procent liggen",
          400,
        );
      }
    }

    if (name && name !== item.name) {
      const existingItem = await InventoryItem.findOne({ name: name.trim() });
      if (existingItem) {
        return errorHelper(
          res,
          null,
          `Item met naam "${name}" bestaat al`,
          400,
        );
      }
    }

    if (type) item.type = type;
    if (name) item.name = name.trim();
    if (quantityTotal !== undefined) item.quantityTotal = quantityTotal;
    if (rentalPrice !== undefined) item.rentalPrice = rentalPrice;
    if (salePrice !== undefined) item.salePrice = salePrice;
    if (images) item.images = images;
    if (status) item.status = status;
    if (discount !== undefined) item.discount = discount;

    const updatedItem = await item.save();

    // Real-time low stock check after updating inventory
    try {
      const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
      await notifyLowStockOrOverbookedIfNeeded(updatedItem, "after inventory update");
    } catch (err) {
      console.error(`❌ Failed to check low stock for ${updatedItem.name}:`, err.message);
    }

    const lowStockNotifications = await Notification.find({
      type: "low_inventory",
      inventoryItemId: updatedItem._id,
      actionStatus: "pending",
    });

    if (lowStockNotifications.length > 0) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const threeDaysLater = new Date(today);
      threeDaysLater.setDate(threeDaysLater.getDate() + 3);

      const upcomingOrders = await Order.find({
        paymentStatus: "paid",
        $or: [
          {
            "rentalDetails.deliveryDate": { $gte: today, $lte: threeDaysLater },
            "orderStatus.rental": { $in: ["planned", "active"] },
          },
          {
            "saleDetails.expectedDeliveryDate": {
              $gte: today,
              $lte: threeDaysLater,
            },
            "orderStatus.sale": { $in: ["new", "planned", "out-for-delivery"] },
          },
        ],
      });

      let requiredQuantity = 0;
      for (const order of upcomingOrders) {
        const orderedItems =
          order.orderType === "Sale"
            ? order.saleDetails?.orderedItems || []
            : order.rentalDetails?.orderedItems || [];

        const quantity =
          order.orderType === "Sale"
            ? order.saleDetails?.quantity || 1
            : order.rentalDetails?.quantity || 1;

        for (const orderItem of orderedItems) {
          if (
            orderItem.char?.toUpperCase() === updatedItem.name.toUpperCase()
          ) {
            requiredQuantity += quantity;
          }
        }
      }

      const available = updatedItem.quantityTotal - updatedItem.quantityBooked;

      if (available >= requiredQuantity && available > 2) {
        await Notification.deleteMany({
          type: "low_inventory",
          inventoryItemId: updatedItem._id,
          actionStatus: "pending",
        });
        console.log(
          `✅ Resolved low-stock notifications for item: ${updatedItem.name}`,
        );
      }
    }

    const {
      updateOverbookedBannerNotification,
    } = require("../utilities/notifications");
    await updateOverbookedBannerNotification().catch((err) =>
      console.error("Failed to update overbooked banner:", err.message),
    );

    return successHelper(
      res,
      updatedItem,
      "Inventarisitem succesvol bijgewerkt",
      200,
    );
  } catch (error) {
    console.error("Update Inventory Error:", error);
    return errorHelper(res, error, "Inventarisitem bijwerken mislukt", 500);
  }
};

const deleteInventoryItem = async (req, res) => {
  try {
    const { id } = req.params;

    const item = await InventoryItem.findById(id);

    if (!item) {
      return errorHelper(res, null, "Inventarisitem niet gevonden", 404);
    }

    if (item.quantityBooked > 0) {
      return errorHelper(
        res,
        null,
        `Kan item niet verwijderen. ${item.quantityBooked} eenheden zijn momenteel geboekt in actieve bestellingen`,
        400,
      );
    }

    await InventoryItem.findByIdAndDelete(id);

    return successHelper(res, null, "Inventarisitem succesvol verwijderd", 200);
  } catch (error) {
    console.error("Delete Inventory Error:", error);
    return errorHelper(res, error, "Inventarisitem verwijderen mislukt", 500);
  }
};

const checkAvailability = async (req, res) => {
  try {
    const { characters } = req.body;

    if (!characters || !Array.isArray(characters)) {
      return errorHelper(res, null, "Tekensarray is vereist", 400);
    }

    const availabilityResults = [];

    for (const char of characters) {
      const item = await InventoryItem.findOne({
        name: char.name,
        status: "Active",
      });

      if (!item) {
        availabilityResults.push({
          name: char.name,
          available: false,
          reason: "Item niet gevonden in inventaris",
        });
        continue;
      }

      const available = item.quantityTotal - item.quantityBooked;
      const isAvailable = available >= char.quantity;

      availabilityResults.push({
        name: char.name,
        requested: char.quantity,
        available: available,
        isAvailable: isAvailable,
        reason: isAvailable ? "Beschikbaar" : `Alleen ${available} beschikbaar`,
      });
    }

    const allAvailable = availabilityResults.every((r) => r.isAvailable);

    return successHelper(
      res,
      {
        allAvailable,
        items: availabilityResults,
      },
      allAvailable
        ? "Alle items beschikbaar"
        : "Sommige items niet beschikbaar",
      200,
    );
  } catch (error) {
    console.error("Check Availability Error:", error);
    return errorHelper(res, error, "Beschikbaarheid controleren mislukt", 500);
  }
};

const getAllSymbols = async (req, res) => {
  try {
    const { page = 1, limit = 50, status } = req.query;
    const skip = (page - 1) * limit;

    const filter = { type: "Symbol" };
    if (status) {
      filter.status = status;
    } else {
      filter.status = "Active";
    }

    const [symbols, total] = await Promise.all([
      InventoryItem.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      InventoryItem.countDocuments(filter),
    ]);

    return successHelper(
      res,
      {
        data: symbols,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
      "Symbolen succesvol opgehaald",
      200,
    );
  } catch (error) {
    console.error("Get All Symbols Error:", error);
    return errorHelper(res, error, "Symbolen ophalen mislukt", 500);
  }
};

const addStock = async (req, res) => {
  try {
    const { id } = req.params;
    const { quantityToAdd } = req.body;

    if (!quantityToAdd || quantityToAdd <= 0) {
      return errorHelper(
        res,
        null,
        "quantityToAdd moet een positief getal zijn",
        400,
      );
    }

    if (!Number.isInteger(quantityToAdd)) {
      return errorHelper(
        res,
        null,
        "quantityToAdd moet een geheel getal zijn",
        400,
      );
    }

    const item = await InventoryItem.findById(id);

    if (!item) {
      return errorHelper(res, null, "Inventarisitem niet gevonden", 404);
    }

    const oldQuantity = item.quantityTotal;
    item.quantityTotal += quantityToAdd;
    const updatedItem = await item.save();

    // Real-time low stock check after adding stock
    try {
      const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
      await notifyLowStockOrOverbookedIfNeeded(updatedItem, "after add stock");
    } catch (err) {
      console.error(`❌ Failed to check low stock for ${updatedItem.name}:`, err.message);
    }

    const Notification = require("../models/notification");
    await Notification.create({
      type: "admin",
      message: `Stock added for ${item.name}: +${quantityToAdd} units (${oldQuantity} → ${updatedItem.quantityTotal})`,
      relatedId: item._id,
      read: false,
    });

    const {
      updateOverbookedBannerNotification,
    } = require("../utilities/notifications");
    await updateOverbookedBannerNotification().catch((err) =>
      console.error(
        "Failed to update overbooked banner after adding stock:",
        err.message,
      ),
    );

    return successHelper(
      res,
      {
        item: updatedItem,
        addedQuantity: quantityToAdd,
        previousTotal: oldQuantity,
        newTotal: updatedItem.quantityTotal,
      },
      `Succesvol ${quantityToAdd} eenheden toegevoegd aan ${item.name}`,
      200,
    );
  } catch (error) {
    console.error("Add Stock Error:", error);
    return errorHelper(res, error, "Voorraad toevoegen mislukt", 500);
  }
};

const addOrRemoveStock = async (req, res) => {
  try {
    const { id } = req.params;
    const { addStock, outStock } = req.body;

    if (
      (addStock === undefined || addStock === null) &&
      (outStock === undefined || outStock === null)
    ) {
      return errorHelper(
        res,
        null,
        "Voeg Stock of Out Stock moet worden opgegeven",
        400,
      );
    }

    const addStockValue = addStock || 0;
    if (addStockValue < 0 || !Number.isInteger(addStockValue)) {
      return errorHelper(
        res,
        null,
        "Add Stock moet een positief geheel getal zijn",
        400,
      );
    }

    const outStockValue = outStock || 0;
    if (outStockValue < 0 || !Number.isInteger(outStockValue)) {
      return errorHelper(
        res,
        null,
        "Out Stock moet een positief geheel getal zijn",
        400,
      );
    }

    if (addStockValue === 0 && outStockValue === 0) {
      return errorHelper(
        res,
        null,
        "Voeg Stock of Out Stock moet groter zijn dan 0",
        400,
      );
    }

    const item = await InventoryItem.findById(id);

    if (!item) {
      return errorHelper(res, null, "Inventarisitem niet gevonden", 404);
    }

    const oldQuantity = item.quantityTotal;
    const newQuantity = oldQuantity + addStockValue - outStockValue;

    if (newQuantity < 0) {
      return errorHelper(
        res,
        null,
        `Totale hoeveelheid kan niet minder dan nul zijn. Huidige voorraad: ${oldQuantity}, Verwijderen: ${outStockValue}, Resultaat zou zijn: ${newQuantity}`,
        400,
      );
    }

    if (newQuantity < item.quantityBooked) {
      return errorHelper(
        res,
        null,
        `Totale hoeveelheid kan niet onder geboekte hoeveelheid gaan. Nieuwe totaal: ${newQuantity}, Geboekt: ${item.quantityBooked}`,
        400,
      );
    }

    item.quantityTotal = newQuantity;
    const updatedItem = await item.save();

    // Real-time low stock check after add/remove stock
    try {
      const { notifyLowStockOrOverbookedIfNeeded } = require("../utilities/notifications");
      await notifyLowStockOrOverbookedIfNeeded(updatedItem, "after add/remove stock");
    } catch (err) {
      console.error(`❌ Failed to check low stock for ${updatedItem.name}:`, err.message);
    }

    const {
      updateOverbookedBannerNotification,
    } = require("../utilities/notifications");
    await updateOverbookedBannerNotification().catch((err) =>
      console.error(
        "Failed to update overbooked banner after stock change:",
        err.message,
      ),
    );

    const Notification = require("../models/notification");
    const lowStockNotifications = await Notification.find({
      type: "low_inventory",
      inventoryItemId: updatedItem._id,
      actionStatus: "pending",
    });

    if (lowStockNotifications.length > 0) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const threeDaysLater = new Date(today);
      threeDaysLater.setDate(threeDaysLater.getDate() + 3);

      const upcomingOrders = await Order.find({
        paymentStatus: "paid",
        $or: [
          {
            "rentalDetails.deliveryDate": { $gte: today, $lte: threeDaysLater },
            "orderStatus.rental": { $in: ["planned", "active"] },
          },
          {
            "saleDetails.expectedDeliveryDate": {
              $gte: today,
              $lte: threeDaysLater,
            },
            "orderStatus.sale": { $in: ["new", "planned", "out-for-delivery"] },
          },
        ],
      });

      let requiredQuantity = 0;
      for (const order of upcomingOrders) {
        const orderedItems =
          order.orderType === "Sale"
            ? order.saleDetails?.orderedItems || []
            : order.rentalDetails?.orderedItems || [];

        const quantity =
          order.orderType === "Sale"
            ? order.saleDetails?.quantity || 1
            : order.rentalDetails?.quantity || 1;

        for (const orderItem of orderedItems) {
          if (
            orderItem.char?.toUpperCase() === updatedItem.name.toUpperCase()
          ) {
            requiredQuantity += quantity;
          }
        }
      }

      const available = updatedItem.quantityTotal - updatedItem.quantityBooked;

      if (available >= requiredQuantity && available > 2) {
        await Notification.deleteMany({
          type: "low_inventory",
          inventoryItemId: updatedItem._id,
          actionStatus: "pending",
        });
        console.log(
          `✅ Resolved low-stock notifications for item: ${updatedItem.name}`,
        );
      }
    }

    return successHelper(
      res,
      {
        item: updatedItem,
        addStock: addStockValue,
        outStock: outStockValue,
        previousTotal: oldQuantity,
        newTotal: updatedItem.quantityTotal,
      },
      `Voorraad succesvol bijgewerkt voor ${item.name}. ${addStockValue > 0 ? `Toegevoegd: ${addStockValue}` : ""} ${outStockValue > 0 ? `Verwijderd: ${outStockValue}` : ""}`,
      200,
    );
  } catch (error) {
    console.error("Add Or Remove Stock Error:", error);
    return errorHelper(res, error, "Voorraad bijwerken mislukt", 500);
  }
};

const getInventorySnapshot = async (req, res) => {
  try {
    // Find all unpaid, non-corrected, non-closed orders that have ordered items
    const unpaidOrders = await Order.find({
      paymentStatus: "unpaid",
      $or: [
        { unpaidInventoryReleasedAt: null },
        { unpaidInventoryReleasedAt: { $exists: false } },
      ],
      $and: [
        {
          $or: [
            { orderType: "Rental", "orderStatus.rental": { $nin: ["closed"] } },
            { orderType: "Sale", "orderStatus.sale": { $nin: ["closed"] } },
          ],
        },
        {
          $or: [
            { "rentalDetails.orderedItems.0": { $exists: true } },
            { "saleDetails.orderedItems.0": { $exists: true } },
          ],
        },
      ],
    })
      .select(
        "orderType orderStatus rentalDetails.orderedItems rentalDetails.quantity saleDetails.orderedItems saleDetails.quantity"
      )
      .lean();

    // Build a map of char -> total ghost-reserved quantity across all unpaid orders
    const ghostRelease = {}; // { charName: totalQtyToRelease }
    for (const order of unpaidOrders) {
      const isSale = order.orderType === "Sale";
      const orderedItems = isSale
        ? order.saleDetails?.orderedItems || []
        : order.rentalDetails?.orderedItems || [];
      const quantity = isSale
        ? order.saleDetails?.quantity || 1
        : order.rentalDetails?.quantity || 1;

      for (const item of orderedItems) {
        const name = item.char;
        ghostRelease[name] = (ghostRelease[name] || 0) + quantity;
      }
    }

    // Fetch all inventory items
    const allItems = await InventoryItem.find({})
      .sort({ type: 1, name: 1 })
      .lean();

    const snapshot = allItems.map((item) => {
      const releaseQty = ghostRelease[item.name] || 0;
      const bookedAfter = Math.max(0, item.quantityBooked - releaseQty);
      const availableBefore = item.quantityTotal - item.quantityBooked;
      const availableAfter = item.quantityTotal - bookedAfter;
      const isOverbooked = item.quantityBooked > item.quantityTotal;
      const willStillBeOverbooked = bookedAfter > item.quantityTotal;

      return {
        itemId: item.itemId,
        name: item.name,
        type: item.type,
        status: item.status,
        quantityTotal: item.quantityTotal,
        before: {
          quantityBooked: item.quantityBooked,
          quantityAvailable: availableBefore,
          isOverbooked,
        },
        after: {
          quantityBooked: bookedAfter,
          quantityAvailable: availableAfter,
          isOverbooked: willStillBeOverbooked,
        },
        ghostReleaseQty: releaseQty,
        changed: releaseQty > 0,
      };
    });

    // Summary stats
    const changedItems = snapshot.filter((i) => i.changed);
    const overbookedBefore = snapshot.filter((i) => i.before.isOverbooked);
    const overbookedAfter = snapshot.filter((i) => i.after.isOverbooked);

    return successHelper(
      res,
      {
        summary: {
          totalItems: snapshot.length,
          affectedItems: changedItems.length,
          unpaidOrdersWithGhostReservations: unpaidOrders.length,
          overbookedBefore: overbookedBefore.length,
          overbookedAfter: overbookedAfter.length,
        },
        items: snapshot,
      },
      "Inventory snapshot retrieved successfully",
      200
    );
  } catch (error) {
    console.error("Get Inventory Snapshot Error:", error);
    return errorHelper(res, error, "Failed to retrieve inventory snapshot", 500);
  }
};

const getItemOrderHistory = async (req, res) => {
  try {
    const { itemName } = req.params; // e.g., "A", "5", "#", "a"

    // Step 1: Find the inventory item (case-insensitive search)
    const item = await InventoryItem.findOne({ 
      name: { $regex: new RegExp(`^${itemName}$`, 'i') } // Case-insensitive exact match
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: `Item "${itemName}" not found in inventory`
      });
    }

    // Step 2: Find all orders containing this item (using the exact name from DB)
    const orders = await Order.find({
      $or: [
        { "saleDetails.orderedItems.char": item.name }, // Use exact name from DB
        { "rentalDetails.orderedItems.char": item.name }
      ]
    }).sort({ createdAt: -1 }); // Most recent first

    // Step 3: Format the response
    const orderHistory = orders.map(order => {
      const isSale = order.orderType === "Sale";
      const details = isSale ? order.saleDetails : order.rentalDetails;
      
      // Count how many times this item appears in the order (exact match)
      const itemCount = details.orderedItems.filter(
        item => item.char === item.name // Use exact match
      ).length;
      
      // Calculate total quantity (itemCount * quantity)
      const orderQuantity = details.quantity || 1;
      const totalQuantityBooked = itemCount * orderQuantity;

      // Build the response object
      const orderInfo = {
        // Order Identification
        orderId: order.orderId,
        orderType: order.orderType,
        orderDate: formatDateDDMMYY(order.createdAt, "API-OrderHistory"),
        
        // Status Information
        orderStatus: isSale ? order.orderStatus.sale : order.orderStatus.rental,
        paymentStatus: order.paymentStatus,
        
        // Quantity Information
        quantityBooked: totalQuantityBooked,
        breakdown: {
          timesInOrder: itemCount,
          orderQuantity: orderQuantity
        },
        
        // Customer Information
        customer: {
          name: order.customerDetails.fullName,
          email: order.customerDetails.email,
          phone: order.customerDetails.phoneNumber,
          city: order.customerDetails.city
        },
        
        // Financial Information
        totalOrderAmount: order.totalAmount || order.priceBreakdown?.grandTotal || 0,
        
        // Delivery Information
        deliveryMethod: order.deliveryMethod || "N/A"
      };

      // Add date-specific information based on order type
      if (isSale) {
        orderInfo.dates = {
          expectedDeliveryDate: order.saleDetails.expectedDeliveryDate 
            ? formatDateDDMMYY(order.saleDetails.expectedDeliveryDate, "API-OrderHistory")
            : "Not specified"
        };
      } else {
        orderInfo.dates = {
          eventDate: order.rentalDetails.eventDate 
            ? formatDateDDMMYY(order.rentalDetails.eventDate, "API-OrderHistory")
            : "Not specified",
          deliveryDate: order.rentalDetails.deliveryDate 
            ? formatDateDDMMYY(order.rentalDetails.deliveryDate, "API-OrderHistory")
            : "Not specified",
          deliveryTime: order.rentalDetails.deliveryTime || "Not specified",
          pickupDate: order.rentalDetails.pickupDate 
            ? formatDateDDMMYY(order.rentalDetails.pickupDate, "API-OrderHistory")
            : "Not specified",
          pickupTime: order.rentalDetails.pickupTime || "Not specified",
          rentalDuration: order.rentalDetails.rentalDuration || 1
        };
      }

      return orderInfo;
    });

    // Step 4: Calculate summary statistics
    const statistics = {
      totalOrders: orders.length,
      paidOrders: orders.filter(o => o.paymentStatus === "paid").length,
      unpaidOrders: orders.filter(o => o.paymentStatus === "unpaid").length,
      saleOrders: orders.filter(o => o.orderType === "Sale").length,
      rentalOrders: orders.filter(o => o.orderType === "Rental").length,
      totalQuantityBooked: orderHistory.reduce((sum, o) => sum + o.quantityBooked, 0),
      totalRevenue: orders
        .filter(o => o.paymentStatus === "paid")
        .reduce((sum, o) => sum + (o.totalAmount || o.priceBreakdown?.grandTotal || 0), 0)
    };

    // Step 5: Return formatted response
    return res.status(200).json({
      success: true,
      message: `Order history retrieved for item "${item.name}"`,
      data: {
        item: {
          name: item.name, // Show exact case from DB
          type: item.type,
          itemId: item.itemId,
          status: item.status,
          stock: {
            total: item.quantityTotal,
            booked: item.quantityBooked,
            available: item.quantityTotal - item.quantityBooked
          },
          pricing: {
            rentalPrice: item.rentalPrice,
            salePrice: item.salePrice,
            discount: item.discount
          }
        },
        summary: statistics,
        orders: orderHistory
      }
    });

  } catch (error) {
    console.error("Error fetching item order history:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve order history",
      error: error.message
    });
  }
};

module.exports = {
  createInventoryItem,
  getAllInventoryItems,
  getInventoryItemById,
  updateInventoryItem,
  deleteInventoryItem,
  checkAvailability,
  addStock,
  addOrRemoveStock,
  getAllSymbols,
  getItemOrderHistory,
  getInventorySnapshot
};
