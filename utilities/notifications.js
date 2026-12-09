const { sendEmail } = require("./email");
const { renderEmailTemplate } = require("./renderEmailTemplate");
const Notification = require("../models/notification");
const AdminSettings = require("../models/adminSettings");
const Admin = require("../models/admin");
const Order = require("../models/orders");
const InventoryItem = require("../models/inventoryItem");
const { filterAvailableDrivers } = require("./driverAvailability");
const { formatDateDDMMYY, isPastOrderByAmsterdam } = require("./dateTimeHelpers");

const AUTO_PICKUP_SUBJECT_MAX_LENGTH = 280;

/**
 * One Dutch sentence per item (shown in admin UI via notification.subject).
 * Mirrors doc: "Stock Update Alert: N units of 'X' … Current Available Stock: Y"
 */
const buildAutoPickupSubjectSentenceForItem = (d) => {
  const qty = d.quantityReleased;
  const char = d.char;
  const avail = d.availableAfter != null ? d.availableAfter : "onbekend";
  if (qty === 1) {
    return `1 eenheid van '${char}' is automatisch terug in voorraad gezet. Huidige beschikbare voorraad: ${avail}.`;
  }
  return `${qty} eenheden van '${char}' zijn automatisch terug in voorraad gezet. Huidige beschikbare voorraad: ${avail}.`;
};

/**
 * Dutch admin copy for auto pickup-day inventory release (one notification per order).
 */
const buildAutoPickupInventoryReleasedNotification = ({
  orderId,
  itemDetails = [],
  releasedAt: _releasedAt,
}) => {
  const itemSentences = itemDetails.map(buildAutoPickupSubjectSentenceForItem);

  let subject =
    itemSentences.length > 0
      ? `Voorraadmelding: ${itemSentences.join(" ")}`
      : `Voorraadmelding: automatische voorraadupdate voor bestelling ${orderId} op de ophaaldag.`;

  if (subject.length > AUTO_PICKUP_SUBJECT_MAX_LENGTH) {
    subject = `${subject.slice(0, AUTO_PICKUP_SUBJECT_MAX_LENGTH - 1)}…`;
  }

  const title = `Automatische inventarisvrijgave — ${orderId}`;

  const description = itemDetails
    .map((d) => {
      const qty = d.quantityReleased;
      const eenheid = qty === 1 ? "eenheid" : "eenheden";
      const avail =
        d.availableAfter != null ? d.availableAfter : "onbekend";
      return `${qty} ${eenheid} van "${d.char}" zijn automatisch vrijgegeven op de ophaaldag. Huidige beschikbare voorraad: ${avail}.`;
    })
    .join("\n");

  return { title, description, subject };
};

const ORDER_FIELDS_FOR_PAST_CHECK =
  "orderId orderType rentalDetails.deliveryDate rentalDetails.eventDate rentalDetails.pickupDate saleDetails.expectedDeliveryDate";

const getOrderForPastCheck = async (orderId) => {
  if (!orderId) return null;
  const order = await Order.findById(orderId).select(ORDER_FIELDS_FOR_PAST_CHECK).lean();
  return order || null;
};

const shouldSuppressForPastOrder = async ({ order = null, orderId = null }) => {
  const contextOrder = order || (orderId ? await getOrderForPastCheck(orderId) : null);
  if (!contextOrder) return { suppress: false, orderId: null };
  const suppress = isPastOrderByAmsterdam(contextOrder);
  return { suppress, orderId: contextOrder.orderId || orderId || null };
};

const createNotification = async (title, description, subject, orderId = null, type = "other") => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ orderId });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || orderId}`);
      return null;
    }

    const notification = new Notification({
      title,
      description,
      subject,
      orderId,
      type,
      recipientType: "admin",
      status: "unread",
    });

    await notification.save();
    console.log("✅ Admin notification created:", notification._id);
    return notification;
  } catch (error) {
    console.error("❌ Error creating notification:", error.message);
    throw error;
  }
};

const notifyAdminLowInventory = async (insufficientItems, order) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL || "admin@sirldital.com";
    
    const emailHTML = await renderEmailTemplate("lowInventoryAlert.ejs", {
      insufficientItems: insufficientItems.map(item => ({
        char: item.char,
        requested: item.requested,
        available: item.available
      })),
      orderId: order.orderId,
      customerName: order.customerDetails.fullName,
      customerEmail: order.customerDetails.email,
      orderType: order.orderType,
      city: order.customerDetails.city,
      year: new Date().getFullYear()
    });

    await sendEmail(
      adminEmail,
      `[WAARSCHUWING] Lage Voorraad voor Bestelling ${order.orderId}`,
      `Bestelling ${order.orderId} heeft onvoldoende voorraad. Controleer de HTML e-mail voor details.`,
      emailHTML,
      null,
      [],
      { order }
    );

    const insufficientSummary = insufficientItems.map((item) => `${item.char} (nodig: ${item.requested}, beschikbaar: ${item.available})`).join(", ");
    await createNotification(
      `Lage Voorraad Waarschuwing - Bestelling ${order.orderId}`,
      `Onvoldoende items voor bestelling: ${insufficientSummary}. Klant: ${order.customerDetails.fullName}`,
      `[WAARSCHUWING] Lage Voorraad voor Bestelling ${order.orderId}`,
      order._id,
      "low_inventory"
    );

    await updateOverbookedBannerNotification().catch(err => 
      console.error("Failed to update banner notification after low stock alert:", err.message)
    );

    console.log("✅ Admin notification sent for order:", order.orderId);
  } catch (error) {
    console.error("❌ Failed to send admin inventory notification:", error.message);
  }
};

const notifyOrderConfirmation = async (customer, order, totalAmount, pdfPath) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const emailHTML = await renderEmailTemplate("orderConfirmation.ejs", {
      customerName: customer.fullName,
      orderId: order.orderId,
      orderType: order.orderType,
      orderDate: formatDateDDMMYY(order.createdAt, "Email-OrderConfirmation"),
      totalAmount: totalAmount.toFixed(2),
      deliveryAddress: customer.deliveryAddress || "Niet opgegeven",
      city: customer.city,
      deliveryMethod: order.deliveryMethod || "Standaard Levering",
      year: new Date().getFullYear()
    });

    await sendEmail(
      customer.email,
      `Bestelling Bevestiging - ${order.orderId}`,
      `Uw bestelling ${order.orderId} is bevestigd.`,
      emailHTML,
      null,
      [
        {
          filename: `order_${order._id}.pdf`,
          path: pdfPath,
        },
      ],
      { order }
    );

    console.log("✅ Order confirmation sent to:", customer.email);
  } catch (error) {
    console.error("❌ Failed to send order confirmation:", error.message);
  }
};

const formatDate = (date) => {
  if (!date) return "N/A";
  return formatDateDDMMYY(date, "Email-formatDate");
};

const notifyDriverAssignment = async (driver, order) => {
  try {
    const templateData = {
      driverName: driver.fullName,
      orderId: order.orderId,
      orderType: order.orderType,
      customerName: order.customerDetails?.fullName || "Onbekend",
      customerPhone: order.customerDetails?.phoneNumber || "N/A",
      deliveryAddress: order.customerDetails?.deliveryAddress || "Niet opgegeven",
      city: order.customerDetails?.city || "Niet opgegeven",
      year: new Date().getFullYear(),
      orderedItems: order.orderType === "Rental"
        ? order.rentalDetails?.orderedItems || []
        : order.saleDetails?.orderedItems || []
    };

    if (order.orderType === "Rental") {
      templateData.deliveryDate = formatDate(order.rentalDetails?.deliveryDate);
      templateData.deliveryTime = order.rentalDetails?.deliveryTime || "N/A";
      templateData.pickupDate = formatDate(order.rentalDetails?.pickupDate);
      templateData.pickupTime = order.rentalDetails?.pickupTime || "N/A";
    } else {
      templateData.expectedDeliveryDate = formatDate(order.saleDetails?.expectedDeliveryDate);
    }

    const emailHTML = await renderEmailTemplate("driverAssignment.ejs", templateData);

    await sendEmail(
      driver.email,
      `Nieuwe Bestelling Toegewezen - ${order.orderId}`,
      `Bestelling ${order.orderId} is aan u toegewezen.`,
      emailHTML,
      null,
      [],
      { order, bypassPastOrderCheck: true }
    );

    await createDriverNotification(
      `Nieuwe Bestelling Toegewezen - ${order.orderId}`,
      `Bestelling ${order.orderId} is aan u toegewezen. Klant: ${order.customerDetails?.fullName}`,
      `Nieuwe Bestelling Toegewezen - ${order.orderId}`,
      order._id,
      driver._id,
      "driver_assignment"
    );

    console.log("✅ Driver assignment notification sent to:", driver.email);
  } catch (error) {
    console.error("❌ Failed to send driver assignment notification:", error.message);
  }
};

const notifyAllDriversUnassignedOrder = async (order, allDrivers) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    console.log(`📢 [UNASSIGNED ORDER] Starting notification process for order ${order.orderId}`);
    
    const isPostNL = 
      order.deliveryMethod === "PostNL" ||
      order.transportDetails?.deliveryCompany === "PostNL" ||
      order.transportDetails?.transportType === "PostNL" ||
      order.transportType === "PostNL";

    const isSelf =
      order.deliveryMethod === "Self" ||
      order.transportDetails?.deliveryCompany === "Self" ||
      order.transportDetails?.transportType === "Self";

    if (isPostNL) {
      console.log(`📦 [UNASSIGNED ORDER] Order ${order.orderId} uses PostNL delivery - skipping driver notifications`);
      return;
    }
    if (isSelf) {
      console.log(`📦 [UNASSIGNED ORDER] Order ${order.orderId} uses Self delivery - skipping driver notifications`);
      return;
    }
    
    let deliveryDate = null;
    let pickupDate = null;

    if (order.orderType === "Rental") {
      deliveryDate = order.rentalDetails?.deliveryDate || null;
      pickupDate = order.rentalDetails?.pickupDate || null;
    } else if (order.orderType === "Sale") {
      deliveryDate = order.saleDetails?.expectedDeliveryDate || null;
    }

    console.log(`📅 [UNASSIGNED ORDER] Order ${order.orderId} - Delivery Date: ${deliveryDate ? formatDateDDMMYY(deliveryDate, "Log-Delivery") : 'N/A'}, Pickup Date: ${pickupDate ? formatDateDDMMYY(pickupDate, "Log-Pickup") : 'N/A'}`);

    const availableDrivers = await filterAvailableDrivers(allDrivers, deliveryDate, null, pickupDate);

    if (availableDrivers.length === 0) {
      console.log(`⚠️ [UNASSIGNED ORDER] No available drivers found for order ${order.orderId}`);
      return;
    }

    console.log(`📋 [UNASSIGNED ORDER] Filtered ${availableDrivers.length} available drivers out of ${allDrivers.length} total drivers for order ${order.orderId}`);

    let notificationsSent = 0;
    let duplicatesSkipped = 0;

    for (const driver of availableDrivers) {
      try {
        const existing = await Notification.findOne({
          orderId: order._id,
          driverId: driver._id,
          type: "unassigned_order",
          recipientType: "driver",
        });
        if (existing) {
          console.log(`⏭️ [UNASSIGNED ORDER] Skipping driver ${driver.fullName} (${driver.email}) - already notified for order ${order.orderId}`);
          duplicatesSkipped++;
          continue;
        }

        let created = false;
        try {
          await createDriverNotification(
            `Niet-Toegewezen Bestelling - ${order.orderId}`,
            `Bestelling ${order.orderId} is beschikbaar. Klant: ${order.customerDetails?.fullName}. U kunt deze bestelling voor uzelf nemen!`,
            `Niet-Toegewezen Bestelling Beschikbaar - ${order.orderId}`,
            order._id,
            driver._id,
            "unassigned_order"
          );
          created = true;
        } catch (createErr) {
          const isDuplicateKey = createErr.code === 11000 || createErr.code === 11001;
          if (isDuplicateKey) {
            console.log(`⏭️ [UNASSIGNED ORDER] Skipping driver ${driver.fullName} (${driver.email}) - duplicate prevented by unique index (order ${order.orderId})`);
            duplicatesSkipped++;
            continue;
          }
          throw createErr;
        }

        if (!created) continue;

        const emailHTML = await renderEmailTemplate("unassignedOrder.ejs", {
          driverName: driver.fullName,
          orderId: order.orderId,
          orderType: order.orderType,
          customerName: order.customerDetails?.fullName || "Onbekend",
          city: order.customerDetails?.city || "Niet opgegeven",
          year: new Date().getFullYear()
        });

        await sendEmail(
          driver.email,
          `Niet-Toegewezen Bestelling Beschikbaar - ${order.orderId}`,
          `Bestelling ${order.orderId} is beschikbaar voor toewijzing.`,
          emailHTML,
          null,
          [],
          { order }
        );

        notificationsSent++;
        console.log(`✅ [UNASSIGNED ORDER] Notification sent to driver ${driver.fullName} (${driver.email}) for order ${order.orderId}`);
      } catch (err) {
        console.error(`❌ [UNASSIGNED ORDER] Failed to send notification to driver ${driver.email}:`, err.message);
      }
    }

    console.log(`✅ [UNASSIGNED ORDER] Process complete for order ${order.orderId}:`);
    console.log(`   - Notifications sent: ${notificationsSent}`);
    console.log(`   - Duplicates skipped: ${duplicatesSkipped}`);
    console.log(`   - Available drivers: ${availableDrivers.length}`);
  } catch (error) {
    console.error("❌ [UNASSIGNED ORDER] Failed to send unassigned order notifications:", error.message);
    console.error("❌ [UNASSIGNED ORDER] Error stack:", error.stack);
  }
};

const createDriverNotification = async (title, description, subject, orderId = null, driverId = null, type = "other") => {
  try {
    if (type !== "driver_assignment") {
      const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ orderId });
      if (suppress) {
        console.log(`🔕 Skipping notifications for past order ${logOrderId || orderId}`);
        return null;
      }
    }

    const notification = new Notification({
      title,
      description,
      subject,
      orderId,
      driverId,
      type,
      recipientType: "driver",
      status: "unread",
    });

    await notification.save();
    console.log("✅ Driver notification created:", notification._id);
    return notification;
  } catch (error) {
    console.error("❌ Error creating driver notification:", error.message);
    throw error;
  }
};

const notifyOrderDelivered = async (order, language = "en") => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const customerEmail = order.customerDetails?.email;
    const customerName = order.customerDetails?.fullName || "Klant";
    
    if (!customerEmail) {
      console.error("❌ No customer email found for order:", order.orderId);
      return;
    }

    const isCustom = order.saleDetails?.isCustom || false;

    const subjectNL = order.orderType === "Sale" && isCustom 
      ? "Uw aangepaste bestelling is afgeleverd"
      : "Uw Bestelling Is Succesvol Afgeleverd";

    const emailHTML = await renderEmailTemplate("orderDelivered.ejs", {
      language: language,
      customerName: customerName,
      orderId: order.orderId,
      orderType: order.orderType,
      isCustom: isCustom,
      deliveredDate: formatDateDDMMYY(new Date(), "Email-OrderDelivered"),
      year: new Date().getFullYear()
    });

    await sendEmail(
      customerEmail,
      subjectNL,
      `Uw bestelling ${order.orderId} is afgeleverd.`,
      emailHTML,
      null,
      [],
      { order }
    );

    console.log("✅ Order delivered notification sent to:", customerEmail);
  } catch (error) {
    console.error("❌ Failed to send order delivered notification:", error.message);
  }
};

const shouldSendAdminEmail = async (preferenceType) => {
  try {
    const admins = await Admin.find({});
    if (admins.length === 0) return false;

    for (const admin of admins) {
      const settings = await AdminSettings.findOne({ adminId: admin._id });
      
      if (!settings) {
        console.log(`⚠️ Admin ${admin._id} has no settings, defaulting to enabled for ${preferenceType}`);
        return true;
      }

      if (preferenceType === "newOrderReceived" && settings.emailPreferences.newOrderReceived) {
        console.log(`✅ Admin ${admin._id} has ${preferenceType} enabled`);
        return true;
      }
      if (preferenceType === "pickupReminder" && settings.emailPreferences.pickupReminderEmail) {
        console.log(`✅ Admin ${admin._id} has ${preferenceType} enabled`);
        return true;
      }
      if (preferenceType === "overduePickup" && settings.emailPreferences.overduePickupAlert) {
        console.log(`✅ Admin ${admin._id} has ${preferenceType} enabled`);
        return true;
      }
    }

    console.log(`📧 All admins have ${preferenceType} disabled, skipping email`);
    return false;
  } catch (error) {
    console.error("Error checking admin email preferences:", error);
    return false;
  }
};

function getOrderTypeInDutch(order) {
  if (order.orderType === "Sale") {
    return "Verkoop";
  } else if (order.orderType === "Rental") {
    return "Huur";
  }
  return "Bestelling";
}

const notifyAdminNewOrder = async (order) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const shouldSend = await shouldSendAdminEmail("newOrderReceived");
    if (!shouldSend) {
      console.log("📧 Admin email preference disabled for new order notifications");
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL || "admin@sirldital.com";
    const customerName = order.customerDetails?.fullName || "Onbekend";
    const customerEmail = order.customerDetails?.email || "N/A";
    const totalAmount = order.priceBreakdown?.grandTotal || order.totalAmount || 0;

    const emailHTML = await renderEmailTemplate("newOrderReceived.ejs", {
      orderId: order.orderId,
      orderType: order.orderType,
      customerName: customerName,
      customerEmail: customerEmail,
      totalAmount: totalAmount.toFixed(2),
      deliveryAddress: order.customerDetails?.deliveryAddress || "Niet opgegeven",
      city: order.customerDetails?.city || "Niet opgegeven",
      createdAt: formatDateDDMMYY(order.createdAt, "Email-NewOrder"),
      year: new Date().getFullYear()
    }).catch(() => {
      return `<h2>Nieuwe ${getOrderTypeInDutch(order)} Bestelling Ontvangen</h2>
        <p><strong>Bestelnummer:</strong> ${order.orderId}</p>
        <p><strong>Type:</strong> ${getOrderTypeInDutch(order)}</p>
        <p><strong>Klant:</strong> ${customerName}</p>
        <p><strong>E-mail:</strong> ${customerEmail}</p>
        <p><strong>Totaalbedrag:</strong> €${totalAmount.toFixed(2)}</p>
        <p><strong>Datum:</strong> ${formatDateDDMMYY(order.createdAt, "Email-Fallback")}</p>`;
    });

    await sendEmail(
      adminEmail,
      `Nieuwe ${getOrderTypeInDutch(order)} Bestelling Ontvangen - ${order.orderId}`,
      `Een nieuwe ${getOrderTypeInDutch(order)} bestelling is ontvangen van ${customerName}.`,
      emailHTML,
      null,
      [],
      { order }
    );

    console.log("✅ New order notification sent to admin:", adminEmail);
  } catch (error) {
    console.error("❌ Failed to send new order notification to admin:", error.message);
  }
};

const notifyAdminCustomQuoteRequested = async (order) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const shouldSend = await shouldSendAdminEmail("newOrderReceived");
    if (!shouldSend) {
      console.log("📧 Admin email preference disabled for custom quote notifications");
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL || "admin@sirldital.com";
    const customerName = order.customerDetails?.fullName || "Onbekend";
    const customerEmail = order.customerDetails?.email || "N/A";
    const customerPhone = order.customerDetails?.phoneNumber || "Niet opgegeven";
    const city = order.customerDetails?.city || "Niet opgegeven";
    const deliveryAddress = order.customerDetails?.deliveryAddress || "Niet opgegeven";
    const saleType = order.saleDetails?.saleType || "custom";
    const designType = order.saleDetails?.designType || null;
    const designDescription = order.saleDetails?.designDescription || null;
    const preferredColorsAndFonts = order.saleDetails?.preferredColorsAndFonts || null;

    const emailHTML = await renderEmailTemplate("customQuoteRequested.ejs", {
      orderId: order.orderId,
      customerName: customerName,
      customerEmail: customerEmail,
      customerPhone: customerPhone,
      city: city,
      deliveryAddress: deliveryAddress,
      saleType: saleType,
      designType: designType,
      designDescription: designDescription,
      preferredColorsAndFonts: preferredColorsAndFonts,
      createdAt: formatDateDDMMYY(order.createdAt, "Email-CustomQuote"),
      year: new Date().getFullYear()
    }).catch(() => {
      return `<h2>Nieuwe Aangepaste Offerte Aanvraag</h2>
        <p><strong>Bestelnummer:</strong> ${order.orderId}</p>
        <p><strong>Klant:</strong> ${customerName}</p>
        <p><strong>E-mail:</strong> ${customerEmail}</p>
        <p><strong>Telefoon:</strong> ${customerPhone}</p>
        <p><strong>Datum:</strong> ${formatDateDDMMYY(order.createdAt, "Email-Fallback")}</p>`;
    });

    await sendEmail(
      adminEmail,
      `Nieuwe Aangepaste Offerte Aanvraag - ${order.orderId}`,
      `Een nieuwe aangepaste bestelling is ontvangen van ${customerName}. Beoordeel en stel het betalingsbedrag in.`,
      emailHTML,
      null,
      [],
      { order }
    );

    console.log("✅ Custom quote requested notification sent to admin:", adminEmail);
  } catch (error) {
    console.error("❌ Failed to send custom quote requested notification to admin:", error.message);
  }
};

const notifyAdminPickupReminder = async (order) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const shouldSend = await shouldSendAdminEmail("pickupReminder");
    if (!shouldSend) {
      console.log("📧 Admin email preference disabled for pickup reminder notifications");
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL || "admin@sirldital.com";
    const pickupDate = order.rentalDetails?.pickupDate;
    const pickupTime = order.rentalDetails?.pickupTime || "Niet opgegeven";
    const customerName = order.customerDetails?.fullName || "Onbekend";
    const deliveryAddress = order.rentalDetails?.deliveryAddress || order.customerDetails?.deliveryAddress || "Niet opgegeven";

    if (!pickupDate) {
      return;
    }

    const emailHTML = await renderEmailTemplate("pickupReminder.ejs", {
      orderId: order.orderId,
      customerName: customerName,
      pickupDate: formatDateDDMMYY(pickupDate, "Email-PickupReminder"),
      pickupTime: pickupTime,
      deliveryAddress: deliveryAddress,
      city: order.customerDetails?.city || "Niet opgegeven",
      year: new Date().getFullYear()
    }).catch(() => {
      return `<h2>Ophaalherinnering</h2>
        <p><strong>Bestelnummer:</strong> ${order.orderId}</p>
        <p><strong>Klant:</strong> ${customerName}</p>
        <p><strong>Ophaaldatum:</strong> ${new Date(pickupDate).toLocaleDateString()}</p>
        <p><strong>Ophaaltijd:</strong> ${pickupTime}</p>
        <p><strong>Adres:</strong> ${deliveryAddress}</p>`;
    });

    await sendEmail(
      adminEmail,
      `Ophaalherinnering - Bestelling ${order.orderId}`,
      `Herinnering: Ophaaldatum gepland voor bestelling ${order.orderId} op ${new Date(pickupDate).toLocaleDateString()}`,
      emailHTML,
      null,
      [],
      { order }
    );

    console.log("✅ Pickup reminder sent to admin:", adminEmail);
  } catch (error) {
    console.error("❌ Failed to send pickup reminder to admin:", error.message);
  }
};

const notifyAdminOverduePickup = async (order) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    const shouldSend = await shouldSendAdminEmail("overduePickup");
    if (!shouldSend) {
      console.log("📧 Admin email preference disabled for overdue pickup notifications");
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL || "xxlichtletters@hostinger.com";
    const pickupDate = order.rentalDetails?.pickupDate;
    const customerName = order.customerDetails?.fullName || "Onbekend";
    const deliveryAddress = order.rentalDetails?.deliveryAddress || order.customerDetails?.deliveryAddress || "Niet opgegeven";

    if (!pickupDate) {
      return;
    }

    const emailHTML = await renderEmailTemplate("overduePickupAlert.ejs", {
      orderId: order.orderId,
      customerName: customerName,
      pickupDate: formatDateDDMMYY(pickupDate, "Email-PickupReminder"),
      deliveryAddress: deliveryAddress,
      city: order.customerDetails?.city || "Niet opgegeven",
      daysOverdue: Math.floor((new Date() - new Date(pickupDate)) / (1000 * 60 * 60 * 24)),
      year: new Date().getFullYear()
    }).catch(() => {
      return `<h2>Achterstallige Ophaalwaarschuwing</h2>
        <p><strong>Bestelnummer:</strong> ${order.orderId}</p>
        <p><strong>Klant:</strong> ${customerName}</p>
        <p><strong>Geplande Ophaaldatum:</strong> ${new Date(pickupDate).toLocaleDateString()}</p>
        <p><strong>Adres:</strong> ${deliveryAddress}</p>
        <p><strong>Status:</strong> Deze ophaaldatum is achterstallig!</p>`;
    });

    await sendEmail(
      adminEmail,
      `[WAARSCHUWING] Achterstallige Ophaaldatum - Bestelling ${order.orderId}`,
      `Waarschuwing: Ophaaldatum voor bestelling ${order.orderId} is achterstallig.`,
      emailHTML,
      null,
      [],
      { order }
    );

    console.log("✅ Overdue pickup alert sent to admin:", adminEmail);
  } catch (error) {
    console.error("❌ Failed to send overdue pickup alert to admin:", error.message);
  }
};

const updateOverbookedBannerNotification = async () => {
  try {
    const allInventoryItems = await InventoryItem.find({}).lean();

    const getItemTypeName = (type) => {
      switch (type) {
        case "Letter": return "Letter";
        case "Number": return "Nummer";
        case "Symbol": return "Symbool";
        case "Accessory": return "Accessoire";
        default: return "Item";
      }
    };

    const itemBlocks = [];

    for (const item of allInventoryItems) {
      const quantityTotal = item.quantityTotal || 0;
      const quantityBooked = item.quantityBooked || 0;
      const available = quantityTotal - quantityBooked;

      if (available >= 0) continue;

      const overbookedTotal = Math.abs(available);
      const itemTypeName = getItemTypeName(item.type);
      const itemLabel = `${itemTypeName} ${item.name}`;

      // Case-sensitive query — match exact char value
      const ordersWithItem = await Order.find({
        paymentStatus: "paid",
        $or: [
          { "saleDetails.orderedItems.char": item.name },
          { "rentalDetails.orderedItems.char": item.name },
          { "priceBreakdown.basePriceBreakdown.character": item.name }
        ]
      })
        .sort({ createdAt: -1 })
        .select("orderId orderType createdAt priceBreakdown.basePriceBreakdown saleDetails.orderedItems saleDetails.quantity saleDetails.expectedDeliveryDate rentalDetails.orderedItems rentalDetails.quantity rentalDetails.deliveryDate")
        .lean();

      // Build full list of orders with their quantities (newest first from DB query)
      const allOrderEntries = [];
      const seenOrderIds = new Set();

      for (const ord of ordersWithItem) {
        const orderId = ord.orderId || String(ord._id);

        if (seenOrderIds.has(orderId)) continue;
        seenOrderIds.add(orderId);

        // Case-sensitive quantity resolution
        const baseBreakdown = ord.priceBreakdown?.basePriceBreakdown || [];
        const baseLine = baseBreakdown.find(
          (line) => line.character && String(line.character) === String(item.name)
        );
        let orderQuantity = baseLine ? Number(baseLine.totalQuantity) || 0 : 0;

        if (orderQuantity <= 0) {
          const orderedItems = ord.orderType === "Sale"
            ? ord.saleDetails?.orderedItems || []
            : ord.rentalDetails?.orderedItems || [];
          const quantity = ord.orderType === "Sale"
            ? ord.saleDetails?.quantity || 1
            : ord.rentalDetails?.quantity || 1;
          const countInOrder = orderedItems.filter(
            (oi) => oi.char && String(oi.char) === String(item.name)
          ).length;
          orderQuantity = countInOrder * quantity;
        }

        if (orderQuantity <= 0) continue;

        const deliveryDate = ord.orderType === "Rental"
          ? ord.rentalDetails?.deliveryDate
          : ord.createdAt;
        const deliveryDateStr = deliveryDate
          ? (formatDateDDMMYY(new Date(deliveryDate)) || "—")
          : "—";

        allOrderEntries.push({ orderId, orderQuantity, deliveryDateStr });
      }

      // Only show the most recent orders whose quantities sum to overbookedTotal
      // Orders are sorted newest first - these are the ones that pushed stock negative
      const orderLines = [];
      let remainingToAccount = overbookedTotal;

      for (const entry of allOrderEntries) {
        if (remainingToAccount <= 0) break;
        const overbookedPortion = Math.min(entry.orderQuantity, remainingToAccount);
        remainingToAccount -= overbookedPortion;
        orderLines.push(`    - #${entry.orderId}: overboekt met ${overbookedPortion} stuks — bereid ${overbookedPortion} ${itemLabel} voor. (${entry.deliveryDateStr})`);
      }

      if (orderLines.length === 0) continue;

      const headerLine = `• ${itemLabel} is met ${overbookedTotal} stuks overboekt; de huidige voorraad is ${quantityTotal} stuks — bereid ${overbookedTotal} stuks voor van tevoren.`;
      itemBlocks.push([headerLine, ...orderLines].join("\n"));
    }

    // Clean up duplicate banners
    const existingBanners = await Notification.find({
      type: "banner",
      recipientType: "admin"
    });

    if (existingBanners.length > 1) {
      const bannersToDelete = existingBanners.slice(1);
      await Notification.deleteMany({
        _id: { $in: bannersToDelete.map(b => b._id) }
      });
    }

    if (itemBlocks.length === 0) {
      await Notification.deleteMany({
        type: "banner",
        recipientType: "admin"
      });
      return null;
    }

    // Separate each item block with a blank line for readability
    const description = itemBlocks.join("\n\n");

    let bannerNotification = await Notification.findOne({
      type: "banner",
      recipientType: "admin"
    });

    if (bannerNotification) {
      bannerNotification.title = "Overboekte Items Waarschuwing";
      bannerNotification.description = description;
      bannerNotification.subject = "Overboekte Items";
      bannerNotification.status = "unread";
      await bannerNotification.save();
    } else {
      bannerNotification = new Notification({
        title: "Overboekte Items Waarschuwing",
        description: description,
        subject: "Overboekte Items",
        type: "banner",
        recipientType: "admin",
        status: "unread"
      });
      await bannerNotification.save();
    }

    return bannerNotification;
  } catch (error) {
    console.error("❌ [BANNER UPDATE] Error updating overbooked banner notification:", error.message);
    throw error;
  }
};

const checkAndNotifyOverbookedItems = async (order) => {
  try {
    const { suppress, orderId: logOrderId } = await shouldSuppressForPastOrder({ order });
    if (suppress) {
      console.log(`🔕 Skipping notifications for past order ${logOrderId || order?._id}`);
      return;
    }

    if (!order || order.paymentStatus !== "paid") {
      return;
    }

    const orderedItems = order.orderType === "Sale"
      ? order.saleDetails?.orderedItems || []
      : order.rentalDetails?.orderedItems || [];

    if (orderedItems.length === 0) {
      return;
    }

    const quantity = order.orderType === "Sale"
      ? order.saleDetails?.quantity || 1
      : order.rentalDetails?.quantity || 1;

    const letterCounts = {};
    orderedItems.forEach(item => {
      const char = item.char?.toUpperCase();
      if (char) {
        letterCounts[char] = (letterCounts[char] || 0) + 1;
      }
    });

    for (const [char, countPerSet] of Object.entries(letterCounts)) {
      const inventoryItem = await InventoryItem.findOne({
        name: char,
        status: "Active"
      });

      if (!inventoryItem) {
        await Notification.create({
          title: `Letter ${char} niet in inventaris - ${order.orderId}`,
          description: `Bestelling ${order.orderId} heeft ${countPerSet * quantity} Letter ${char} geboekt, maar dit item bestaat niet in de inventaris.`,
          subject: `Item niet in inventaris: ${char}`,
          type: "low_inventory",
          recipientType: "admin",
          orderId: order._id,
          inventoryItemId: null,
          status: "unread",
          actionStatus: "pending"
        });
        continue;
      }

      const available = inventoryItem.quantityTotal - inventoryItem.quantityBooked;
      const totalRequested = countPerSet * quantity;

      // Only treat as overbooked when available quantity is negative
      if (available < 0) {
        const overbookedBy = Math.abs(available);

        const existingNotification = await Notification.findOne({
          type: "low_inventory",
          orderId: order._id,
          inventoryItemId: inventoryItem._id,
          status: "unread"
        });

        if (!existingNotification) {
          await Notification.create({
            title: `Letter ${char} Overboekt - ${order.orderId}`,
            description: `Bestelling ${order.orderId} heeft ${totalRequested} Letter ${char} geboekt; voorraad is negatief. Overboekt met ${overbookedBy} eenheden (totaal: ${inventoryItem.quantityTotal}, geboekt: ${inventoryItem.quantityBooked}).`,
            subject: `Overboekte Letter ${char}`,
            type: "low_inventory",
            recipientType: "admin",
            orderId: order._id,
            inventoryItemId: inventoryItem._id,
            status: "unread",
            actionStatus: "pending"
          });
          console.log(`✅ Low inventory notification created for Letter ${char} (overbooked by ${overbookedBy})`);
        }
      }
    }
  } catch (error) {
    console.error("❌ Error checking overbooked items:", error.message);
  }
};


// ============================================================================
// 🆕 REAL-TIME LOW STOCK / OVERBOOKED NOTIFICATION (THRESHOLD: 1)
// ============================================================================

/**
 * Checks a single inventory item for low stock (available ≤ 1) or overbooked (available < 0)
 * and creates notification + sends immediate email if needed.
 * 
 * @param {Object} inventoryItem - The inventory item document (with quantityTotal, quantityBooked)
 * @param {String} context - Optional context string for logging (e.g., "after reserve", "after delivery")
 */
const notifyLowStockOrOverbookedIfNeeded = async (inventoryItem, context = "") => {
  try {
    if (!inventoryItem) {
      console.log("⚠️ [REAL-TIME CHECK] No inventory item provided, skipping check");
      return;
    }

    const quantityTotal = inventoryItem.quantityTotal || 0;
    const quantityBooked = inventoryItem.quantityBooked || 0;
    const available = quantityTotal - quantityBooked;

    const logPrefix = context ? `[${context}]` : "[REAL-TIME CHECK]";
    console.log(`${logPrefix} Checking ${inventoryItem.type} "${inventoryItem.name}": Total=${quantityTotal}, Booked=${quantityBooked}, Available=${available}`);

    // Only notify if available ≤ 1 (low stock threshold)
    if (available > 1) {
      console.log(`${logPrefix} ✅ Stock OK for "${inventoryItem.name}" (available: ${available} > 1)`);
      return;
    }

    const isOverbooked = available < 0;
    const isLowStock = available <= 1 && available >= 0;

    if (!isOverbooked && !isLowStock) {
      return;
    }

    // Check if we already have a recent unread notification for this item to avoid spam
    const existingNotification = await Notification.findOne({
      type: "low_inventory",
      inventoryItemId: inventoryItem._id,
      recipientType: "admin",
      status: "unread",
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } // within last 24 hours
    });

    if (existingNotification) {
      console.log(`${logPrefix} ⏭️ Skipping notification for "${inventoryItem.name}" - recent unread notification exists (ID: ${existingNotification._id})`);
      return;
    }

    // Create notification
    const title = isOverbooked
      ? `⚠️ OVERBOEKT: ${inventoryItem.type} "${inventoryItem.name}"`
      : `⚠️ Lage Voorraad: ${inventoryItem.type} "${inventoryItem.name}"`;

    const description = isOverbooked
      ? `WAARSCHUWING: ${inventoryItem.type} "${inventoryItem.name}" is OVERBOEKT met ${Math.abs(available)} stuks! (Totaal: ${quantityTotal}, Geboekt: ${quantityBooked}). Status: ${inventoryItem.status}. Bereid extra voorraad voor bezorging.`
      : `Lage voorraad waarschuwing: ${inventoryItem.type} "${inventoryItem.name}" heeft momenteel ${available} beschikbaar (Totaal: ${quantityTotal}, Geboekt: ${quantityBooked}). Status: ${inventoryItem.status}. Vul de voorraad bij voordat er nieuwe bestellingen binnenkomen.`;

    await Notification.create({
      title,
      description,
      subject: isOverbooked ? "OVERBOEKT Item Waarschuwing" : "Lage Voorraad Waarschuwing",
      type: "low_inventory",
      recipientType: "admin",
      inventoryItemId: inventoryItem._id,
      status: "unread",
      actionStatus: "pending",
    });

    console.log(`${logPrefix} ✅ Notification created: "${title}"`);

    // Send immediate email to admin
    const adminEmail = process.env.ADMIN_EMAIL || "admin@sirldital.com";

    const emailHtml = `
      <h2>${isOverbooked ? "🚨 KRITIEKE WAARSCHUWING: Item Overboekt" : "⚠️ Lage Voorraad Waarschuwing"}</h2>
      <p><strong>${isOverbooked ? "OVERBOEKT" : "Lage voorraad"}</strong></p>
      <p>${inventoryItem.type} <strong>"${inventoryItem.name}"</strong> ${isOverbooked ? `is overboekt met <strong>${Math.abs(available)} stuks</strong>!` : `heeft momenteel <strong>${available} beschikbaar</strong>.`}</p>
      <br/>
      <p><strong>Item Details:</strong></p>
      <ul>
        <li><strong>Naam:</strong> ${inventoryItem.name}</li>
        <li><strong>Type:</strong> ${inventoryItem.type}</li>
        <li><strong>Status:</strong> ${inventoryItem.status}</li>
        <li><strong>Totale Voorraad:</strong> ${quantityTotal}</li>
        <li><strong>Geboekte Voorraad:</strong> ${quantityBooked}</li>
        <li><strong>Beschikbare Voorraad:</strong> ${available}</li>
        ${isOverbooked ? `<li><strong>Overboekt Met:</strong> ${Math.abs(available)} stuks</li>` : ""}
      </ul>
      <br/>
      <p><strong>${isOverbooked ? "URGENTE ACTIE VEREIST:" : "Actie Vereist:"}</strong> ${isOverbooked ? "Bereid extra voorraad voor bezorging." : "Vul de voorraad bij voordat er nieuwe bestellingen binnenkomen."}</p>
      <br/>
      <p>Met vriendelijke groet,<br/>XXL Lichtletters Systeem</p>
    `;

    await sendEmail(
      adminEmail,
      isOverbooked ? `🚨 KRITIEK: ${inventoryItem.type} "${inventoryItem.name}" Overboekt` : `⚠️ Lage Voorraad: ${inventoryItem.type} "${inventoryItem.name}"`,
      "",
      emailHtml
    ).catch(err => console.error(`${logPrefix} ❌ Failed to send email:`, err.message));

    console.log(`${logPrefix} ✅ Immediate email sent to: ${adminEmail}`);

    // Update overbooked banner if item is overbooked
    if (isOverbooked) {
      await updateOverbookedBannerNotification().catch(err =>
        console.error(`${logPrefix} ❌ Banner update failed:`, err.message)
      );
    }

  } catch (error) {
    console.error(`❌ [REAL-TIME CHECK] Error in notifyLowStockOrOverbookedIfNeeded:`, error.message);
  }
};

module.exports = {
  createNotification,
  buildAutoPickupInventoryReleasedNotification,
  createDriverNotification,
  notifyAdminLowInventory,
  notifyOrderConfirmation,
  notifyDriverAssignment,
  notifyAllDriversUnassignedOrder,
  notifyOrderDelivered,
  notifyAdminNewOrder,
  notifyAdminCustomQuoteRequested,
  notifyAdminPickupReminder,
  notifyAdminOverduePickup,
  updateOverbookedBannerNotification,
  checkAndNotifyOverbookedItems,
  shouldSendAdminEmail,
  notifyLowStockOrOverbookedIfNeeded,
};