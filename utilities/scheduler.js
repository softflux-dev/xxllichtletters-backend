const cron = require("node-cron");
const Order = require("../models/orders");
const InventoryItem = require("../models/inventoryItem");
const Notification = require("../models/notification");
const {
  createDriverNotification,
  createNotification,
  notifyAdminPickupReminder,
  notifyAdminOverduePickup,
  shouldSendAdminEmail,
  updateOverbookedBannerNotification,
  notifyLowStockOrOverbookedIfNeeded,
  buildAutoPickupInventoryReleasedNotification,
} = require("./notifications");
const { sendEmail } = require("./email");
const {
  formatDateDDMMYY,
  isPastOrderByAmsterdam,
  getAmsterdamStartOfDay,
  getAmsterdamEndOfDay,
} = require("./dateTimeHelpers");
const { releaseInventoryItems } = require("./orderPricing");

const updateOverdueOrderStatuses = async () => {
  try {
    console.log("🔁 Running overdue STATUS updater (no notifications)...");

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const overdueOrders = await Order.find({
      assignedDriver: { $ne: null },
      driverStatus: { $nin: ["delivered"] },
      deliveryStatus: { $ne: "overdue" },
      $or: [
        { "rentalDetails.deliveryDate": { $lt: today } },
        { "rentalDetails.pickupDate": { $lt: today } },
        { "saleDetails.expectedDeliveryDate": { $lt: today } },
      ],
    });

    let updated = 0;

    for (const order of overdueOrders) {
      order.deliveryStatus = "overdue";
      await order.save();
      updated++;
    }

    console.log(
      `✅ Overdue status updater finished. Updated ${updated} orders.`,
    );
  } catch (error) {
    console.error("❌ Error in overdue status updater:", error.message);
  }
};

const checkAndNotifyOverdueOrdersJob = async () => {
  try {
    console.log("⏰ Running scheduled overdue orders check...");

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
      paymentStatus: { $in: ["paid", "to_be_paid"] },
      "rentalDetails.pickupDate": { $lt: today },
      "orderStatus.rental": { $nin: ["completed", "closed"] },
      deliveryStatus: { $ne: "picked-up" },
    });

    let notificationsSent = 0;
    let statusUpdated = 0;
    let overduePickupAlertsSent = 0;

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
          "overdue_order",
        );
        notificationsSent++;
      }
    }

    // Send overdue pickup alerts (respects admin preferences) - ONLY ONCE PER ORDER
    for (const order of overduePickups) {
      if (isPastOrderByAmsterdam(order)) {
        continue;
      }
      // Check if we've already sent an overdue pickup alert for this order
      const existingAlert = await Notification.findOne({
        type: "overdue_pickup",
        orderId: order._id,
        recipientType: "admin",
      });

      // Only send if no previous alert exists
      if (!existingAlert) {
        await notifyAdminOverduePickup(order).catch((err) =>
          console.error("Overdue pickup alert failed:", err),
        );

        // Create a notification record to track that we've sent this alert
        await Notification.create({
          title: `Achterstallige Ophaaldatum - ${order.orderId}`,
          description: `Ophaaldatum voor bestelling ${order.orderId} is achterstallig.`,
          subject: "Achterstallige Ophaaldatum",
          type: "overdue_pickup",
          recipientType: "admin",
          orderId: order._id,
          status: "unread",
        });

        overduePickupAlertsSent++;
      }
    }

    console.log(
      `✅ Overdue notifications check completed. Found ${overdueOrders.length} overdue orders, ${overduePickups.length} overdue pickups, updated ${statusUpdated} statuses, sent ${notificationsSent} driver notifications, ${overduePickupAlertsSent} overdue pickup alerts.`,
    );
  } catch (error) {
    console.error(
      "❌ Error in overdue orders notification job:",
      error.message,
    );
  }
};

const checkAndNotifyTodaysDeliveriesJob = async () => {
  try {
    console.log("⏰ Running scheduled today's deliveries check...");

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

    let notificationsSent = 0;

    for (const order of todaysOrders) {
      if (isPastOrderByAmsterdam(order)) {
        continue;
      }
      if (order.assignedDriver) {
        const customerName = order.customerDetails?.fullName || "Unknown";
        const address =
          order.rentalDetails?.deliveryAddress ||
          order.customerDetails?.deliveryAddress ||
          "Not specified";
        const deliveryTime =
          order.rentalDetails?.deliveryTime || "Not specified";

        await createDriverNotification(
          `Upcoming Delivery - ${order.orderId}`,
          `Reminder: Order ${order.orderId} to ${customerName} at ${address} is scheduled for delivery today at ${deliveryTime}.`,
          `Today's Delivery Reminder`,
          order._id,
          order.assignedDriver._id,
          "upcoming_delivery",
        );
        notificationsSent++;
      }
    }

    console.log(
      `✅ Today's delivery notifications check completed. Found ${todaysOrders.length} orders, sent ${notificationsSent} notifications.`,
    );
  } catch (error) {
    console.error(
      "❌ Error in today's deliveries notification job:",
      error.message,
    );
  }
};

const checkUpcomingDeliveryPickupReminders = async () => {
  try {
    console.log("⏰ Running upcoming delivery/pickup reminders check...");

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const twoDaysLaterStart = new Date(today);
    twoDaysLaterStart.setDate(twoDaysLaterStart.getDate() + 2);
    twoDaysLaterStart.setHours(0, 0, 0, 0);

    const threeDaysLaterEnd = new Date(today);
    threeDaysLaterEnd.setDate(threeDaysLaterEnd.getDate() + 3);
    threeDaysLaterEnd.setHours(23, 59, 59, 999);

    const upcomingDeliveryOrders = await Order.find({
      paymentStatus: { $in: ["paid", "to_be_paid"] },
      $or: [
        {
          "rentalDetails.deliveryDate": {
            $gte: twoDaysLaterStart,
            $lte: threeDaysLaterEnd,
          },
          "orderStatus.rental": { $in: ["planned", "active"] },
        },
        {
          "saleDetails.expectedDeliveryDate": {
            $gte: twoDaysLaterStart,
            $lte: threeDaysLaterEnd,
          },
          "orderStatus.sale": { $in: ["new", "planned", "out-for-delivery"] },
        },
      ],
    });

    const upcomingPickupOrders = await Order.find({
      paymentStatus: { $in: ["paid", "to_be_paid"] },
      orderType: "Rental",
      "rentalDetails.pickupDate": {
        $gte: twoDaysLaterStart,
        $lte: threeDaysLaterEnd,
      },
      "orderStatus.rental": { $in: ["active"] },
    });

    const adminEmail =
      process.env.ADMIN_EMAIL || process.env.SMTP_USER || "admin@sirldital.com";
    let notificationsCreated = 0;

    for (const order of upcomingDeliveryOrders) {
      if (isPastOrderByAmsterdam(order)) {
        continue;
      }
      const deliveryDate =
        order.orderType === "Rental"
          ? order.rentalDetails?.deliveryDate
          : order.saleDetails?.expectedDeliveryDate;

      if (!deliveryDate) continue;

      const deliveryDateObj = new Date(deliveryDate);
      deliveryDateObj.setHours(0, 0, 0, 0);
      const daysUntilDelivery = Math.ceil(
        (deliveryDateObj - today) / (1000 * 60 * 60 * 24),
      );

      const existingNotification = await Notification.findOne({
        type: "delivery_reminder",
        orderId: order._id,
        status: "unread",
      });

      if (
        !existingNotification &&
        daysUntilDelivery >= 2 &&
        daysUntilDelivery <= 3
      ) {
        const customerName = order.customerDetails?.fullName || "Onbekend";
        const address =
          order.rentalDetails?.deliveryAddress ||
          order.customerDetails?.deliveryAddress ||
          "Niet opgegeven";
        const formattedDate = formatDateDDMMYY(
          deliveryDate,
          "Scheduler-DeliveryReminder",
        );

        const title = `Aankomende Levering - ${order.orderId}`;
        const description = `Bestelling ${order.orderId} voor ${customerName} moet worden afgeleverd op ${formattedDate} (over ${daysUntilDelivery} dagen). Adres: ${address}`;

        await Notification.create({
          title,
          description,
          subject: "Aankomende Levering",
          type: "delivery_reminder",
          recipientType: "admin",
          orderId: order._id,
          status: "unread",
        });

        const emailHtml = `
          <h2>${title}</h2>
          <p>${description}</p>
          <p><strong>Bestelling ID:</strong> ${order.orderId}</p>
          <p><strong>Klant:</strong> ${customerName}</p>
          <p><strong>Adres:</strong> ${address}</p>
          <p><strong>Leverdatum:</strong> ${formattedDate}</p>
          <p><strong>Type:</strong> ${order.orderType}</p>
          <br/>
          <p>Zorg ervoor dat de bestelling op tijd wordt voorbereid en afgeleverd.</p>
          <p>Met vriendelijke groet,<br/>XXL Lichtletters Systeem</p>
        `;

        await sendEmail(adminEmail, title, "", emailHtml, null, [], { order }).catch((err) =>
          console.error("Delivery reminder email failed:", err),
        );

        notificationsCreated++;
      }
    }

    for (const order of upcomingPickupOrders) {
      if (isPastOrderByAmsterdam(order)) {
        continue;
      }
      const pickupDate = order.rentalDetails?.pickupDate;

      if (!pickupDate) continue;

      const pickupDateObj = new Date(pickupDate);
      pickupDateObj.setHours(0, 0, 0, 0);
      const daysUntilPickup = Math.ceil(
        (pickupDateObj - today) / (1000 * 60 * 60 * 24),
      );

      const existingNotification = await Notification.findOne({
        type: "pickup_reminder",
        orderId: order._id,
        status: "unread",
      });

      if (
        !existingNotification &&
        daysUntilPickup >= 2 &&
        daysUntilPickup <= 3
      ) {
        // Check admin preferences before creating notification
        const shouldSend = await shouldSendAdminEmail("pickupReminder");
        if (!shouldSend) {
          console.log(
            `📧 Admin preference disabled: Pickup reminder notification skipped for order ${order.orderId}`,
          );
          continue;
        }

        const customerName = order.customerDetails?.fullName || "Onbekend";
        const address =
          order.rentalDetails?.deliveryAddress ||
          order.customerDetails?.deliveryAddress ||
          "Niet opgegeven";
        const formattedDate = formatDateDDMMYY(
          pickupDate,
          "Scheduler-PickupReminder",
        );

        const title = `Aankomende Ophaaldatum - ${order.orderId}`;
        const description = `Verhuurbestelling ${order.orderId} voor ${customerName} moet worden opgehaald op ${formattedDate} (over ${daysUntilPickup} dagen). Adres: ${address}`;

        await Notification.create({
          title,
          description,
          subject: "Aankomende Ophaaldatum",
          type: "pickup_reminder",
          recipientType: "admin",
          orderId: order._id,
          status: "unread",
        });

        // Use notifyAdminPickupReminder which respects admin email preferences
        await notifyAdminPickupReminder(order).catch((err) =>
          console.error("Pickup reminder email failed:", err),
        );

        notificationsCreated++;
      }
    }

    console.log(
      `✅ Delivery/pickup reminders check completed. Created ${notificationsCreated} new notifications.`,
    );
  } catch (error) {
    console.error(
      "❌ Error in delivery/pickup reminders check job:",
      error.message,
    );
  }
};

const autoProcessPickupDayRentalsJob = async () => {
  try {
    console.log("⏰ Running scheduled auto-pickup-day inventory release...");

    const amsterdamStart = getAmsterdamStartOfDay().toJSDate();
    const amsterdamEnd = getAmsterdamEndOfDay().toJSDate();

    const eligibleOrders = await Order.find({
      orderType: "Rental",
      paymentStatus: "paid",
      deliveryStatus: "delivered",
      "rentalDetails.pickupDate": { $gte: amsterdamStart, $lte: amsterdamEnd },
      "orderStatus.rental": { $nin: ["completed", "closed"] },
      autoPickupEnabled: { $ne: false },
      autoPickupReleaseApplied: { $ne: true },
    }).populate("assignedDriver", "fullName email");

    let processedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const order of eligibleOrders) {
      try {
        // Final guard for idempotency/safety.
        if (
          order.deliveryStatus === "picked-up" ||
          ["completed", "closed"].includes(order.orderStatus?.rental) ||
          order.autoPickupReleaseApplied === true
        ) {
          skippedCount++;
          continue;
        }

        const orderedItems = order.rentalDetails?.orderedItems || [];
        const quantity = order.rentalDetails?.quantity || 1;

        const releaseDetails = [];

        if (orderedItems.length > 0) {
          await releaseInventoryItems(orderedItems, quantity);
          for (const item of orderedItems) {
            try {
              const inventoryItem = await InventoryItem.findOne({
                name: item.char,
              });
              if (inventoryItem) {
                const availableAfter =
                  inventoryItem.quantityTotal - inventoryItem.quantityBooked;
                releaseDetails.push({
                  char: item.char,
                  quantityReleased: quantity,
                  availableAfter,
                });
                await notifyLowStockOrOverbookedIfNeeded(
                  inventoryItem,
                  "after release - auto pickup-day",
                );
              } else {
                releaseDetails.push({
                  char: item.char,
                  quantityReleased: quantity,
                  availableAfter: null,
                });
              }
            } catch (err) {
              console.error(
                `❌ Failed low-stock check after auto pickup for ${item.char}:`,
                err.message,
              );
              releaseDetails.push({
                char: item.char,
                quantityReleased: quantity,
                availableAfter: null,
              });
            }
          }
        }

        const now = new Date();
        order.autoPickupReleaseApplied = true;
        order.autoPickupReleasedAt = now;
        order.autoPickupReReservedAt = null;

        await order.save();
        processedCount++;

        if (releaseDetails.length > 0) {
          try {
            const { title, description, subject } =
              buildAutoPickupInventoryReleasedNotification({
                orderId: order.orderId,
                itemDetails: releaseDetails,
                releasedAt: now,
              });
            await createNotification(
              title,
              description,
              subject,
              order._id,
              "auto_pickup_inventory_released",
            );
          } catch (notifyErr) {
            console.error(
              `❌ Adminmelding na auto pickup-day mislukt voor ${order.orderId}:`,
              notifyErr.message,
            );
          }
        }

        console.log(
          `✅ Auto pickup-day processed for order ${order.orderId} (items: ${orderedItems.length}, quantity: ${quantity})`,
        );
      } catch (orderError) {
        failedCount++;
        console.error(
          `❌ Auto pickup-day failed for order ${order.orderId}:`,
          orderError.message,
        );
      }
    }

    await updateOverbookedBannerNotification().catch((err) =>
      console.error("❌ Auto pickup-day banner update failed:", err.message),
    );

    console.log(
      `✅ Scheduled auto-pickup-day release completed. Found ${eligibleOrders.length}, processed ${processedCount}, skipped ${skippedCount}, failed ${failedCount}.`,
    );
  } catch (error) {
    console.error(
      "❌ Error in scheduled auto-pickup-day release job:",
      error.message,
    );
  }
};

// ============================================================================
// 🆕 LOW STOCK INVENTORY CHECK - WEEKLY RUN (THRESHOLD: 1)
// Runs every Monday at 9:00 AM Amsterdam time
// Sends ONE consolidated email with all low stock & overbooked items
// ============================================================================

/**
 * Deletes all existing low_inventory notifications
 * This runs BEFORE the check to ensure fresh notifications
 */
const deleteOldLowStockNotifications = async () => {
  try {
    console.log("\n🗑️  ===== DELETING OLD LOW STOCK NOTIFICATIONS =====");
    
    const deletedCount = await Notification.deleteMany({
      type: "low_inventory",
      recipientType: "admin",
    });

    console.log(`✅ Deleted ${deletedCount.deletedCount} old low_inventory notifications`);
    console.log("🗑️  ===== DELETION COMPLETE =====\n");
  } catch (error) {
    console.error("❌ Error deleting old low stock notifications:", error.message);
  }
};

/**
 * Checks ALL inventory items (Active + Inactive) for low stock
 * Threshold: available ≤ 1 (changed from 3)
 * Sends ONE consolidated email to admin with all items
 */
const checkLowStockInventory = async () => {
  try {
    console.log("\n📦 ===== WEEKLY LOW STOCK INVENTORY CHECK START =====");
    console.log("⏰ Time:", new Date().toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" }));
    
    // ✅ CHANGED: Threshold from 3 to 1
    const LOW_STOCK_THRESHOLD = 1;
    console.log(`📊 Threshold: ${LOW_STOCK_THRESHOLD} or less (changed from 3 to 1)`);

    // ✅ Fetch ALL inventory items (both Active AND Inactive)
    const allInventoryItems = await InventoryItem.find({}).lean();
    console.log(`📋 Total inventory items to check: ${allInventoryItems.length}`);

    let lowStockItems = [];
    let overbookedItems = [];
    let notificationsSent = 0;

    for (const item of allInventoryItems) {
      const quantityTotal = item.quantityTotal || 0;
      const quantityBooked = item.quantityBooked || 0;
      const available = quantityTotal - quantityBooked;

      console.log(`\n🔍 Checking: ${item.name} (${item.type}) [${item.status}]`);
      console.log(`   📊 Total: ${quantityTotal} | Booked: ${quantityBooked} | Available: ${available}`);

      // ✅ Low stock when available ≤ 1; overbooked only when available is negative
      if (available <= LOW_STOCK_THRESHOLD) {
        const isOverbooked = available < 0;
        
        if (isOverbooked) {
          console.log(`   🚨 OVERBOOKED! Available: ${available}`);
          overbookedItems.push({
            name: item.name,
            type: item.type,
            status: item.status,
            quantityTotal,
            quantityBooked,
            available,
            overbookedAmount: Math.abs(available),
          });
        } else {
          console.log(`   ⚠️  LOW STOCK! Available (${available}) ≤ Threshold (${LOW_STOCK_THRESHOLD})`);
          lowStockItems.push({
            name: item.name,
            type: item.type,
            status: item.status,
            quantityTotal,
            quantityBooked,
            available,
          });
        }

        // Create notification (one per item)
        const title = isOverbooked
          ? `⚠️ OVERBOEKT: ${item.type} "${item.name}"`
          : `⚠️ Lage Voorraad: ${item.type} "${item.name}"`;

        const description = isOverbooked
          ? `WAARSCHUWING: ${item.type} "${item.name}" is OVERBOEKT met ${Math.abs(available)} stuks! (Totaal: ${quantityTotal}, Geboekt: ${quantityBooked}). Status: ${item.status}. Bereid extra voorraad voor bezorging.`
          : `Lage voorraad waarschuwing: ${item.type} "${item.name}" heeft momenteel ${available} beschikbaar (Totaal: ${quantityTotal}, Geboekt: ${quantityBooked}). Status: ${item.status}. Vul de voorraad bij voordat er nieuwe bestellingen binnenkomen.`;

        try {
          await Notification.create({
            title,
            description,
            subject: isOverbooked ? "OVERBOEKT Item Waarschuwing" : "Lage Voorraad Waarschuwing",
            type: "low_inventory",
            recipientType: "admin",
            inventoryItemId: item._id,
            status: "unread",
            actionStatus: "pending",
          });

          notificationsSent++;
          console.log(`   ✅ Notification created: "${title}"`);
        } catch (notifError) {
          console.error(`   ❌ Failed to create notification for ${item.name}:`, notifError.message);
        }
      } else {
        console.log(`   ✅ Stock OK (available: ${available} > threshold: ${LOW_STOCK_THRESHOLD})`);
      }
    }

    console.log("\n📊 ===== WEEKLY LOW STOCK CHECK SUMMARY =====");
    console.log(`✅ Items checked: ${allInventoryItems.length}`);
    console.log(`⚠️  Low stock items found: ${lowStockItems.length}`);
    console.log(`🚨 Overbooked items found: ${overbookedItems.length}`);
    console.log(`📧 Notifications created: ${notificationsSent}`);

    // ✅ NEW: Send ONE consolidated email to admin
    if (lowStockItems.length > 0 || overbookedItems.length > 0) {
      const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "admin@sirldital.com";

      // Build consolidated email HTML
      let emailHtml = `
        <h2>📦 Weekoverzicht: Lage Voorraad & Overboekingen</h2>
        <p><strong>Datum:</strong> ${new Date().toLocaleDateString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "long", year: "numeric", month: "long", day: "numeric" })}</p>
        <br/>
      `;

      if (overbookedItems.length > 0) {
        emailHtml += `
          <h3>🚨 Overboekte Items (${overbookedItems.length})</h3>
          <p>De volgende items zijn OVERBOEKT en vereisen urgente actie:</p>
          <table border="1" cellpadding="8" cellspacing="0" style="border-collapse: collapse; width: 100%;">
            <thead>
              <tr style="background-color: #f44336; color: white;">
                <th>Item</th>
                <th>Type</th>
                <th>Status</th>
                <th>Totaal</th>
                <th>Geboekt</th>
                <th>Beschikbaar</th>
                <th>Overboekt Met</th>
              </tr>
            </thead>
            <tbody>
        `;

        overbookedItems.forEach(item => {
          emailHtml += `
            <tr>
              <td><strong>"${item.name}"</strong></td>
              <td>${item.type}</td>
              <td>${item.status}</td>
              <td>${item.quantityTotal}</td>
              <td>${item.quantityBooked}</td>
              <td style="color: red; font-weight: bold;">${item.available}</td>
              <td style="color: red; font-weight: bold;">${item.overbookedAmount} stuks</td>
            </tr>
          `;
        });

        emailHtml += `
            </tbody>
          </table>
          <p><strong style="color: red;">⚠️ URGENTE ACTIE VEREIST:</strong> Bereid extra voorraad voor bezorging.</p>
          <br/>
        `;
      }

      if (lowStockItems.length > 0) {
        emailHtml += `
          <h3>⚠️ Lage Voorraad Items (${lowStockItems.length})</h3>
          <p>De volgende items hebben lage voorraad (≤ 1 beschikbaar):</p>
          <table border="1" cellpadding="8" cellspacing="0" style="border-collapse: collapse; width: 100%;">
            <thead>
              <tr style="background-color: #ff9800; color: white;">
                <th>Item</th>
                <th>Type</th>
                <th>Status</th>
                <th>Totaal</th>
                <th>Geboekt</th>
                <th>Beschikbaar</th>
              </tr>
            </thead>
            <tbody>
        `;

        lowStockItems.forEach(item => {
          emailHtml += `
            <tr>
              <td><strong>"${item.name}"</strong></td>
              <td>${item.type}</td>
              <td>${item.status}</td>
              <td>${item.quantityTotal}</td>
              <td>${item.quantityBooked}</td>
              <td style="color: orange; font-weight: bold;">${item.available}</td>
            </tr>
          `;
        });

        emailHtml += `
            </tbody>
          </table>
          <p><strong>Actie Vereist:</strong> Vul de voorraad bij voordat er nieuwe bestellingen binnenkomen.</p>
          <br/>
        `;
      }

      emailHtml += `
        <p>Met vriendelijke groet,<br/>XXL Lichtletters Systeem</p>
      `;

      try {
        await sendEmail(
          adminEmail,
          `📦 Weekoverzicht: Lage Voorraad & Overboekingen (${lowStockItems.length + overbookedItems.length} items)`,
          "",
          emailHtml
        );

        console.log(`✅ Consolidated weekly email sent to: ${adminEmail}`);
      } catch (emailError) {
        console.error(`❌ Failed to send consolidated email:`, emailError.message);
      }
    } else {
      console.log("✅ No low stock or overbooked items found - no email sent");
    }

    if (lowStockItems.length > 0) {
      console.log("\n⚠️  LOW STOCK ITEMS LIST:");
      lowStockItems.forEach((item, index) => {
        console.log(`   ${index + 1}. ${item.type} "${item.name}" - Available: ${item.available} [${item.status}]`);
      });
    }

    if (overbookedItems.length > 0) {
      console.log("\n🚨 OVERBOOKED ITEMS LIST:");
      overbookedItems.forEach((item, index) => {
        console.log(`   ${index + 1}. ${item.type} "${item.name}" - Available: ${item.available} (OVERBOOKED BY ${item.overbookedAmount}!) [${item.status}]`);
      });
    }

    console.log("📦 ===== WEEKLY LOW STOCK CHECK COMPLETE =====\n");

    // Update overbooked banner if any overbooked items found
    if (overbookedItems.length > 0) {
      const { updateOverbookedBannerNotification } = require("./notifications");
      await updateOverbookedBannerNotification().catch((err) =>
        console.error("❌ Banner update failed:", err.message),
      );
    }

  } catch (error) {
    console.error("❌ Error in weekly low stock inventory check:", error.message);
    console.error("❌ Stack trace:", error.stack);
  }
};

// ============================================================================
// MAIN SCHEDULER FUNCTION
// ============================================================================

const startScheduledJobs = () => {
  // Auto process pickup-day rentals — every 15 minutes, Europe/Amsterdam (idempotent per order)
  cron.schedule("*/15 * * * *", autoProcessPickupDayRentalsJob, {
    scheduled: true,
    timezone: "Europe/Amsterdam",
  });
  console.log(
    "✅ Scheduled: Auto pickup-day rentals — every 15 minutes (Europe/Amsterdam)",
  );

  // Overdue orders check - Daily at 10:00 AM
  cron.schedule("0 10 * * *", checkAndNotifyOverdueOrdersJob, {
    scheduled: true,
    timezone: "Europe/Amsterdam",
  });
  console.log("✅ Scheduled: Overdue orders check - Daily at 10:00 AM");

  // Delivery/pickup reminders - Daily at 10:00 AM
  cron.schedule("0 10 * * *", checkUpcomingDeliveryPickupReminders, {
    scheduled: true,
    timezone: "Europe/Amsterdam",
  });
  console.log("✅ Scheduled: Delivery/pickup reminders - Daily at 10:00 AM");

  // ============================================================================
  // 🚀 WEEKLY LOW STOCK CHECK - PRODUCTION MODE
  // Runs every Monday at 9:00 AM Amsterdam time
  // Threshold: 1 (changed from 3)
  // Sends ONE consolidated email per week
  // ============================================================================
  
  console.log("\n🚀 ===== PRODUCTION MODE: WEEKLY LOW STOCK CHECK =====");
  console.log("📦 Low Stock Check: Every Monday at 9:00 AM Amsterdam time");
  console.log("🗑️  Old Notifications Deletion: Every Monday at 8:50 AM Amsterdam time");
  console.log("📊 Threshold: available ≤ 1 (changed from 3)");
  console.log("📧 Email: ONE consolidated weekly email to admin");
  
  // Delete old low stock notifications at 8:50 AM every Monday (10 minutes before check)
  cron.schedule("50 8 * * 1", deleteOldLowStockNotifications, {
    scheduled: true,
    timezone: "Europe/Amsterdam",
  });
  console.log("✅ Scheduled: Delete old low stock notifications - Every Monday at 8:50 AM");

  // Check low stock at 9:00 AM every Monday
  cron.schedule("0 9 * * 1", checkLowStockInventory, {
    scheduled: true,
    timezone: "Europe/Amsterdam",
  });
  console.log("✅ Scheduled: Low stock inventory check - Every Monday at 9:00 AM");

  // ============================================================================

  // Run banner update immediately on startup
  console.log("🔄 Running initial banner update...");
  updateOverbookedBannerNotification().catch((err) =>
    console.error("❌ Error in initial banner update:", err.message),
  );

  // Run banner update every 8 seconds
  cron.schedule(
    "*/8 * * * * *",
    async () => {
      try {
        await updateOverbookedBannerNotification();
      } catch (error) {
        console.error("❌ Error in scheduled banner update:", error.message);
      }
    },
    {
      scheduled: true,
      timezone: "Europe/Amsterdam",
    },
  );
  console.log(
    "✅ Scheduled: Overbooked banner notification - Every 8 seconds",
  );

  console.log("\n🚀 All scheduled notification jobs started successfully");
  console.log("🚀 PRODUCTION MODE: Weekly low stock checks (Monday 9:00 AM, threshold: 1)");
  console.log("🗑️  Old notifications deleted weekly (Monday 8:50 AM)");
  console.log("📧 Consolidated weekly email sent to admin\n");
};

module.exports = {
  startScheduledJobs,
  checkAndNotifyOverdueOrdersJob,
  checkAndNotifyTodaysDeliveriesJob,
  autoProcessPickupDayRentalsJob,
  checkLowStockInventory,
  checkUpcomingDeliveryPickupReminders,
  deleteOldLowStockNotifications,
};