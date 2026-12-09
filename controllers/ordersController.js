const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
const Order = require("../models/orders");
const mongoose = require("mongoose");
const { successHelper, errorHelper } = require("../utilities/helpers");
const { sendEmail } = require("../utilities/email");
const { generateQuotePDF } = require("../utilities/pdfGenerator");
const { renderEmailTemplate } = require("../utilities/renderEmailTemplate");
const InventoryItem = require("../models/inventoryItem");
const Driver = require("../models/driver");
const TransportSettings = require("../models/transportSettings");
const { DateTime } = require("luxon");
const path = require('path');
const ejs = require('ejs');
const {
  getAmsterdamDateTime,
  getAmsterdamDate,
  toAmsterdamDateTime,
  safeAssignISO,
  getCalendarDateKey,
  validateTimeFormat,
  getAmsterdamStartOfDay,
  parseDDMMYYToISO,
  toISODate,
  isValidDDMMYYFormat,
  formatDateDDMMYY,
  isPastOrderByAmsterdam,
} = require("../utilities/dateTimeHelpers");
const {
  notifyOrderConfirmation,
  createNotification,
  notifyDriverAssignment,
  notifyAllDriversUnassignedOrder,
  checkAndNotifyOverbookedItems,
  shouldSendAdminEmail,
  notifyLowStockOrOverbookedIfNeeded,
} = require("../utilities/notifications");
const {
  validateInventoryAvailability,
  calculateOrderTotal,
  reserveInventoryItems,
  releaseInventoryItems,
  shouldSkipInventoryReleaseAfterAutoPickupDay,
} = require("../utilities/orderPricing");
const {
  calculatePostNLCost,
  calculateOnDeliveryCostByCoordinates,
} = require("../utilities/deliveryCalculation");
const {
  createPaymentIntent,
  getPaymentIntentStatus,
} = require("../utilities/stripePayment");

const isOrderClosed = (order) => {
  const status =
    order.orderType === "Sale"
      ? order.orderStatus?.sale
      : order.orderStatus?.rental;
  return status === "closed";
};

const getPaymentLink = (orderId) => {
  const baseUrl =
    process.env.NODE_ENV === "staging"
      ? "https://staging.xxllichtletters.nl/portaal/afrekenen"
      : "https://xxllichtletters.nl/portaal/afrekenen";
  return `${baseUrl}/${orderId}`;
};

// const renderEmailTemplate = async (templateName, data) => {
//   console.log('🎨 RENDERING EMAIL TEMPLATE');
//   console.log('  - Template name:', templateName);
//   console.log('  - Data keys:', Object.keys(data));

//   try {
//     const templatePath = path.join(__dirname, '../views', `${templateName}.ejs`);
//     console.log('  - Template path:', templatePath);
//     console.log('  - Rendering template...');

//     const html = await ejs.renderFile(templatePath, data);

//     console.log('  ✅ Template rendered successfully');
//     console.log('  - HTML length:', html.length, 'characters');
//     console.log('  - HTML preview (first 100 chars):', html.substring(0, 100));

//     return html;
//   } catch (error) {
//     console.log('  ❌ Template rendering failed');
//     console.log('  - Error message:', error.message);
//     console.log('  - Error stack:', error.stack);
//     throw error;
//   }
// };


const groups = {
  letters: "A-Za-z",
  numbers: "0-9",
  symbols: "!@#$%^&*()_+\\-={}\\[\\]:\";'<>?./|`~",
};

const selectedItemMap = {
  "Letter (A,B,C)": ["letters"],
  "Number (1,2,3)": ["numbers"],
  "Symbol (#,%)": ["symbols"],
  "Letters + Numbers": ["letters", "numbers"],
  "Letters + Symbols": ["letters", "symbols"],
  "Numbers + Symbols": ["numbers", "symbols"],
  All: ["letters", "numbers", "symbols"],
};

const buildRegex = (selectedGroups) => {
  let pattern = "";

  selectedGroups.forEach((group) => {
    pattern += groups[group];
  });

  return new RegExp(`^[${pattern}]+$`);
};

const validateCharacters = (enteredItem, selectedItems) => {
  if (!selectedItems || selectedItems.length === 0) {
    return false;
  }

  const allAllowedGroups = new Set();

  selectedItems.forEach((selectedLabel) => {
    const selectedGroups = selectedItemMap[selectedLabel];
    if (selectedGroups) {
      selectedGroups.forEach((group) => allAllowedGroups.add(group));
    }
  });

  if (allAllowedGroups.size === 0) {
    return false;
  }

  const cleanedItem = enteredItem.replace(/[,\s]/g, "");
  const regex = buildRegex(Array.from(allAllowedGroups));
  return regex.test(cleanedItem);
};

// ============================================================================
// FIXED: requestQuote function with transport cost calculation for custom orders
// ============================================================================
// 
// KEY CHANGES:
// 1. Added transport cost calculation for custom orders
// 2. Added comprehensive logging for custom order transport calculation
// 3. Ensures priceBreakdown includes transportBreakdown even for custom orders
// ============================================================================

const requestQuote = async (req, res) => {
  try {
    const {
      fullName,
      email,
      phoneNumber,
      city,
      deliveryAddress,
      orderType,        // ← These are now available
      saleDetails,
      rentalDetails,
      deliveryMethod,   // ← These are now available
      language: rawLanguage,
      isIndoor,
      paymentStatus: rawPaymentStatus,
    } = req.body;

    console.log(req.body, "=========================== REQ.BODY ========================")

    // Coordinates required for all delivery methods except PostNL (Self tracks distance too)
    const needsCoordinates =
      (orderType === "Sale") ||
      (orderType === "Rental" && deliveryMethod !== "PostNL");

    if (needsCoordinates) {
      const lat = req.body.lat || req.body.customerDetails?.lat;
      const long = req.body.long || req.body.customerDetails?.long;

      if (!lat || !long) {
        return errorHelper(
          res,
          null,
          "Bezorgcoördinaten (lat/long) zijn verplicht voor deze bestelling.",
          400
        );
      }

      // Validate coordinate format
      if (typeof lat !== 'number' || typeof long !== 'number') {
        return errorHelper(
          res,
          null,
          "Ongeldige coördinaten. Lat en Long moeten numerieke waarden zijn.",
          400
        );
      }

      // Validate coordinate ranges
      if (lat < -90 || lat > 90 || long < -180 || long > 180) {
        return errorHelper(
          res,
          null,
          "Coördinaten buiten geldig bereik. Lat moet tussen -90 en 90 zijn, Long tussen -180 en 180.",
          400
        );
      }
    }

    // 🛡️ SECURITY: Warn if frontend tries to send orderId or _id (should never happen)
    if (req.body.orderId) {
      console.warn(`⚠️ [SECURITY] Frontend sent orderId in request body: "${req.body.orderId}" - THIS WILL BE IGNORED`);
    }
    if (req.body._id) {
      console.warn(`⚠️ [SECURITY] Frontend sent _id in request body: "${req.body._id}" - THIS WILL BE IGNORED`);
    }

    const finalLanguage = rawLanguage || "en";

    console.log('🚀 ===== STARTING REQUEST QUOTE PROCESS =====');
    console.log('📅 Timestamp:', new Date().toISOString());

    // ✅ ============================================================
    // ✅ CONVERT DATES TO ISO FORMAT (YYYY-MM-DD)
    // ✅ This must happen BEFORE any date validations
    // ✅ ============================================================

    console.log('📅 ===== DATE FORMAT CONVERSION =====');

    if (orderType === "Rental" && rentalDetails) {
      console.log('📅 Original rental dates received:', {
        eventDate: rentalDetails.eventDate,
        pickupDate: rentalDetails.pickupDate,
        deliveryDate: rentalDetails.deliveryDate
      });

      if (rentalDetails.eventDate) {
        rentalDetails.eventDate = parseDDMMYYToISO(rentalDetails.eventDate, 'eventDate');
      }
      if (rentalDetails.pickupDate) {
        rentalDetails.pickupDate = parseDDMMYYToISO(rentalDetails.pickupDate, 'pickupDate');
      }
      if (rentalDetails.deliveryDate) {
        rentalDetails.deliveryDate = parseDDMMYYToISO(rentalDetails.deliveryDate, 'deliveryDate');
      }

      console.log('📅 Converted rental dates to ISO:', {
        eventDate: rentalDetails.eventDate,
        pickupDate: rentalDetails.pickupDate,
        deliveryDate: rentalDetails.deliveryDate
      });
    }

    if (orderType === "Sale" && saleDetails?.expectedDeliveryDate) {
      console.log('📅 Original sale delivery date:', saleDetails.expectedDeliveryDate);
      const convertedSaleExpectedDate = parseDDMMYYToISO(
        saleDetails.expectedDeliveryDate,
        'saleExpectedDeliveryDate'
      );
      // If the frontend sends a timezone-shifted ISO datetime from a date-only picker
      // (e.g. selected 11th -> "2026-03-10T19:00:00.000Z"), normalize it back to
      // the intended calendar date before persistence.
      let normalizedIsoDateFromDateTime = null;
      if (!convertedSaleExpectedDate && typeof saleDetails.expectedDeliveryDate === "string") {
        const parsedIsoDateTime = DateTime.fromISO(saleDetails.expectedDeliveryDate, { zone: "utc" });
        if (parsedIsoDateTime.isValid && saleDetails.expectedDeliveryDate.includes("T")) {
          normalizedIsoDateFromDateTime = parsedIsoDateTime.plus({ hours: 12 }).toISODate();
        }
      }
      saleDetails.expectedDeliveryDate =
        convertedSaleExpectedDate ||
        normalizedIsoDateFromDateTime ||
        saleDetails.expectedDeliveryDate;
      console.log('📅 Converted sale delivery date to ISO:', saleDetails.expectedDeliveryDate);
    }

    console.log('✅ Date conversion complete\n');


    if (!fullName || !email || !phoneNumber || !city || !orderType) {
      return errorHelper(res, null, "Geef alle vereiste klantgegevens op", 400);
    }

    const allowedCreationStatuses = ["unpaid", "to_be_paid"];
    const paymentStatus = allowedCreationStatuses.includes(rawPaymentStatus)
      ? rawPaymentStatus
      : rawPaymentStatus === undefined || rawPaymentStatus === null
        ? "unpaid"
        : null;

    if (paymentStatus === null) {
      return errorHelper(
        res,
        null,
        `Ongeldige betaalstatus "${rawPaymentStatus}". Toegestane waarden bij aanmaken: unpaid, to_be_paid`,
        400
      );
    }

    const isAdminRequest = !!req.user;
    // #region agent log
    fetch('http://127.0.0.1:7621/ingest/0a8cef53-e0b1-4d15-aabd-8e84d25e6095',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'9d3452'},body:JSON.stringify({sessionId:'9d3452',location:'ordersController.js:requestQuote-auth',message:'Auth context in requestQuote',data:{hasAuthHeader:!!(req.headers.authorization||req.headers.Authorization),isAdminRequest,hasReqUser:!!req.user,reqUserId:req.user?.id||req.user?._id?.toString?.()||null,reqUserEmail:req.user?.email||null,reqUserUsername:req.user?.username||null,orderType},timestamp:Date.now(),runId:'pre-fix',hypothesisId:'A'})}).catch(()=>{});
    // #endregion

    if (orderType === "Rental" && !deliveryMethod) {
      return errorHelper(
        res,
        null,
        "Selecteer een bezorgmethode voor verhuurorders",
        400
      );
    }
    if (orderType === "Sale" && !saleDetails) {
      return errorHelper(
        res,
        null,
        "Verkoopdetails zijn vereist voor verkooporders",
        400
      );
    }
    if (orderType === "Rental" && !rentalDetails) {
      return errorHelper(
        res,
        null,
        "Verhuurdetails zijn vereist voor verhuurorders",
        400
      );
    }

    if (orderType === "Sale" && deliveryMethod === "PostNL") {
      return errorHelper(res, null, "PostNL is niet beschikbaar voor verkooporders.", 400);
    }

    // ✅ ============================================================
    // ✅ AMSTERDAM TIME-BASED DATE VALIDATION
    // ✅ ============================================================

    console.log('\n🕐 ===== AMSTERDAM TIME VALIDATION DEBUG =====');

    const nowAmsterdam = getAmsterdamDateTime();
    const todayStartAmsterdam = nowAmsterdam.startOf('day');

    console.log('📍 Current Amsterdam DateTime:', {
      iso: nowAmsterdam.toISO(),
      readable: nowAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
      date: nowAmsterdam.toISODate(),
      time: nowAmsterdam.toFormat('HH:mm'),
      timezone: nowAmsterdam.zoneName,
      offset: nowAmsterdam.offset,
    });

    if (orderType === "Rental" && rentalDetails) {
      console.log('\n📦 RENTAL ORDER DATE VALIDATION:');

      // Validate delivery date
      if (rentalDetails.deliveryDate) {
        console.log('\n🚚 DELIVERY DATE CHECK:');
        console.log('Raw deliveryDate:', rentalDetails.deliveryDate);

        const deliveryDateAmsterdam = toAmsterdamDateTime(rentalDetails.deliveryDate);

        if (!deliveryDateAmsterdam || !deliveryDateAmsterdam.isValid) {
          console.error('❌ Invalid delivery date format');
          return errorHelper(
            res,
            null,
            "Ongeldige bezorgdatum. Controleer het datumformaat.",
            400
          );
        }

        const deliveryDateStart = deliveryDateAmsterdam.startOf('day');

        console.log('Delivery date (Amsterdam):', {
          iso: deliveryDateAmsterdam.toISO(),
          readable: deliveryDateAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
          date: deliveryDateAmsterdam.toISODate(),
        });

        console.log('Comparison with today:', {
          todayStart: todayStartAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
          deliveryStart: deliveryDateStart.toFormat('yyyy-MM-dd HH:mm:ss'),
          isPast: deliveryDateStart < todayStartAmsterdam,
          isToday: deliveryDateStart.equals(todayStartAmsterdam),
          isFuture: deliveryDateStart > todayStartAmsterdam,
        });

        if (!isAdminRequest && deliveryDateStart < todayStartAmsterdam) {
          // #region agent log
          fetch('http://127.0.0.1:7621/ingest/0a8cef53-e0b1-4d15-aabd-8e84d25e6095',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'9d3452'},body:JSON.stringify({sessionId:'9d3452',location:'ordersController.js:delivery-past-reject',message:'Rejecting past delivery date for non-admin',data:{isAdminRequest,deliveryDate:rentalDetails.deliveryDate,todayStart:todayStartAmsterdam.toISODate()},timestamp:Date.now(),runId:'pre-fix',hypothesisId:'B'})}).catch(()=>{});
          // #endregion
          console.log('❌ VALIDATION FAILED: Delivery date is in the past');
          return errorHelper(
            res,
            null,
            "Bezorgdatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.",
            400
          );
        }
      }

      // Validate event date
      if (rentalDetails.eventDate) {
        console.log('\n🎉 EVENT DATE CHECK:');
        console.log('Raw eventDate:', rentalDetails.eventDate);

        const eventDateAmsterdam = toAmsterdamDateTime(rentalDetails.eventDate);

        if (!eventDateAmsterdam || !eventDateAmsterdam.isValid) {
          console.error('❌ Invalid event date format');
          return errorHelper(
            res,
            null,
            "Ongeldige evenementdatum. Controleer het datumformaat.",
            400
          );
        }

        const eventDateStart = eventDateAmsterdam.startOf('day');

        console.log('Event date (Amsterdam):', {
          iso: eventDateAmsterdam.toISO(),
          readable: eventDateAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
          date: eventDateAmsterdam.toISODate(),
        });

        console.log('Comparison with today:', {
          todayStart: todayStartAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
          eventStart: eventDateStart.toFormat('yyyy-MM-dd HH:mm:ss'),
          isPast: eventDateStart < todayStartAmsterdam,
        });

        if (!isAdminRequest && eventDateStart < todayStartAmsterdam) {
          console.log('❌ VALIDATION FAILED: Event date is in the past');
          return errorHelper(
            res,
            null,
            "Evenementdatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.",
            400
          );
        }
      }

      // Validate pickup date and same-day order logic
      if (rentalDetails.pickupDate) {
        console.log('\n📦 PICKUP DATE CHECK:');
        console.log('Raw pickupDate:', rentalDetails.pickupDate);

        const pickupDateAmsterdam = toAmsterdamDateTime(rentalDetails.pickupDate);

        if (!pickupDateAmsterdam || !pickupDateAmsterdam.isValid) {
          console.error('❌ Invalid pickup date format');
          return errorHelper(
            res,
            null,
            "Ongeldige ophaaldatum. Controleer het datumformaat.",
            400
          );
        }

        const pickupDateStart = pickupDateAmsterdam.startOf('day');

        console.log('Pickup date (Amsterdam):', {
          iso: pickupDateAmsterdam.toISO(),
          readable: pickupDateAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
          date: pickupDateAmsterdam.toISODate(),
        });

        console.log('Comparison with today:', {
          todayStart: todayStartAmsterdam.toFormat('yyyy-MM-dd HH:mm:ss'),
          pickupStart: pickupDateStart.toFormat('yyyy-MM-dd HH:mm:ss'),
          isPast: pickupDateStart < todayStartAmsterdam,
        });

        if (!isAdminRequest && pickupDateStart < todayStartAmsterdam) {
          console.log('❌ VALIDATION FAILED: Pickup date is in the past');
          return errorHelper(
            res,
            null,
            "Ophaaldatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.",
            400
          );
        }

        // Check same-day order logic
        if (rentalDetails.eventDate) {
          const eventDateStart = toAmsterdamDateTime(rentalDetails.eventDate).startOf('day');
          const isSameDayOrder = pickupDateStart.equals(eventDateStart);

          console.log('\n⏰ SAME-DAY ORDER CHECK:', {
            eventDate: eventDateStart.toISODate(),
            pickupDate: pickupDateStart.toISODate(),
            isSameDayOrder,
          });

          // Enforce eventDate ≤ pickupDate always (event must be on or before pickup)
          if (eventDateStart > pickupDateStart) {
            return errorHelper(
              res,
              null,
              "Evenementdatum moet op of vóór de ophaaldatum liggen. De evenementdatum moet tussen bezorg- en ophaaldatum vallen.",
              400
            );
          }

          // When delivery date is provided, enforce deliveryDate ≤ eventDate
          if (rentalDetails.deliveryDate) {
            const deliveryDateStartForOrder = toAmsterdamDateTime(rentalDetails.deliveryDate).startOf('day');
            if (deliveryDateStartForOrder > eventDateStart) {
              return errorHelper(
                res,
                null,
                "Bezorgdatum moet op of vóór de evenementdatum liggen. De evenementdatum moet tussen bezorg- en ophaaldatum vallen.",
                400
              );
            }
          }

          if (isSameDayOrder) {
            // Same-day order: delivery, event, and pickup are the same day. Infer deliveryDate from eventDate if missing (e.g. test cases).
            if (!rentalDetails.deliveryDate) {
              rentalDetails.deliveryDate = rentalDetails.eventDate;
            }
            if (!rentalDetails.deliveryTime) {
              return errorHelper(
                res,
                null,
                "Bezorgtijd is verplicht voor dezelfde-dag verhuur.",
                400
              );
            }

            if (!rentalDetails.pickupTime) {
              return errorHelper(
                res,
                null,
                "Ophaaltijd is verplicht voor dezelfde-dag verhuur.",
                400
              );
            }

            const deliveryDateAmsterdam = toAmsterdamDateTime(rentalDetails.deliveryDate);
            if (!deliveryDateAmsterdam || !deliveryDateAmsterdam.isValid) {
              return errorHelper(
                res,
                null,
                "Ongeldige bezorgdatum. Controleer het datumformaat.",
                400
              );
            }
            const deliveryDateStart = deliveryDateAmsterdam.startOf('day');
            // For same-day, delivery must be on the same day as event and pickup
            if (!deliveryDateStart.equals(eventDateStart)) {
              return errorHelper(
                res,
                null,
                "Voor dezelfde-dag verhuur moet de bezorgdatum gelijk zijn aan de evenement- en ophaaldatum.",
                400
              );
            }
            const isDeliveryToday = deliveryDateStart.equals(todayStartAmsterdam);

            console.log('\n🚨 6-HOUR VALIDATION CHECK:', {
              todayInAmsterdam: todayStartAmsterdam.toISODate(),
              deliveryDate: deliveryDateStart.toISODate(),
              isDeliveryToday,
              deliveryTime: rentalDetails.deliveryTime,
              currentTime: nowAmsterdam.toFormat('HH:mm'),
            });

            if (isDeliveryToday && rentalDetails.deliveryTime) {
              const [deliveryHour, deliveryMinute] = rentalDetails.deliveryTime.split(':').map(Number);
              const deliveryDateTime = nowAmsterdam.startOf('day').set({
                hour: deliveryHour,
                minute: deliveryMinute
              });

              const hoursFromNow = deliveryDateTime.diff(nowAmsterdam, 'hours').hours;

              console.log('⏳ Time calculation:', {
                currentAmsterdamTime: nowAmsterdam.toFormat('HH:mm:ss'),
                requestedDeliveryTime: rentalDetails.deliveryTime,
                deliveryDateTime: deliveryDateTime.toFormat('yyyy-MM-dd HH:mm:ss'),
                hoursFromNow: hoursFromNow.toFixed(2),
                meetsRequirement: hoursFromNow >= 6,
              });

              if (!isAdminRequest && hoursFromNow < 6) {
                const requiredDeliveryTime = nowAmsterdam.plus({ hours: 6 }).toFormat('HH:mm');
                console.log('❌ VALIDATION FAILED: Less than 6 hours', {
                  currentTime: nowAmsterdam.toFormat('HH:mm'),
                  requestedTime: rentalDetails.deliveryTime,
                  minimumAllowedTime: requiredDeliveryTime,
                  shortfallHours: (6 - hoursFromNow).toFixed(2),
                });

                return errorHelper(
                  res,
                  null,
                  `Voor bestellingen die vandaag worden bezorgd, moet de bezorgtijd minimaal 6 uur na de huidige tijd liggen. De vroegst mogelijke bezorgtijd is ${requiredDeliveryTime}.`,
                  400
                );
              }

              console.log('✅ 6-hour validation PASSED');
            }

            // Validate time order for same-day rentals (use deliveryDateStart = event day for consistency)
            const [deliveryHour, deliveryMinute] = rentalDetails.deliveryTime.split(':').map(Number);
            const [pickupHour, pickupMinute] = rentalDetails.pickupTime.split(':').map(Number);

            const deliveryDateTimeAmsterdam = deliveryDateStart.set({
              hour: deliveryHour,
              minute: deliveryMinute
            });

            const pickupDateTimeAmsterdam = deliveryDateStart.set({
              hour: pickupHour,
              minute: pickupMinute
            });

            if (pickupDateTimeAmsterdam <= deliveryDateTimeAmsterdam) {
              return errorHelper(
                res,
                null,
                "Voor dezelfde-dag verhuur moet de ophaaltijd na de bezorgtijd liggen.",
                400
              );
            }

            if (rentalDetails.eventTime) {
              const [eventHour, eventMinute] = rentalDetails.eventTime.split(':').map(Number);
              const eventDateTimeAmsterdam = deliveryDateStart.set({
                hour: eventHour,
                minute: eventMinute
              });

              if (eventDateTimeAmsterdam <= deliveryDateTimeAmsterdam) {
                return errorHelper(
                  res,
                  null,
                  "Evenementtijd moet na de bezorgtijd liggen.",
                  400
                );
              }

              if (eventDateTimeAmsterdam >= pickupDateTimeAmsterdam) {
                return errorHelper(
                  res,
                  null,
                  "Evenementtijd moet voor de ophaaltijd liggen.",
                  400
                );
              }
            }
          } else {
            // Multi-day order
            if (pickupDateStart <= eventDateStart) {
              return errorHelper(
                res,
                null,
                "Ophaaldatum moet minimaal één dag na de evenementdatum zijn.",
                400
              );
            }
          }
        }
      }
    }
    if (orderType === "Sale" && saleDetails?.expectedDeliveryDate) {
      const todayStart = getAmsterdamDateTime().startOf('day');
      const expectedDate = toAmsterdamDateTime(saleDetails.expectedDeliveryDate).startOf('day');

      if (!isAdminRequest && expectedDate < todayStart) {
        return errorHelper(
          res,
          null,
          "Verwachte leverdatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.",
          400
        );
      }
    }

    if (orderType === "Rental" && rentalDetails) {
      if (rentalDetails.deliveryTime) {
        const validation = validateTimeFormat(
          rentalDetails.deliveryTime,
          "Bezorgtijd"
        );
        if (!validation.valid) {
          return errorHelper(res, null, validation.error, 400);
        }
      }
      if (rentalDetails.pickupTime) {
        const validation = validateTimeFormat(
          rentalDetails.pickupTime,
          "Ophaaltijd"
        );
        if (!validation.valid) {
          return errorHelper(res, null, validation.error, 400);
        }
      }
      if (rentalDetails.eventTime) {
        const validation = validateTimeFormat(
          rentalDetails.eventTime,
          "Evenementtijd"
        );
        if (!validation.valid) {
          return errorHelper(res, null, validation.error, 400);
        }
      }
    }

    if (saleDetails?.enteredItem && saleDetails?.selectedItems?.length > 0) {
      const cleanedItem = saleDetails.enteredItem.replace(/[,\s]/g, "");
      const isValid = validateCharacters(
        cleanedItem,
        saleDetails.selectedItems
      );
      if (!isValid) {
        return errorHelper(
          res,
          null,
          `Ongeldige tekens in enteredItem! U heeft "${saleDetails.selectedItems.join(
            ", "
          )}" geselecteerd.`,
          400
        );
      }
    }

    const isSale = orderType === "Sale";
    const isCustomOrder = isSale && saleDetails?.saleType === "custom";
    if (isCustomOrder && paymentStatus !== "unpaid") {
      console.log(`🔒 [SALE CUSTOM] Forcing paymentStatus to "unpaid" for custom order (received: "${paymentStatus}")`);
    }
    const effectivePaymentStatus = isCustomOrder ? "unpaid" : paymentStatus;
    const details = isSale ? saleDetails : rentalDetails;
    const entered = (details.enteredItem || "").replace(/[,\s]/g, "");
    details.enteredItem = entered;

    const uniqueChars = [...new Set(entered.split(""))];

    const inventoryItems = await InventoryItem.find({
      name: { $in: uniqueChars },
    })
      .lean()
      .select("name status type _id itemId");


    const inventoryMap = new Map(
      inventoryItems.map((item) => [item.name, item])
    );

    const orderedItemsWithIds = [];
    const missingCharacters = [];
    const inactiveSymbols = [];
    const inactiveLettersNumbers = [];
    const inactiveLettersNumbersForNotification = [];

    for (const char of entered) {
      const inventoryItem = inventoryMap.get(char);

      if (!inventoryItem) {
        missingCharacters.push(char);
      } else if (inventoryItem.status !== "Active") {
        if (inventoryItem.type === "Symbol") {
          inactiveSymbols.push(char);
        } else if (
          inventoryItem.type === "Letter" ||
          inventoryItem.type === "Number"
        ) {
          const inactiveItem = { char, type: inventoryItem.type };
          inactiveLettersNumbers.push(inactiveItem);
          inactiveLettersNumbersForNotification.push(inactiveItem);
          orderedItemsWithIds.push({
            char,
            _id: inventoryItem._id,
            itemId: inventoryItem.itemId,
          });
        } else {
          inactiveSymbols.push(char);
        }
      } else {
        orderedItemsWithIds.push({
          char,
          _id: inventoryItem._id,
          itemId: inventoryItem.itemId,
        });
      }
    }

    if (missingCharacters.length > 0) {
      const uniqueMissing = [...new Set(missingCharacters)];
      return errorHelper(
        res,
        null,
        `Het karakter "${uniqueMissing.join(
          '", "'
        )}" bestaat niet in de inventaris.`,
        400
      );
    }
    if (inactiveSymbols.length > 0) {
      const uniqueInactive = [...new Set(inactiveSymbols)];
      return errorHelper(
        res,
        null,
        `Het symbool "${uniqueInactive.join('", "')}" is niet actief.`,
        400
      );
    }

    const orderData = {
      customerDetails: {
        fullName,
        email,
        phoneNumber,
        city,
        deliveryAddress,
        language: finalLanguage,
        lat: req.body.lat || req.body.customerDetails?.lat || null,
        long: req.body.long || req.body.customerDetails?.long || null,
      },
      orderType,
      paymentStatus: effectivePaymentStatus,
      isIndoor: isIndoor !== undefined ? Boolean(isIndoor) : false,
    };

    let isHistoricalOrder = false;
    if (req.user) {
      const todayStartForHistCheck = getAmsterdamDateTime().startOf('day');

      if (orderType === "Rental" && rentalDetails) {
        for (const dateField of ["deliveryDate", "eventDate", "pickupDate"]) {
          const val = rentalDetails[dateField];
          if (!val) continue;
          const d = toAmsterdamDateTime(val).startOf('day');
          if (d.isValid && d < todayStartForHistCheck) {
            isHistoricalOrder = true;
            break;
          }
        }
      } else if (orderType === "Sale" && saleDetails?.expectedDeliveryDate) {
        const saleDateCheck = toAmsterdamDateTime(saleDetails.expectedDeliveryDate).startOf('day');
        if (saleDateCheck.isValid && saleDateCheck < todayStartForHistCheck) {
          isHistoricalOrder = true;
        }
      }

      if (isHistoricalOrder) {
        // #region agent log
        fetch('http://127.0.0.1:7621/ingest/0a8cef53-e0b1-4d15-aabd-8e84d25e6095',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'9d3452'},body:JSON.stringify({sessionId:'9d3452',location:'ordersController.js:historical-marked',message:'Historical order flag set',data:{isAdminRequest,hasReqUser:!!req.user,reqUserId:req.user?.id||req.user?._id?.toString?.()||null,orderType,deliveryDate:rentalDetails?.deliveryDate,eventDate:rentalDetails?.eventDate,pickupDate:rentalDetails?.pickupDate,saleExpectedDate:saleDetails?.expectedDeliveryDate},timestamp:Date.now(),runId:'pre-fix',hypothesisId:'C'})}).catch(()=>{});
        // #endregion
        orderData.isHistoricalRecord = true;
        console.log(`📜 [HISTORICAL ORDER] Admin ${req.user.username} creating historical order with past date`);
      }
    }

    if (orderType === "Rental") {
      if (rentalDetails.eventDate && rentalDetails.pickupDate) {
        const eventDate = toAmsterdamDateTime(rentalDetails.eventDate).startOf('day');
        const pickupDate = toAmsterdamDateTime(rentalDetails.pickupDate).startOf('day');

        const isSameDayOrder = eventDate.equals(pickupDate);

        if (isSameDayOrder) {
          rentalDetails.rentalDuration = 1;
        } else {
          const daysDiff = pickupDate.diff(eventDate, 'days').days;
          rentalDetails.rentalDuration = Math.max(1, Math.ceil(daysDiff));
        }

      } else if (!rentalDetails.rentalDuration) {
        rentalDetails.rentalDuration = 1;
      }

      // 🛡️ SECURITY: Remove any orderId/_id that might have been sent in rentalDetails
      delete rentalDetails.orderId;
      delete rentalDetails._id;

      rentalDetails.orderedItems = orderedItemsWithIds;
      orderData.rentalDetails = {
        ...rentalDetails,
        quantity: rentalDetails.quantity || 1,
      };
      orderData.orderStatus = { rental: effectivePaymentStatus === "to_be_paid" ? "active" : "planned" };
      orderData.transportDetails = {
        deliveryCompany: deliveryMethod,
        transportType: deliveryMethod,
      };
    } else {
      // 🛡️ SECURITY: Remove any orderId/_id that might have been sent in saleDetails
      delete saleDetails.orderId;
      delete saleDetails._id;

      saleDetails.orderedItems = orderedItemsWithIds;
      orderData.saleDetails = saleDetails;
      orderData.orderStatus = { sale: "new" };
      if (isCustomOrder) {
        orderData.customOrderStatus = "pending_admin_quote";
      }
    }

    const order = await Order.create(orderData);

    if (effectivePaymentStatus === "to_be_paid") {
      try {
        const isSaleForInv = orderType === "Sale";
        const detailsForInv = isSaleForInv ? order.saleDetails : order.rentalDetails;
        const quantityForInv = detailsForInv?.quantity || 1;
        const orderedItemsForInv = detailsForInv?.orderedItems || [];

        if (orderedItemsForInv.length > 0) {
          console.log(`📦 [TO_BE_PAID] Reserving inventory at creation for order ${order.orderId}`);
          await reserveInventoryItems(orderedItemsForInv, quantityForInv);
          console.log(`✅ [TO_BE_PAID] Inventory reserved at creation for order ${order.orderId}`);
          for (const item of orderedItemsForInv) {
            try {
              const inventoryItem = await InventoryItem.findOne({ name: item.char });
              if (inventoryItem) {
                await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after reserve - to_be_paid creation");
              }
            } catch (err) {
              console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
            }
          }
        }
      } catch (invErr) {
        console.error(`❌ [TO_BE_PAID] Failed to reserve inventory at creation for order ${order.orderId}:`, invErr.message);
      }
    }

    // ============================================================================
    // 🆕 NEW: TRANSPORT COST CALCULATION FOR CUSTOM ORDERS
    // ============================================================================
    if (isCustomOrder) {
      console.log('\n🎨 ===== CUSTOM ORDER DETECTED =====');
      console.log('📦 Order ID:', order.orderId);
      console.log('👤 Customer:', fullName);
      console.log('📧 Email:', email);

      let customOrderTransportCost = null;
      let customOrderPriceBreakdown = {
        basePrice: 0,
        rentalSurcharge: 0,
        deliveryFee: 0,
        deliveryVat: 0,
        transportCost: 0,
        transportBreakdown: null,
        subtotalBeforeVat: 0,
        vat: 0,
        grandTotal: 0,
      };

      if (deliveryMethod === "Self") {
        customOrderTransportCost = 0;
        customOrderPriceBreakdown.deliveryFee = 0;
        customOrderPriceBreakdown.deliveryVat = 0;
        customOrderPriceBreakdown.transportCost = 0;
        const deliveryLat = order.customerDetails?.lat || req.body.lat || req.body.customerDetails?.lat;
        const deliveryLong = order.customerDetails?.long || req.body.long || req.body.customerDetails?.long;
        try {
          const distanceResult = await calculateOnDeliveryCostByCoordinates(deliveryLat, deliveryLong, "Sale");
          customOrderPriceBreakdown.transportBreakdown = {
            distance: parseFloat(distanceResult.distance || 0),
            Self: true,
            durationMinutes: distanceResult.durationMinutes || 0,
          };
        } catch (distErr) {
          console.warn("Self distance could not be calculated:", distErr.message);
          customOrderPriceBreakdown.transportBreakdown = { distance: null, Self: true };
        }
        order.deliveryMethod = "Self";
        order.transportDetails = { deliveryCompany: "Self", transportType: "Self" };
        order.priceBreakdown = customOrderPriceBreakdown;
        order.markModified("priceBreakdown");
        order.markModified("priceBreakdown.transportBreakdown");
        await order.save();
        console.log('✅ Custom order (Self) saved with zero transport cost');
      } else {
        try {
          console.log('\n🚚 ===== CALCULATING TRANSPORT COST FOR CUSTOM ORDER =====');

          const deliveryLat = order.customerDetails?.lat || req.body.lat || req.body.customerDetails?.lat;
          const deliveryLong = order.customerDetails?.long || req.body.long || req.body.customerDetails?.long;

          console.log('📍 Delivery coordinates:', {
            lat: deliveryLat,
            long: deliveryLong,
            source: order.customerDetails?.lat ? 'order.customerDetails' :
              req.body.lat ? 'req.body' :
                req.body.customerDetails?.lat ? 'req.body.customerDetails' : 'MISSING'
          });

          if (!deliveryLat || !deliveryLong) {
            console.error('❌ Missing coordinates for custom order OnDelivery calculation');
            throw new Error("Bezorgcoördinaten zijn vereist voor aangepaste bestellingen");
          }

          console.log('🔄 Calling calculateOnDeliveryCostByCoordinates...');
          console.log('   Parameters:', {
            deliveryLat,
            deliveryLong,
            orderType: 'Sale'
          });

          const onDeliveryCost = await calculateOnDeliveryCostByCoordinates(
            deliveryLat,
            deliveryLong,
            "Sale"  // Custom orders are Sale orders
          );

          console.log('✅ Transport cost calculated successfully for custom order');
          console.log('💰 Transport breakdown:', JSON.stringify(onDeliveryCost, null, 2));

          if (!onDeliveryCost || onDeliveryCost.totalCost === undefined || onDeliveryCost.totalCost === null) {
            console.error('❌ Invalid OnDelivery cost response for custom order:', onDeliveryCost);
            throw new Error("OnDelivery kosten berekening mislukt voor aangepaste bestelling: Ongeldige respons");
          }

          customOrderTransportCost = parseFloat(onDeliveryCost.totalCost);

          customOrderPriceBreakdown = {
            basePrice: 0,
            rentalSurcharge: 0,
            deliveryFee: parseFloat(onDeliveryCost.baseCost || 0),
            deliveryVat: parseFloat(onDeliveryCost.vat || 0),
            transportCost: parseFloat(onDeliveryCost.totalCost || 0),
            transportBreakdown: {
              distance: parseFloat(onDeliveryCost.distance || 0),
              oneWayDistance: parseFloat(onDeliveryCost.oneWayDistance || 0),
              isRoundTrip: onDeliveryCost.isRoundTrip || false,
              costPerKm: onDeliveryCost.costPerKm || 0,
              baseCost: parseFloat(onDeliveryCost.baseCost || 0),
              totalCost: parseFloat(onDeliveryCost.totalCost || 0),
              durationMinutes: onDeliveryCost.durationMinutes || 0,
              warehouseLocation: onDeliveryCost.warehouseLocation || null,
              deliveryLocation: onDeliveryCost.deliveryLocation || null,
            },
            subtotalBeforeVat: parseFloat(onDeliveryCost.baseCost || 0),
            vat: parseFloat(onDeliveryCost.vat || 0),
            grandTotal: parseFloat(onDeliveryCost.totalCost || 0),
          };

          console.log('\n💾 Saving transport cost to custom order...');
          console.log('   Transport Cost: €' + customOrderTransportCost.toFixed(2));
          console.log('   Transport Breakdown:', JSON.stringify(customOrderPriceBreakdown.transportBreakdown, null, 2));

          order.deliveryMethod = "OnDelivery";
          order.transportDetails = {
            deliveryCompany: "OnDelivery",
            transportType: "OnDelivery",
          };
          order.priceBreakdown = customOrderPriceBreakdown;
          order.markModified("priceBreakdown");
          order.markModified("priceBreakdown.transportBreakdown");

          await order.save();

          console.log('✅ Custom order transport cost saved successfully');
          console.log('📊 Final priceBreakdown:', JSON.stringify(order.priceBreakdown, null, 2));

        } catch (transportError) {
          console.error('\n❌ ===== TRANSPORT COST CALCULATION FAILED FOR CUSTOM ORDER =====');
          console.error('❌ Error:', transportError.message);
          console.error('❌ Stack:', transportError.stack);
          console.error('❌ Order will be created WITHOUT transport cost');
          console.error('⚠️ Admin will need to manually add transport cost when creating quote');

          // Don't fail the entire order creation, just log the error
          // Admin can manually calculate transport when creating the quote
          console.log('\n⚠️ Continuing with custom order creation despite transport calculation failure...');
        }
      }

      // Send notifications for custom order
      Promise.all([
        createNotification(
          `Aangepaste Bestelling Aangemaakt - ${order.orderId}`,
          `Nieuwe aangepaste ${saleDetails.saleType} bestelling van ${fullName}.${customOrderTransportCost ? ` Transport: €${customOrderTransportCost.toFixed(2)}` : ' (Transport berekening mislukt)'}`,
          `Nieuwe Aangepaste Bestelling Aangemaakt`,
          order._id,
          "custom_order_created"
        ),
        require("../utilities/notifications").notifyAdminCustomQuoteRequested(order),
      ]).catch((err) => console.error("Notification error:", err));

      // Send customer confirmation email for custom orders (they don't go through postOrderOperations)
      let customOrderDateIsPast = false;
      const todayStartCustom = getAmsterdamDateTime().startOf('day');
      const plainOrder = order.toObject ? order.toObject() : order;
      const norm = (v) => (v instanceof Date ? v.toISOString() : v);
      if (plainOrder.saleDetails?.expectedDeliveryDate) {
        const d = toAmsterdamDateTime(norm(plainOrder.saleDetails.expectedDeliveryDate));
        if (d?.isValid && d.startOf('day') < todayStartCustom) customOrderDateIsPast = true;
      }
      if (!customOrderDateIsPast && orderData?.saleDetails?.expectedDeliveryDate) {
        const d = toAmsterdamDateTime(norm(orderData.saleDetails.expectedDeliveryDate));
        if (d?.isValid && d.startOf('day') < todayStartCustom) customOrderDateIsPast = true;
      }
      const skipCustomCustomerEmail = isHistoricalOrder || isPastOrderByAmsterdam(order) || customOrderDateIsPast;
      const customCustomerEmail = order.customerDetails?.email;
      if (customCustomerEmail && !skipCustomCustomerEmail) {
        (async () => {
          try {
            const customEmailHTML = await renderEmailTemplate("customQuoteRequestReceived.ejs", {
              fullName: fullName || "Klant",
              orderId: order.orderId,
              year: new Date().getFullYear(),
            });
            await sendEmail(
              customCustomerEmail,
              `Uw aanvraag is ontvangen - ${order.orderId}`,
              "Wij hebben uw aangepaste offerte aanvraag ontvangen.",
              customEmailHTML
            );
            console.log(`✅ [CUSTOM ORDER] Customer confirmation email sent to ${customCustomerEmail} for order ${order.orderId}`);
          } catch (emailErr) {
            console.error(`❌ [CUSTOM ORDER] Failed to send customer confirmation email for ${order.orderId}:`, emailErr.message);
          }
        })();
      } else if (skipCustomCustomerEmail) {
        console.log(`📜 [HISTORICAL ORDER] Skipping custom order customer email for order ${order.orderId} (historical or past-date)`);
      } else {
        console.warn(`⚠️ [CUSTOM ORDER] No customer email for order ${order.orderId} - skipping customer confirmation email`);
      }

      console.log('\n✅ ===== CUSTOM ORDER CREATED SUCCESSFULLY =====');
      console.log('📦 Order ID:', order.orderId);
      console.log('💰 Transport Cost:', customOrderTransportCost ? `€${customOrderTransportCost.toFixed(2)}` : 'Not calculated');
      console.log('📍 Distance:', customOrderPriceBreakdown.transportBreakdown?.distance ? `${customOrderPriceBreakdown.transportBreakdown.distance} km` : 'N/A');

      return successHelper(
        res,
        {
          order: order.toObject(),
          isCustomOrder: true,
          transportCost: customOrderTransportCost,
          transportBreakdown: customOrderPriceBreakdown.transportBreakdown,
          message: customOrderTransportCost
            ? `Aangepaste bestelling aangemaakt. Transport kosten: €${customOrderTransportCost.toFixed(2)}`
            : "Aangepaste bestelling aangemaakt. Transport kosten worden later berekend.",
        },
        "Aangepaste bestelling succesvol ingediend.",
        201
      );
    }
    // ============================================================================
    // END OF CUSTOM ORDER HANDLING
    // ============================================================================

    // Continue with standard/rental order processing...
    const quantity = isSale
      ? saleDetails.quantity
      : rentalDetails.quantity || 1;

    const [
      {
        isValid: inventoryValid,
        insufficientItems,
        inactiveItems,
        availabilityMap,
      },
      transportSettings,
    ] = await Promise.all([
      validateInventoryAvailability(orderedItemsWithIds, orderType, quantity),
      isSale
        ? require("../models/transportSettings")
          .findOne({ isActive: true })
          .lean()
        : null,
    ]);

    if (inactiveItems.length > 0 || insufficientItems.length > 0) {
      order.inventoryWarnings = [...inactiveItems, ...insufficientItems];

      if (inactiveItems.length > 0) {
        const inactiveList = inactiveItems
          .map((item) => `Letter ${item.char}`)
          .join(", ");
        createNotification(
          `⚠️ Inactieve Items Besteld - ${order.orderId}`,
          `Bestelling ${order.orderId} bevat inactieve items: ${inactiveList}.`,
          "Inactief Item Waarschuwing",
          order._id,
          "inactive_item_alert"
        ).catch((err) => console.error("Notification error:", err));

        const adminEmail =
          process.env.ADMIN_EMAIL ||
          process.env.SMTP_USER ||
          "admin@sirldital.com";
        if (adminEmail) {
          const emailHtml = `
            <h2>⚠️ Inactieve Items Besteld</h2>
            <p><strong>Bestelling ID:</strong> ${order.orderId}</p>
            <p><strong>Klant:</strong> ${fullName}</p>
            <p><strong>Email:</strong> ${email}</p>
            <p><strong>Telefoon:</strong> ${phoneNumber}</p>
            <p><strong>Bestelling Type:</strong> ${orderType}</p>
            <p><strong>Inactieve Items:</strong> ${inactiveList}</p>
            <p><strong>Opmerking:</strong> Deze items zijn inactief maar de bestelling is doorgestuurd met de prijzen zoals ingesteld in de database.</p>
            <br/>
            <p>Controleer de bestelling en neem indien nodig contact op met de klant.</p>
          `;

          sendEmail(
            adminEmail,
            `⚠️ Inactieve Items Besteld - ${order.orderId}`,
            `Bestelling ${order.orderId} van ${fullName} bevat inactieve items: ${inactiveList}`,
            emailHtml
          ).catch((err) =>
            console.error("❌ Error sending inactive items email:", err.message)
          );
        }
      }
    }

    const rentalDetailsForCalc =
      orderType === "Rental"
        ? {
          rentalDuration: rentalDetails.rentalDuration || 1,
          eventDate: rentalDetails.eventDate,
          pickupDate: rentalDetails.pickupDate,
        }
        : null;

    const priceBreakdown = await calculateOrderTotal(
      orderedItemsWithIds,
      availabilityMap,
      orderType,
      rentalDetailsForCalc,
      quantity
    );

    console.log(`💵 Price Breakdown:`, {
      basePrice: priceBreakdown.basePrice,
      rentalSurcharge: priceBreakdown.rentalSurcharge,
      total: priceBreakdown.totalAmount
    });

    let deliveryCost = 0;

    if (orderType === "Rental" && deliveryMethod) {
      if (deliveryMethod === "PostNL") {
        try {
          const postnlCost = await calculatePostNLCost(
            orderedItemsWithIds.length * quantity
          );
          priceBreakdown.deliveryCost = parseFloat(postnlCost.totalCost);
          priceBreakdown.deliveryMethod = "PostNL";
          priceBreakdown.deliveryBoxes = postnlCost.numberOfBoxes;
          priceBreakdown.transportBreakdown = {
            numberOfBoxes: postnlCost.numberOfBoxes,
            costPerBox: postnlCost.costPerBox,
            baseCost: parseFloat(postnlCost.baseCost),
            totalCost: parseFloat(postnlCost.totalCost),
          };
          priceBreakdown.deliveryFee = parseFloat(postnlCost.baseCost);
          priceBreakdown.deliveryVat = parseFloat(postnlCost.vat);
          deliveryCost = parseFloat(postnlCost.totalCost);
        } catch (err) {
          console.error("PostNL cost error:", err);
          priceBreakdown.deliveryFee = 30;
          priceBreakdown.deliveryMethod = "PostNL";
          deliveryCost = 30;
        }
      } else if (deliveryMethod === "OnDelivery") {
        try {
          const deliveryLat =
            order.customerDetails?.lat ||
            req.body.lat ||
            req.body.customerDetails?.lat;
          const deliveryLong =
            order.customerDetails?.long ||
            req.body.long ||
            req.body.customerDetails?.long;

          console.log(
            `🚚 OnDelivery calculation for Rental order: lat=${deliveryLat}, long=${deliveryLong}`
          );
          console.log(
            `📍 Order customerDetails:`,
            JSON.stringify(order.customerDetails, null, 2)
          );

          if (!deliveryLat || !deliveryLong) {
            console.error("❌ Missing coordinates for OnDelivery:", {
              deliveryLat,
              deliveryLong,
            });
            throw new Error("Bezorgcoördinaten zijn vereist voor OnDelivery");
          }

          const onDeliveryCost = await calculateOnDeliveryCostByCoordinates(
            deliveryLat,
            deliveryLong,
            orderType
          );

          console.log(
            `✅ OnDelivery cost calculated:`,
            JSON.stringify(onDeliveryCost, null, 2)
          );

          if (
            !onDeliveryCost ||
            onDeliveryCost.totalCost === undefined ||
            onDeliveryCost.totalCost === null
          ) {
            console.error(
              "❌ Invalid OnDelivery cost response:",
              onDeliveryCost
            );
            throw new Error(
              "OnDelivery kosten berekening mislukt: Ongeldige respons"
            );
          }

          priceBreakdown.deliveryCost = parseFloat(onDeliveryCost.totalCost);
          priceBreakdown.deliveryMethod = "OnDelivery";
          priceBreakdown.transportBreakdown = {
            distance: parseFloat(onDeliveryCost.distance || 0),
            costPerKm: onDeliveryCost.costPerKm || 0,
            baseCost: parseFloat(onDeliveryCost.baseCost || 0),
            totalCost: parseFloat(onDeliveryCost.totalCost || 0),
            durationMinutes: onDeliveryCost.durationMinutes || 0,
          };
          priceBreakdown.deliveryFee = parseFloat(onDeliveryCost.baseCost || 0);
          priceBreakdown.deliveryVat = parseFloat(onDeliveryCost.vat || 0);
          deliveryCost = parseFloat(onDeliveryCost.totalCost || 0);

          console.log(
            `✅ Final priceBreakdown for Rental OnDelivery:`,
            JSON.stringify(
              {
                deliveryCost: priceBreakdown.deliveryCost,
                deliveryFee: priceBreakdown.deliveryFee,
                transportBreakdown: priceBreakdown.transportBreakdown,
              },
              null,
              2
            )
          );
        } catch (err) {
          console.error("❌ OnDelivery error:", err.message);
          console.error("❌ Full error:", err);
          // 🛡️ CLEANUP: Delete the orphaned order since pricing failed
          console.log(`🗑️ Deleting orphaned order ${order.orderId} due to transport calculation failure`);
          await Order.findByIdAndDelete(order._id).catch(delErr =>
            console.error("❌ Failed to delete orphaned order:", delErr.message)
          );
          return errorHelper(
            res,
            err,
            err.message || "OnDelivery kosten berekenen mislukt",
            400
          );
        }
      } else if (deliveryMethod === "Self") {
        priceBreakdown.deliveryCost = 0;
        priceBreakdown.deliveryMethod = "Self";
        priceBreakdown.deliveryFee = 0;
        priceBreakdown.deliveryVat = 0;
        deliveryCost = 0;
        const deliveryLat = order.customerDetails?.lat || req.body.lat || req.body.customerDetails?.lat;
        const deliveryLong = order.customerDetails?.long || req.body.long || req.body.customerDetails?.long;
        try {
          const distanceResult = await calculateOnDeliveryCostByCoordinates(deliveryLat, deliveryLong, orderType);
          priceBreakdown.transportBreakdown = {
            distance: parseFloat(distanceResult.distance || 0),
            costPerKm: 0,
            baseCost: 0,
            totalCost: 0,
            durationMinutes: distanceResult.durationMinutes || 0,
            Self: true,
          };
        } catch (distErr) {
          console.warn("Self distance could not be calculated:", distErr.message);
          priceBreakdown.transportBreakdown = { distance: null, Self: true };
        }
      }
    } else if (isSale) {
      if (deliveryMethod === "Self") {
        priceBreakdown.deliveryCost = 0;
        priceBreakdown.deliveryMethod = "Self";
        priceBreakdown.deliveryFee = 0;
        priceBreakdown.deliveryVat = 0;
        deliveryCost = 0;
        const deliveryLat = order.customerDetails?.lat || req.body.lat || req.body.customerDetails?.lat;
        const deliveryLong = order.customerDetails?.long || req.body.long || req.body.customerDetails?.long;
        try {
          const distanceResult = await calculateOnDeliveryCostByCoordinates(deliveryLat, deliveryLong, "Sale");
          priceBreakdown.transportBreakdown = {
            distance: parseFloat(distanceResult.distance || 0),
            costPerKm: 0,
            baseCost: 0,
            totalCost: 0,
            durationMinutes: distanceResult.durationMinutes || 0,
            Self: true,
          };
        } catch (distErr) {
          console.warn("Self distance could not be calculated:", distErr.message);
          priceBreakdown.transportBreakdown = { distance: null, Self: true };
        }
      } else {
        try {
          const deliveryLat =
            order.customerDetails?.lat ||
            req.body.lat ||
            req.body.customerDetails?.lat;
          const deliveryLong =
            order.customerDetails?.long ||
            req.body.long ||
            req.body.customerDetails?.long;

          if (!deliveryLat || !deliveryLong) {
            throw new Error(
              "Bezorgcoördinaten zijn vereist voor Sale bestellingen"
            );
          }

          console.log(
            `🚚 Calculating OnDelivery cost for Sale order: lat=${deliveryLat}, long=${deliveryLong}`
          );
          const onDeliveryCost = await calculateOnDeliveryCostByCoordinates(
            deliveryLat,
            deliveryLong,
            "Sale"
          );
          console.log(
            `✅ OnDelivery cost calculated:`,
            JSON.stringify(onDeliveryCost, null, 2)
          );

          if (!onDeliveryCost || !onDeliveryCost.distance) {
            throw new Error("OnDelivery cost calculation returned invalid data");
          }

          priceBreakdown.deliveryCost = parseFloat(onDeliveryCost.totalCost);
          priceBreakdown.deliveryMethod = "OnDelivery";
          priceBreakdown.transportBreakdown = {
            distance: parseFloat(onDeliveryCost.distance),
            costPerKm: onDeliveryCost.costPerKm || 0,
            baseCost: parseFloat(onDeliveryCost.baseCost),
            totalCost: parseFloat(onDeliveryCost.totalCost),
            durationMinutes: onDeliveryCost.durationMinutes || 0,
          };
          priceBreakdown.deliveryFee = parseFloat(onDeliveryCost.baseCost);
          priceBreakdown.deliveryVat = parseFloat(onDeliveryCost.vat);
          deliveryCost = parseFloat(onDeliveryCost.totalCost);

          console.log(
            `✅ Transport breakdown set:`,
            JSON.stringify(priceBreakdown.transportBreakdown, null, 2)
          );
        } catch (err) {
          console.error(
            "❌ OnDelivery cost calculation error for Sale order:",
            err.message
          );
          console.error("❌ Full error:", err);
          try {
            const settings = await TransportSettings.findOne({ isActive: true });
            const staticCost = settings?.onDelivery?.staticCost || 20;
            const vatRate = (settings?.onDelivery?.vat || 21) / 100;
            const vat = Math.round(staticCost * vatRate * 100) / 100;
            const totalCost = Math.round((staticCost + vat) * 100) / 100;

            console.log(
              `⚠️ Using fallback static cost: €${staticCost} (€${totalCost} incl. VAT)`
            );

            priceBreakdown.deliveryCost = totalCost;
            priceBreakdown.deliveryMethod = "OnDelivery";
            priceBreakdown.transportBreakdown = {
              distance: 0,
              costPerKm: 0,
              baseCost: staticCost,
              totalCost: totalCost,
              durationMinutes: 0,
              fallback: true,
            };
            priceBreakdown.deliveryFee = staticCost;
            priceBreakdown.deliveryVat = vat;
            deliveryCost = totalCost;
          } catch (fallbackErr) {
            console.error(
              "❌ Fallback cost calculation also failed:",
              fallbackErr
            );
            // 🛡️ CLEANUP: Delete the orphaned order since pricing failed
            console.log(`🗑️ Deleting orphaned order ${order.orderId} due to transport calculation failure`);
            await Order.findByIdAndDelete(order._id).catch(delErr =>
              console.error("❌ Failed to delete orphaned order:", delErr.message)
            );
            return errorHelper(
              res,
              err,
              err.message || "OnDelivery kosten berekenen mislukt",
              400
            );
          }
        }
      }
    }

    const subtotalBeforeVat =
      priceBreakdown.basePrice +
      priceBreakdown.rentalSurcharge +
      (priceBreakdown.deliveryFee || 0);
    const VAT_RATE = 0.21;

    const vatAmount = Math.round(subtotalBeforeVat * VAT_RATE * 100) / 100;

    const grandTotal = Math.round((subtotalBeforeVat + vatAmount) * 100) / 100;

    const charCounts = {};
    orderedItemsWithIds.forEach((item) => {
      charCounts[item.char] = (charCounts[item.char] || 0) + 1;
    });

    const basePriceBreakdown = [];

    for (const char in charCounts) {
      const countPerSet = charCounts[char];
      const totalQuantity = countPerSet * quantity;

      let pricePerItem = 0;
      let discount = 0;
      let originalPrice = 0;

      const itemData = availabilityMap[char];
      if (itemData) {
        if (orderType === "Sale") {
          originalPrice = itemData.salePrice || 0;
          pricePerItem =
            itemData.discountedSalePrice !== undefined
              ? itemData.discountedSalePrice
              : itemData.salePrice || 0;
          discount = itemData.discount || 0;
        } else {
          originalPrice = itemData.rentalPrice || 0;
          pricePerItem =
            itemData.discountedRentalPrice !== undefined
              ? itemData.discountedRentalPrice
              : itemData.rentalPrice || 0;
          discount = itemData.discount || 0;
        }

        if (itemData.isInactive) {
          console.log(
            `ℹ️ Character "${char}" is inactive but included in calculation with price: €${pricePerItem}`
          );
        }
      } else {
        console.error(
          `❌ Character "${char}" not found in availabilityMap. This should not happen.`
        );
      }

      const totalPrice = Math.round(pricePerItem * totalQuantity * 100) / 100;

      basePriceBreakdown.push({
        character: char,
        countPerSet: countPerSet,
        quantity: quantity,
        totalQuantity: totalQuantity,
        pricePerItem: parseFloat(pricePerItem.toFixed(2)),
        originalPrice: parseFloat((originalPrice || 0).toFixed(2)),
        discount: discount,
        totalPrice: parseFloat(totalPrice.toFixed(2)),
      });
    }

    order.totalAmount = grandTotal;
    order.deliveryMethod = isSale
      ? (deliveryMethod === "Self" ? "Self" : "OnDelivery")
      : deliveryMethod;

    if (isSale) {
      order.transportDetails = {
        deliveryCompany: order.deliveryMethod,
        transportType: order.deliveryMethod,
      };
    }

    const calculatedTransportCost =
      priceBreakdown.transportCost ||
      priceBreakdown.deliveryCost ||
      priceBreakdown.transportBreakdown?.totalCost ||
      priceBreakdown.deliveryFee ||
      0;

    const finalPriceBreakdown = {
      basePrice: priceBreakdown.basePrice,
      rentalSurcharge: priceBreakdown.rentalSurcharge,
      deliveryCost:
        priceBreakdown.deliveryCost || priceBreakdown.deliveryFee || 0,
      deliveryFee:
        priceBreakdown.deliveryFee || priceBreakdown.deliveryCost || 0,
      transportCost: parseFloat(calculatedTransportCost.toFixed(2)),
      transportBreakdown: priceBreakdown.transportBreakdown || null,
      basePriceBreakdown: basePriceBreakdown,
      rentalDayBreakdown: priceBreakdown.rentalDayBreakdown || null,
      subtotalBeforeVat: parseFloat(subtotalBeforeVat.toFixed(2)),
      vat: parseFloat(vatAmount.toFixed(2)),
      grandTotal,
    };
    if (orderType === "Rental") {
      finalPriceBreakdown.rentalTotal = parseFloat(
        (priceBreakdown.basePrice + (priceBreakdown.rentalSurcharge || 0)).toFixed(2)
      );
    }

    if (isSale && priceBreakdown.transportBreakdown) {
      console.log(
        `✅ Setting transportBreakdown for Sale order:`,
        JSON.stringify(priceBreakdown.transportBreakdown, null, 2)
      );
      finalPriceBreakdown.transportBreakdown =
        priceBreakdown.transportBreakdown;
    } else if (isSale && !priceBreakdown.transportBreakdown) {
      console.warn(
        `⚠️ Sale order but transportBreakdown is missing! priceBreakdown:`,
        JSON.stringify(priceBreakdown, null, 2)
      );
    }

    order.priceBreakdown = finalPriceBreakdown;
    order.markModified("priceBreakdown");
    order.markModified("priceBreakdown.basePriceBreakdown");

    if (isSale && order.priceBreakdown.transportBreakdown) {
      console.log(
        `✅ Sale order transportBreakdown saved to order:`,
        JSON.stringify(order.priceBreakdown.transportBreakdown, null, 2)
      );
    } else if (isSale && !order.priceBreakdown.transportBreakdown) {
      console.warn(
        `⚠️ Sale order transportBreakdown is null after assignment!`
      );
    }
    console.log(
      `✅ basePriceBreakdown before save:`,
      JSON.stringify(order.priceBreakdown.basePriceBreakdown, null, 2)
    );
    await order.save();
    console.log(
      `✅ basePriceBreakdown after save:`,
      JSON.stringify(order.priceBreakdown.basePriceBreakdown, null, 2)
    );

    const postOrderOperations = [];

    // postOrderOperations.push(
    //   reserveInventoryItems(orderedItemsWithIds, quantity).catch((err) =>
    //     console.warn("⚠️ Inventory reservation failed:", err.message)
    //   )
    // );

    postOrderOperations.push(
      (async () => {
        const shouldSend = await shouldSendAdminEmail("newOrderReceived");
        if (shouldSend) {
          return createNotification(
            `Bestelling Aangemaakt - ${order.orderId}`,
            `Nieuwe ${orderType} bestelling van ${fullName}. Totaal: €${grandTotal.toFixed(
              2
            )}`,
            `Nieuwe ${orderType} Bestelling Aangemaakt`,
            order._id,
            "order_created"
          );
        } else {
          console.log(
            `📧 Admin preference disabled: In-app notification skipped for new order ${order.orderId}`
          );
        }
      })().catch((err) => console.error("Notification error:", err))
    );

    postOrderOperations.push(
      require("../utilities/notifications")
        .notifyAdminNewOrder(order)
        .catch((err) => console.error("Admin notification error:", err))
    );

    if (inactiveLettersNumbersForNotification.length > 0) {
      const uniqueInactive = inactiveLettersNumbersForNotification.reduce(
        (acc, item) => {
          if (!acc.find((i) => i.char === item.char)) acc.push(item);
          return acc;
        },
        []
      );

      const inactiveList = uniqueInactive
        .map((item) => `${item.type} "${item.char}"`)
        .join(", ");

      postOrderOperations.push(
        createNotification(
          `⚠️ Inactieve Letters/Numbers Gebruikt - ${order.orderId}`,
          `Bestelling ${order.orderId} van ${fullName} bevat inactieve items: ${inactiveList}.`,
          "Inactieve Items Waarschuwing",
          order._id,
          "inactive_item_alert"
        ).catch((err) => console.error("Notification error:", err))
      );

      const adminEmail =
        process.env.ADMIN_EMAIL ||
        process.env.SMTP_USER ||
        "admin@sirldital.com";
      if (adminEmail) {
        const emailHtml = `
          <h2>⚠️ Inactieve Letters/Numbers in Bestelling</h2>
          <p><strong>Bestelling ID:</strong> ${order.orderId}</p>
          <p><strong>Klant:</strong> ${fullName}</p>
          <p><strong>Inactieve Items:</strong> ${inactiveList}</p>
        `;

        postOrderOperations.push(
          sendEmail(
            adminEmail,
            `⚠️ Inactieve Items in Bestelling ${order.orderId}`,
            `Bestelling ${order.orderId} bevat inactieve items: ${inactiveList}`,
            emailHtml
          ).catch((err) => console.error("Email error:", err.message))
        );
      }
    }

    const todayStartEmailGate = getAmsterdamDateTime().startOf("day");
    let orderDateIsPast = false;
    const plain = order.toObject ? order.toObject() : order;
    const normalizeDateForCheck = (val) => (val instanceof Date ? val.toISOString() : val);
    if (order.orderType === "Rental" && plain.rentalDetails) {
      const r = plain.rentalDetails;
      for (const dateField of ["deliveryDate", "eventDate", "pickupDate"]) {
        const val = r[dateField];
        if (!val) continue;
        const d = toAmsterdamDateTime(normalizeDateForCheck(val));
        if (d?.isValid && d.startOf("day") < todayStartEmailGate) {
          orderDateIsPast = true;
          break;
        }
      }
    }
    if (!orderDateIsPast && order.orderType === "Sale" && plain.saleDetails?.expectedDeliveryDate) {
      const d = toAmsterdamDateTime(normalizeDateForCheck(plain.saleDetails.expectedDeliveryDate));
      if (d?.isValid && d.startOf("day") < todayStartEmailGate) orderDateIsPast = true;
    }
    // Fallback: use orderData (same object we passed to Order.create) so we're not dependent on returned doc shape
    if (!orderDateIsPast && orderData) {
      if (orderData.rentalDetails) {
        for (const key of ["deliveryDate", "eventDate", "pickupDate"]) {
          const v = orderData.rentalDetails[key];
          if (!v) continue;
          const d = toAmsterdamDateTime(normalizeDateForCheck(v));
          if (d?.isValid && d.startOf("day") < todayStartEmailGate) {
            orderDateIsPast = true;
            break;
          }
        }
      }
      if (!orderDateIsPast && orderData.saleDetails?.expectedDeliveryDate) {
        const d = toAmsterdamDateTime(normalizeDateForCheck(orderData.saleDetails.expectedDeliveryDate));
        if (d?.isValid && d.startOf("day") < todayStartEmailGate) orderDateIsPast = true;
      }
    }
    let bodyDateIsPast = false;
    if (req.user && !orderDateIsPast) {
      if (orderType === "Rental" && rentalDetails) {
        for (const key of ["deliveryDate", "eventDate", "pickupDate"]) {
          const v = rentalDetails[key];
          if (!v) continue;
          const d = toAmsterdamDateTime(normalizeDateForCheck(v));
          if (d?.isValid && d.startOf("day") < todayStartEmailGate) {
            bodyDateIsPast = true;
            break;
          }
        }
      } else if (orderType === "Sale" && saleDetails?.expectedDeliveryDate) {
        const d = toAmsterdamDateTime(normalizeDateForCheck(saleDetails.expectedDeliveryDate));
        if (d?.isValid && d.startOf("day") < todayStartEmailGate) bodyDateIsPast = true;
      }
    }
    const skipCustomerEmail = isHistoricalOrder || isPastOrderByAmsterdam(order) || orderDateIsPast || bodyDateIsPast;
    if (skipCustomerEmail) {
      console.log(`📜 [HISTORICAL ORDER] Skipping customer email for order ${order.orderId} (historical or past-date)`);
    } else {
      postOrderOperations.push(
        (async () => {
          try {
            if (!order.priceBreakdown?.basePriceBreakdown || order.priceBreakdown.basePriceBreakdown.length === 0) {
              console.error(`❌ [QUOTE EMAIL] Order ${order.orderId}: basePriceBreakdown missing or empty - customer email skipped`);
              throw new Error('Missing basePriceBreakdown for PDF generation');
            }

            const pdfPath = await generateQuotePDF(order);

            if (order.paymentStatus === "to_be_paid") {
              console.log(`📧 [TO_BE_PAID EMAIL] Sending order confirmation to ${email} for order ${order.orderId}`);

              const emailHTML = await renderEmailTemplate("orderConfirmationToBePaid.ejs", {
                fullName,
                orderId: order.orderId,
                totalAmount: grandTotal.toFixed(2),
                orderType,
                priceBreakdown: {
                  basePrice: priceBreakdown.basePrice.toFixed(2),
                  rentalSurcharge: priceBreakdown.rentalSurcharge.toFixed(2),
                  transportCost: priceBreakdown.deliveryFee.toFixed(2),
                  subtotalBeforeVat: subtotalBeforeVat.toFixed(2),
                  vat: vatAmount.toFixed(2),
                  grandTotal: grandTotal.toFixed(2),
                },
                currency: "EUR",
                year: new Date().getFullYear(),
                language: finalLanguage,
              });

              await sendEmail(
                email,
                orderType === "Sale"
                  ? `Uw verkooporder is bevestigd - ${order.orderId}`
                  : `Uw huurorder is bevestigd - ${order.orderId}`,
                "Uw factuur is bijgevoegd als PDF.",
                emailHTML,
                null,
                [{ filename: `invoice_${order._id}.pdf`, path: pdfPath }]
              );
              console.log(`✅ [TO_BE_PAID EMAIL] Order confirmation sent to ${email} for order ${order.orderId}`);

            } else {
              console.log(`📧 [QUOTE EMAIL] Generating PDF and sending quote confirmation to ${email} for order ${order.orderId}`);
              const paymentLink = getPaymentLink(order._id);

              const emailHTML = await renderEmailTemplate("quoteConfirmation.ejs", {
                fullName,
                orderId: order.orderId,
                totalAmount: grandTotal.toFixed(2),
                orderType,
                paymentLink,
                priceBreakdown: {
                  basePrice: priceBreakdown.basePrice.toFixed(2),
                  rentalSurcharge: priceBreakdown.rentalSurcharge.toFixed(2),
                  transportCost: priceBreakdown.deliveryFee.toFixed(2),
                  subtotalBeforeVat: subtotalBeforeVat.toFixed(2),
                  vat: vatAmount.toFixed(2),
                  grandTotal: grandTotal.toFixed(2),
                },
                currency: "EUR",
                year: new Date().getFullYear(),
                language: finalLanguage,
              });

              await sendEmail(
                email,
                orderType === "Sale"
                  ? `Uw verkooporder is ontvangen - ${order.orderId}`
                  : `Uw huurorder is ontvangen - ${order.orderId}`,
                "Uw offertedetails zijn bijgevoegd als PDF.",
                emailHTML,
                null,
                [{ filename: `quote_${order._id}.pdf`, path: pdfPath }]
              );
              console.log(
                `✅ Order confirmation email sent successfully to customer ${email} for order ${order.orderId}`
              );
            }

            setTimeout(() => {
              try {
                require("fs").unlinkSync(pdfPath);
              } catch (err) {
                console.warn("PDF cleanup failed:", err.message);
              }
            }, 5000);
          } catch (err) {
            console.error(
              `❌ [QUOTE EMAIL] PDF/Email error for order ${order.orderId}:`,
              err.message
            );
            console.error(`❌ [QUOTE EMAIL] Customer email: ${email}`);
            console.error(`❌ [QUOTE EMAIL] Full error:`, err);
          }
        })()
      );
    }

    Promise.all(postOrderOperations).catch((err) =>
      console.error("Post-order operations error:", err)
    );

    return successHelper(
      res,
      {
        order: {
          ...order.toObject(),
          isIndoor: order.isIndoor || false,
        },
        pricing: {
          breakdown: {
            basePrice: parseFloat(priceBreakdown.basePrice.toFixed(2)),
            rentalSurcharge: parseFloat(
              priceBreakdown.rentalSurcharge.toFixed(2)
            ),
            transportCost: parseFloat(
              (
                priceBreakdown.transportCost ||
                priceBreakdown.deliveryFee ||
                0
              ).toFixed(2)
            ),
            transportBreakdown: priceBreakdown.transportBreakdown,
            basePriceBreakdown: basePriceBreakdown,
            subtotalBeforeVat: parseFloat(subtotalBeforeVat.toFixed(2)),
            vat: parseFloat(vatAmount.toFixed(2)),
            grandTotal: parseFloat(grandTotal.toFixed(2)),
          },
          currency: "EUR",
          summary: {
            itemsTotal: parseFloat(priceBreakdown.basePrice.toFixed(2)),
            rentalSurcharge: parseFloat(
              priceBreakdown.rentalSurcharge.toFixed(2)
            ),
            deliveryCost: parseFloat(
              (priceBreakdown.deliveryFee || 0).toFixed(2)
            ),
            subtotal: parseFloat(subtotalBeforeVat.toFixed(2)),
            tax: parseFloat(vatAmount.toFixed(2)),
            total: parseFloat(grandTotal.toFixed(2)),
          },
        },
        warnings: {
          hasWarnings:
            (inactiveItems?.length || 0) + (insufficientItems?.length || 0) > 0,
          inactiveItems: inactiveItems.length > 0 ? inactiveItems : null,
          insufficientItems:
            insufficientItems.length > 0 ? insufficientItems : null,
        },
      },
      "Offerteaanvraag succesvol ingediend.",
      201
    );

  } catch (error) {
    console.log(`📍 Error Stack:`, error.stack);
    console.log(`🔚 ===== END REQUEST QUOTE PROCESS WITH ERROR =====\n`);

    console.error("Create Quote Error:", error);
    return errorHelper(res, error, "Offerteaanvraag indienen mislukt", 500);
  }
};

const getAllOrders = async (req, res) => {
  try {
    const {
      orderType,
      status,
      paymentStatus,
      deliveryStatus,
      city,
      search,
      orderId,
      page = 1,
      limit = 10,
      createdAt,
      createdFrom,
      createdTo,
      startDate,
      endDate,
      deliveryMethod,
      isIndoor,
    } = req.query;

    const filter = {};

    if (orderType) filter.orderType = orderType;
    if (isIndoor !== undefined) {
      filter.isIndoor = isIndoor === 'true' || isIndoor === true;
    }
    if (paymentStatus) filter.paymentStatus = paymentStatus;
    if (deliveryStatus) filter.deliveryStatus = deliveryStatus;
    if (city) filter["customerDetails.city"] = city;
    if (deliveryMethod) filter.deliveryMethod = deliveryMethod;

    if (orderId) {
      filter.orderId = { $regex: orderId, $options: "i" };
    }

    const andConditions = [];

    if (status) {
      if (orderType === "Sale") {
        filter["orderStatus.sale"] = status;
      } else if (orderType === "Rental") {
        filter["orderStatus.rental"] = status.toLowerCase();
      } else {
        andConditions.push({
          $or: [
            { "orderStatus.sale": status },
            { "orderStatus.rental": status.toLowerCase() },
          ],
        });
      }
    }

    if (search) {
      andConditions.push({
        $or: [
          { "customerDetails.fullName": { $regex: search, $options: "i" } },
          { "customerDetails.email": { $regex: search, $options: "i" } },
          { "customerDetails.city": { $regex: search, $options: "i" } },
          { orderId: { $regex: search, $options: "i" } },
        ],
      });
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) {
        const fromDate = new Date(startDate);
        fromDate.setHours(0, 0, 0, 0);
        filter.createdAt.$gte = fromDate;
      }
      if (endDate) {
        const toDate = new Date(endDate);
        toDate.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = toDate;
      }
    } else if (createdAt) {
      const date = new Date(createdAt);
      date.setHours(0, 0, 0, 0);
      const endDate = new Date(date);
      endDate.setHours(23, 59, 59, 999);
      filter.createdAt = {
        $gte: date,
        $lte: endDate,
      };
    } else if (createdFrom || createdTo) {
      filter.createdAt = {};
      if (createdFrom) {
        const fromDate = new Date(createdFrom);
        fromDate.setHours(0, 0, 0, 0);
        filter.createdAt.$gte = fromDate;
      }
      if (createdTo) {
        const toDate = new Date(createdTo);
        toDate.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = toDate;
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const total = await Order.countDocuments(filter);

    const orders = await Order.find(filter)
      .populate("assignedDriver", "fullName email phoneNumber")
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));

    console.log(`\n📦 [getAllOrders] Processing ${orders.length} orders`);

    const ordersWithPricing = await Promise.all(
      orders.map(async (order) => {
        console.log(`\n🔍 Processing order: ${order.orderId}`);
        console.log(`📅 Raw createdAt from DB:`, order.createdAt);
        console.log(`📅 Type:`, typeof order.createdAt);

        const orderedItems =
          order.orderType === "Sale"
            ? order.saleDetails?.orderedItems || []
            : order.rentalDetails?.orderedItems || [];

        const charCounts = {};
        orderedItems.forEach((item) => {
          const char = item.char;
          charCounts[char] = (charCounts[char] || 0) + 1;
        });

        const uniqueChars = Object.keys(charCounts);
        const inventoryItems = await InventoryItem.find({
          name: { $in: uniqueChars },
        });

        const inventoryMap = {};
        inventoryItems.forEach((item) => {
          inventoryMap[item.name] = item;
        });

        const orderPriceByChar = {};
        const baseBreakdown = order.priceBreakdown?.basePriceBreakdown || [];
        baseBreakdown.forEach((line) => {
          const c = line.character != null ? String(line.character).trim() : null;
          if (c != null) orderPriceByChar[c] = { pricePerItem: Number(line.pricePerItem) || 0, totalPrice: Number(line.totalPrice) || 0 };
        });

        const quantity =
          order.orderType === "Sale"
            ? order.saleDetails?.quantity || 1
            : order.rentalDetails?.quantity || 1;

        const itemsBreakdown = uniqueChars.map((char) => {
          const inventory = inventoryMap[char];
          const countPerSet = charCounts[char];
          const totalQuantity = countPerSet * quantity;
          const orderLine = orderPriceByChar[char];
          const pricePerItem =
            orderLine != null
              ? orderLine.pricePerItem
              : order.orderType === "Sale"
                ? inventory?.salePrice || 0
                : inventory?.rentalPrice || 0;
          const totalPrice =
            orderLine != null ? orderLine.totalPrice : pricePerItem * totalQuantity;

          return {
            character: char,
            letterQuantity: totalQuantity,
            countPerSet: countPerSet,
            orderedAmount: totalQuantity,
            pricePerItem: pricePerItem,
            totalPrice: totalPrice,
          };
        });

        const totalLetters = itemsBreakdown.reduce(
          (sum, item) => sum + item.orderedAmount,
          0
        );

        const orderObject = order.toObject();

        // ✅ Main order timestamps - Safe assignment
        safeAssignISO(orderObject, "createdAt", orderObject.createdAt, "order.createdAt");
        safeAssignISO(orderObject, "updatedAt", orderObject.updatedAt, "order.updatedAt");
        safeAssignISO(orderObject, "assignedAt", orderObject.assignedAt, "order.assignedAt");
        safeAssignISO(orderObject, "deliveredAt", orderObject.deliveredAt, "order.deliveredAt");
        safeAssignISO(orderObject, "pickedUpAt", orderObject.pickedUpAt, "order.pickedUpAt");
        safeAssignISO(orderObject, "acceptedAt", orderObject.acceptedAt, "order.acceptedAt");

        // ✅ Rental dates - Safe assignment
        if (orderObject.rentalDetails) {
          safeAssignISO(
            orderObject.rentalDetails,
            "eventDate",
            orderObject.rentalDetails.eventDate,
            "rentalDetails.eventDate"
          );
          safeAssignISO(
            orderObject.rentalDetails,
            "deliveryDate",
            orderObject.rentalDetails.deliveryDate,
            "rentalDetails.deliveryDate"
          );
          safeAssignISO(
            orderObject.rentalDetails,
            "pickupDate",
            orderObject.rentalDetails.pickupDate,
            "rentalDetails.pickupDate"
          );
        }

        // ✅ Sale dates - Safe assignment
        if (orderObject.saleDetails) {
          safeAssignISO(
            orderObject.saleDetails,
            "expectedDeliveryDate",
            orderObject.saleDetails.expectedDeliveryDate,
            "saleDetails.expectedDeliveryDate"
          );
        }

        // ✅ Status history - Safe fallback pattern
        if (Array.isArray(orderObject.statusHistory)) {
          orderObject.statusHistory = orderObject.statusHistory.map((h) => {
            const dt = toAmsterdamDateTime(h.timestamp, "statusHistory.timestamp");
            return {
              ...h,
              timestamp: dt?.isValid ? dt.toISO() : h.timestamp, // Preserve original on failure
            };
          });
        }

        const finalOrderData = {
          ...orderObject,
          pricing: {
            breakdown: {
              basePrice: order.priceBreakdown?.basePrice || 0,
              rentalSurcharge: order.priceBreakdown?.rentalSurcharge || 0,
              transportCost: order.priceBreakdown?.transportCost || 0,
              subtotalBeforeVat: order.priceBreakdown?.subtotalBeforeVat || 0,
              vat: order.priceBreakdown?.vat || 0,
              grandTotal:
                order.priceBreakdown?.grandTotal || order.totalAmount || 0,
            },
            currency: "EUR",
          },
          itemsBreakdown: {
            items: itemsBreakdown,
            totalLetters: totalLetters,
          },
        };

        console.log(`✅ Final createdAt for ${order.orderId}:`, finalOrderData.createdAt);

        return finalOrderData;
      })
    );

    console.log(`\n📤 Returning ${ordersWithPricing.length} orders to client`);

    return successHelper(
      res,
      {
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
        data: ordersWithPricing,
      },
      "Bestellingen succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error('❌ getAllOrders error:', error);
    return errorHelper(res, error, "Bestellingen ophalen mislukt", 500);
  }
};

const getOrderById = async (req, res) => {
  const { id } = req.params;

  if (!id) {
    return errorHelper(res, null, "Bestel-ID is vereist", 400);
  }

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return errorHelper(res, null, "Ongeldig bestel-ID", 400);
  }

  try {
    const order = await Order.findById(id).populate("assignedDriver userId");

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    const orderedItems =
      order.orderType === "Sale"
        ? order.saleDetails?.orderedItems || []
        : order.rentalDetails?.orderedItems || [];

    const charCounts = {};
    orderedItems.forEach((item) => {
      const char = item.char;
      charCounts[char] = (charCounts[char] || 0) + 1;
    });

    const uniqueChars = Object.keys(charCounts);
    const inventoryItems = await InventoryItem.find({
      name: { $in: uniqueChars },
    });

    const inventoryMap = {};
    inventoryItems.forEach((item) => {
      inventoryMap[item.name] = item;
    });

    // Check if any ordered item is overbooked (quantityBooked > quantityTotal)
    const isOverbooked = inventoryItems.some(
      (item) => (item.quantityTotal || 0) - (item.quantityBooked || 0) < 0
    );

    // Prefer order's stored basePriceBreakdown (e.g. after admin update) over inventory prices
    const orderPriceByChar = {};
    const baseBreakdown = order.priceBreakdown?.basePriceBreakdown || [];
    baseBreakdown.forEach((line) => {
      const c = line.character != null ? String(line.character).trim() : null;
      if (c != null) orderPriceByChar[c] = { pricePerItem: Number(line.pricePerItem) || 0, totalPrice: Number(line.totalPrice) || 0, discount: Number(line.discount) || 0 };
    });

    const quantity =
      order.orderType === "Sale"
        ? order.saleDetails?.quantity || 1
        : order.rentalDetails?.quantity || 1;

    const itemsBreakdown = uniqueChars.map((char) => {
      const inventory = inventoryMap[char];

      const countPerSet = charCounts[char];

      const letterQuantity = countPerSet * quantity;

      const orderLine = orderPriceByChar[char];
      const pricePerItem =
        orderLine != null
          ? orderLine.pricePerItem
          : order.orderType === "Sale"
            ? inventory?.salePrice || 0
            : inventory?.rentalPrice || 0;

      const totalPrice =
        orderLine != null
          ? orderLine.totalPrice
          : pricePerItem * letterQuantity;

      const discount = orderLine != null ? orderLine.discount : (inventory?.discount || 0);

      return {
        character: char,
        countPerSet: countPerSet,
        letterQuantity: letterQuantity,
        orderedAmount: letterQuantity,
        pricePerItem: pricePerItem,
        totalPrice: totalPrice,
        discount: discount,
      };
    });

    const totalLetters = itemsBreakdown.reduce(
      (sum, item) => sum + item.letterQuantity,
      0
    );

    const responseData = {
      quantity:
        order.orderType === "Sale"
          ? order.saleDetails?.quantity || 1
          : order.rentalDetails?.quantity || 1,
      orderId: order.orderId,
      orderType: order.orderType,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      deliveryStatus: order.deliveryStatus,
      deliveryMethod: order.deliveryMethod,
      totalAmount: order.totalAmount,
      isOverbooked,
      assignedDriver: order.assignedDriver
        ? {
          id: order.assignedDriver._id,
          name: order.assignedDriver.fullName,
          email: order.assignedDriver.email,
          phoneNumber: order.assignedDriver.phoneNumber,
        }
        : null,
      driverStatus: order.driverStatus,
      isIndoor: order.isIndoor,
      distanceKm: order.priceBreakdown?.transportBreakdown?.distance || null,
      customerDetails: order.customerDetails,
      itemsBreakdown: {
        items: itemsBreakdown,
        totalLetters: totalLetters,
      },
      // For Rental: show rentalTotal (base + surcharge) as "Totaal verhuur €45", then + transportCost = subtotalBeforeVat. Do NOT show only basePrice as the main total.
      pricing: {
        breakdown: {
          basePrice: order.priceBreakdown?.basePrice || 0,
          rentalSurcharge: order.priceBreakdown?.rentalSurcharge || 0,
          rentalTotal:
            order.orderType === "Rental"
              ? (order.priceBreakdown?.rentalTotal ??
                (order.priceBreakdown?.basePrice || 0) + (order.priceBreakdown?.rentalSurcharge || 0))
              : undefined,
          transportCost: order.priceBreakdown?.deliveryFee || 0,
          subtotalBeforeVat: order.priceBreakdown?.subtotalBeforeVat || 0,
          distance: order.priceBreakdown?.transportBreakdown?.distance || "N/A",
          costPerKm:
            order.priceBreakdown?.transportBreakdown?.costPerKm || "N/A",
          vat: order.priceBreakdown?.vat || 0,
          grandTotal: order.priceBreakdown?.grandTotal || order.totalAmount,
        },
        currency: "EUR",
      },
      orderSummary: {
        totalLetters: totalLetters,
        totalUniqueLetters: itemsBreakdown.length,
        grandTotal: order.priceBreakdown?.grandTotal || order.totalAmount,
      },
      statusHistory: order.statusHistory || [],
      adminNotes: order.adminNotes || [],
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };

    if (order.orderType === "Sale") {
      responseData.saleDetails = {
        ...order.saleDetails.toObject(),
        quantity: order.saleDetails.quantity,
        expectedDeliveryDate: order.saleDetails.expectedDeliveryDate,
      };
    } else {
      responseData.rentalDetails = {
        ...order.rentalDetails.toObject(),
        rentalDuration: order.rentalDetails.rentalDuration,
        deliveryDate: order.rentalDetails.deliveryDate,
        deliveryTime: order.rentalDetails.deliveryTime,
        pickupDate: order.rentalDetails.pickupDate,
        pickupTime: order.rentalDetails.pickupTime,
        eventDate: order.rentalDetails.eventDate,
        eventTime: order.rentalDetails.eventTime,
      };
    }

    return successHelper(
      res,
      responseData,
      "Bestelling succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Error fetching order:", error);
    return errorHelper(res, error, "Bestelling ophalen mislukt", 500);
  }
};

const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const { sendEmail } = require("../utilities/email");

    const order = await Order.findById(id).populate(
      "assignedDriver",
      "fullName email"
    );
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    // Capture the previous status BEFORE updating, to guard against double-decrement
    const previousSaleStatus = order.orderType === "Sale" ? order.orderStatus?.sale : null;

    if (order.orderType === "Sale") {
      order.orderStatus.sale = status;
    } else if (order.orderType === "Rental") {
      order.orderStatus.rental = status;
    }

    // When admin sets sale order to "delivered" (e.g. self-pickup), decrement inventory like driver markAsDelivered
    // Guard: only decrement when status is actually CHANGING to "delivered" (not already "delivered")
    if (order.orderType === "Sale" && status === "delivered" && previousSaleStatus !== "delivered" && order.saleDetails?.orderedItems?.length > 0) {
      for (const item of order.saleDetails.orderedItems) {
        const inventoryItem = await InventoryItem.findOne({ name: item.char });
        if (!inventoryItem) {
          console.warn(`⚠️ [updateOrderStatus] Inventory item not found for character: ${item.char}`);
          continue;
        }
        const quantityBooked = inventoryItem.quantityBooked ?? 0;
        if (inventoryItem.quantityTotal - 1 < quantityBooked) {
          const available = inventoryItem.quantityTotal - quantityBooked;
          return errorHelper(
            res,
            null,
            `Kan niet op geleverd zetten: voorraad voor ${item.char} mag niet onder de geboekte hoeveelheid (${quantityBooked}) komen. Totaal: ${inventoryItem.quantityTotal}, beschikbaar: ${available}.`,
            400
          );
        }
        inventoryItem.quantityTotal -= 1;
        await inventoryItem.save();
        try {
          await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after delivery - updateOrderStatus");
        } catch (err) {
          console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
        }
      }
    }

    await order.save();

    const statusLabel =
      order.orderType === "Sale"
        ? order.orderStatus.sale
        : order.orderStatus.rental;

    if (!isHistorical && statusLabel === "closed" && order.assignedDriver) {
      try {
        const {
          createDriverNotification,
        } = require("../utilities/notifications");
        const driverId = order.assignedDriver._id || order.assignedDriver;
        await createDriverNotification(
          "Order has been closed",
          `Order ${order.orderId} has been closed by the admin. This order is no longer assigned to you.`,
          `Order ${order.orderId} Closed`,
          order._id,
          driverId,
          "order_closed"
        );
        console.log(
          `✅ Driver notification sent for closed order ${order.orderId} to driver ${driverId}`
        );
      } catch (notificationError) {
        console.error(
          `❌ Failed to send driver notification for closed order ${order.orderId}:`,
          notificationError.message
        );
      }
    }

    const customerEmail = order.customerDetails?.email;
    const driverEmail = order.assignedDriver?.email;
    const adminEmail =
      process.env.ADMIN_EMAIL || process.env.SMTP_USER || "admin@sirldital.com";
    const customerName = order.customerDetails?.fullName || "Klant";

    const emailSubject = `Bestelling ${order.orderId} - Status Update: ${statusLabel}`;
    const emailHtml = `
      <h2>Bestelstatus Bijgewerkt</h2>
      <p>Beste ${customerName},</p>
      <p>De status van uw bestelling <strong>${order.orderId}</strong> is bijgewerkt naar: <strong>${statusLabel}</strong></p>
      <br/>
      <p>Met vriendelijke groet,<br/>XXL Lichtletters Team</p>
    `;

    if (!isHistorical) {
      const emailPromises = [];
      if (customerEmail) {
        emailPromises.push(
          sendEmail(customerEmail, emailSubject, "", emailHtml)
            .then(() =>
              console.log(
                `✅ Customer email sent successfully to ${customerEmail} for order ${order.orderId}`
              )
            )
            .catch((err) => {
              console.error(
                `❌ Customer email failed for order ${order.orderId}:`,
                err.message
              );
              console.error(`❌ Customer email address: ${customerEmail}`);
              console.error(`❌ Full error:`, err);
            })
        );
      }
      if (driverEmail) {
        emailPromises.push(
          sendEmail(driverEmail, emailSubject, "", emailHtml).catch((err) =>
            console.error("Driver email failed:", err)
          )
        );
      }
      emailPromises.push(
        sendEmail(adminEmail, emailSubject, "", emailHtml).catch((err) =>
          console.error("Admin email failed:", err)
        )
      );

      await Promise.all(emailPromises);
    } else {
      console.log(`🔕 Skipping status update notifications for historical order ${order.orderId}`);
    }

    return successHelper(res, order, "Bestelstatus succesvol bijgewerkt", 200);
  } catch (error) {
    return errorHelper(res, error, "Bestelstatus bijwerken mislukt", 500);
  }
};

const updatePaymentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentStatus } = req.body;

    if (!["paid", "unpaid", "to_be_paid"].includes(paymentStatus)) {
      return errorHelper(res, null, "Ongeldige betalingsstatus", 400);
    }

    const order = await Order.findById(id);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    const wasAlreadyToBePaid = order.paymentStatus === "to_be_paid";

    console.log(`📋 [PAYMENT AUDIT] Order ${order.orderId} | ${order.paymentStatus} → ${paymentStatus} | by: ${req.user?.email || "unknown-caller"} | at: ${new Date().toISOString()}`);

    order.paymentStatus = paymentStatus;

    if (
      (paymentStatus === "paid" || paymentStatus === "to_be_paid") &&
      order.orderType === "Rental" &&
      order.orderStatus?.rental === "planned"
    ) {
      order.orderStatus.rental = "active";
    }

    await order.save();

    if (paymentStatus === "to_be_paid" && !wasAlreadyToBePaid) {
      try {
        const isSale = order.orderType === "Sale";
        const details = isSale ? order.saleDetails : order.rentalDetails;
        const quantity = details?.quantity || 1;
        const orderedItems = details?.orderedItems || [];

        if (orderedItems.length > 0) {
          console.log(`📦 [TO_BE_PAID] Reserving inventory for order ${order.orderId}`);
          await reserveInventoryItems(orderedItems, quantity);
          console.log(`✅ [TO_BE_PAID] Inventory reserved for order ${order.orderId}`);
          for (const item of orderedItems) {
            try {
              const inventoryItem = await InventoryItem.findOne({ name: item.char });
              if (inventoryItem && !isHistorical) {
                await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after reserve - to_be_paid");
              }
            } catch (err) {
              console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
            }
          }
        }
      } catch (invErr) {
        console.error(`❌ [TO_BE_PAID] Failed to reserve inventory for order ${order.orderId}:`, invErr.message);
      }

      const customerEmail = order.customerDetails?.email;
      const customerName = order.customerDetails?.fullName || "Customer";
      if (!isHistorical && customerEmail) {
        try {
          const pdfPath = await generateQuotePDF(order);
          const emailHTML = await renderEmailTemplate("orderConfirmationToBePaid.ejs", {
            fullName: customerName,
            orderId: order.orderId,
            totalAmount: (order.priceBreakdown?.grandTotal || order.totalAmount || 0).toFixed(2),
            orderType: order.orderType,
            priceBreakdown: order.priceBreakdown ? {
              basePrice: (order.priceBreakdown.basePrice || 0).toFixed(2),
              rentalSurcharge: (order.priceBreakdown.rentalSurcharge || 0).toFixed(2),
              transportCost: (order.priceBreakdown.deliveryFee || 0).toFixed(2),
              subtotalBeforeVat: (order.priceBreakdown.subtotalBeforeVat || 0).toFixed(2),
              vat: (order.priceBreakdown.vat || 0).toFixed(2),
              grandTotal: (order.priceBreakdown.grandTotal || 0).toFixed(2),
            } : null,
            currency: "EUR",
            year: new Date().getFullYear(),
            language: order.customerDetails?.language || "nl",
          });
          await sendEmail(
            customerEmail,
            order.orderType === "Sale"
              ? `Uw verkooporder is bevestigd - ${order.orderId}`
              : `Uw huurorder is bevestigd - ${order.orderId}`,
            "Uw factuur is bijgevoegd als PDF.",
            emailHTML,
            null,
            [{ filename: `invoice_${order._id}.pdf`, path: pdfPath }]
          );
          console.log(`✅ [TO_BE_PAID] Confirmation email sent to ${customerEmail} for order ${order.orderId}`);
          try { require("fs").unlinkSync(pdfPath); } catch (e) { console.warn("PDF cleanup failed:", e.message); }
        } catch (emailErr) {
          console.error(`❌ [TO_BE_PAID] Failed to send confirmation email for order ${order.orderId}:`, emailErr.message);
        }
      } else if (isHistorical) {
        console.log(`🔕 Skipping to_be_paid customer confirmation for historical order ${order.orderId}`);
      }
    }

    if (!isHistorical && (paymentStatus === "paid" || (paymentStatus === "to_be_paid" && !wasAlreadyToBePaid))) {
      const {
        updateOverbookedBannerNotification,
      } = require("../utilities/notifications");
      await updateOverbookedBannerNotification().catch((err) =>
        console.error(
          "Failed to update banner notification after payment status update:",
          err.message
        )
      );

      if (!order.assignedDriver) {
        const {
          notifyAllDriversUnassignedOrder,
        } = require("../utilities/notifications");
        const allDrivers = await Driver.find({ isActive: true });
        await notifyAllDriversUnassignedOrder(order, allDrivers).catch((err) =>
          console.error(
            "Failed to notify drivers about unassigned order:",
            err.message
          )
        );
      }
    } else if (isHistorical) {
      console.log(`🔕 Skipping payment-status notifications for historical order ${order.orderId}`);
    }

    return successHelper(
      res,
      order,
      "Betalingsstatus succesvol bijgewerkt",
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Betalingsstatus bijwerken mislukt", 500);
  }
};

const markAsPaid = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await Order.findById(id);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    if (order.paymentStatus === "paid") {
      return errorHelper(
        res,
        null,
        "Bestelling is al gemarkeerd als betaald",
        400
      );
    }

    console.log(`📋 [PAYMENT AUDIT] Order ${order.orderId} | ${order.paymentStatus} → paid | by: ${req.user?.email || "unknown-caller"} | at: ${new Date().toISOString()}`);

    order.paymentStatus = "paid";
    const paymentTime = new Date();

    if (
      order.orderType === "Rental" &&
      order.orderStatus?.rental === "planned"
    ) {
      order.orderStatus.rental = "active";
    }
    if (order.orderType === "Sale") {
      order.orderStatus.sale = "planned";
      if (!order.saleDetails) {
        order.saleDetails = {};
      }
      if (!order.saleDetails.expectedDeliveryDate) {
        order.saleDetails.expectedDeliveryDate = paymentTime;
      }
    }

    await order.save();

    try {
      const isSale = order.orderType === "Sale";
      const details = isSale ? order.saleDetails : order.rentalDetails;
      const quantity = details?.quantity || 1;
      const orderedItems = details?.orderedItems || [];

      if (orderedItems.length > 0) {
        console.log(`📦 Reserving inventory for paid order ${order.orderId}`);
        await reserveInventoryItems(orderedItems, quantity);
        console.log(`✅ Inventory reserved successfully for order ${order.orderId}`);
        // Real-time low stock check after reserving inventory
        for (const item of orderedItems) {
          try {
            const inventoryItem = await InventoryItem.findOne({ name: item.char });
            if (inventoryItem && !isHistorical) {
              await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after reserve - mark paid Rental");
            }
          } catch (err) {
            console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
          }
        }
      }
    } catch (inventoryError) {
      console.error(
        `❌ Failed to reserve inventory for order ${order.orderId}:`,
        inventoryError.message
      );
      // Log but don't fail the payment confirmation
      // You may want to send an admin notification here
    }

    // Send response immediately; run notifications/emails asynchronously after
    const runAfterResponse = async () => {
      if (!isHistorical) {
        try {
          const {
            updateOverbookedBannerNotification,
          } = require("../utilities/notifications");
          await updateOverbookedBannerNotification();
        } catch (err) {
          console.error(
            "Failed to update banner notification after marking as paid:",
            err.message
          );
        }
      } else {
        console.log(`🔕 Skipping markAsPaid notifications for historical order ${order.orderId}`);
      }
      if (!isHistorical && !order.assignedDriver) {
        try {
          const Driver = require("../models/driver");
          const {
            notifyAllDriversUnassignedOrder,
          } = require("../utilities/notifications");
          const allDrivers = await Driver.find({ isActive: true });
          await notifyAllDriversUnassignedOrder(order, allDrivers);
        } catch (err) {
          console.error(
            "Failed to notify drivers about unassigned order:",
            err.message
          );
        }
      }
      const amountPaid = (
        order.priceBreakdown?.grandTotal ||
        order.totalAmount ||
        0
      ).toFixed(2);
      const customerEmail = order.customerDetails?.email;
      const customerName = order.customerDetails?.fullName || "Customer";
      if (!isHistorical && customerEmail) {
        try {
          const emailHTML = await renderEmailTemplate("paymentConfirmation.ejs", {
            fullName: customerName,
            orderId: order.orderId,
            orderType: order.orderType,
            amountPaid: amountPaid,
            priceBreakdown: order.priceBreakdown
              ? {
                basePrice: (order.priceBreakdown.basePrice || 0).toFixed(2),
                rentalSurcharge: (
                  order.priceBreakdown.rentalSurcharge || 0
                ).toFixed(2),
                deliveryFee: (order.priceBreakdown.deliveryFee || 0).toFixed(2),
                vat: (order.priceBreakdown.vat || 0).toFixed(2),
                grandTotal: (order.priceBreakdown.grandTotal || 0).toFixed(2),
              }
              : null,
            language: order.customerDetails?.language || "en",
            year: new Date().getFullYear(),
          });
          await sendEmail(
            customerEmail,
            `Betaling bevestigd - ${order.orderId}`,
            `Your payment of €${amountPaid} has been received for order ${order.orderId}.`,
            emailHTML
          );
        } catch (emailError) {
          console.error(
            "Failed to send payment confirmation email:",
            emailError
          );
        }
      }
      try {
        if (!isHistorical) {
          await checkAndNotifyOverbookedItems(order);
        }
      } catch (overbookedError) {
        console.error("Failed to check overbooked items:", overbookedError);
      }
    };
    runAfterResponse().catch((err) =>
      console.error("markAsPaid post-response tasks:", err)
    );

    return successHelper(
      res,
      order,
      "Bestelling succesvol gemarkeerd als betaald",
      200
    );
  } catch (error) {
    return errorHelper(
      res,
      error,
      "Bestelling als betaald markeren mislukt",
      500
    );
  }
};

const setCustomOrderPaymentAmount = async (req, res) => {
  console.log('\n🔵 ===== FUNCTION START: setCustomOrderPaymentAmount =====');
  console.log('⏰ Timestamp:', new Date().toISOString());

  try {
    const { orderId } = req.params;
    const { paymentAmount } = req.body;

    console.log('📥 STEP 1: Input Parameters');
    console.log('  - Order ID:', orderId);
    console.log('  - Payment Amount:', paymentAmount);
    console.log('  - Payment Amount Type:', typeof paymentAmount);
    console.log('  - Payment Amount Parsed:', parseFloat(paymentAmount));
    console.log('  - req.body:', JSON.stringify(req.body, null, 2));
    console.log('  - req.params:', JSON.stringify(req.params, null, 2));

    console.log('\n📦 STEP 2: Finding Order');
    const order = await Order.findById(orderId);

    console.log('  - Order found:', !!order);
    if (!order) {
      console.log('  ❌ Order not found, returning 404');
      return res.status(404).json({ error: 'Order not found' });
    }

    console.log('  - Order ID:', order._id);
    console.log('  - Order Type:', order.orderType);
    console.log('  - Sale Type:', order.saleDetails?.saleType);
    console.log('  - Custom Order Status:', order.customOrderStatus);
    console.log('  - Customer Email:', order.customerDetails?.email);

    console.log('\n💰 STEP 3: Extracting Price Breakdown');
    console.log('  - order.priceBreakdown exists:', !!order.priceBreakdown);
    console.log('  - order.priceBreakdown type:', typeof order.priceBreakdown);

    const currentPriceBreakdown = order.priceBreakdown || {};
    console.log('  - currentPriceBreakdown keys:', Object.keys(currentPriceBreakdown));

    console.log('\n🚚 STEP 4: Extracting Transport Data');

    console.log('  - Checking transportBreakdown...');
    console.log('    * currentPriceBreakdown.transportBreakdown exists:', !!currentPriceBreakdown.transportBreakdown);
    console.log('    * Type:', typeof currentPriceBreakdown.transportBreakdown);

    const existingTransportBreakdown = currentPriceBreakdown.transportBreakdown;
    console.log('  - existingTransportBreakdown:', JSON.stringify(existingTransportBreakdown, null, 2));

    console.log('  - Checking transportCost...');
    console.log('    * currentPriceBreakdown.transportCost:', currentPriceBreakdown.transportCost);

    const existingTransportCost = currentPriceBreakdown.transportCost || 0;
    console.log('  - existingTransportCost:', existingTransportCost);

    console.log('  - Checking deliveryFee...');
    console.log('    * currentPriceBreakdown.deliveryFee:', currentPriceBreakdown.deliveryFee);

    const existingDeliveryFee = currentPriceBreakdown.deliveryFee || 0;
    console.log('  - existingDeliveryFee:', existingDeliveryFee);

    console.log('  - Checking deliveryVat...');
    console.log('    * currentPriceBreakdown.deliveryVat:', currentPriceBreakdown.deliveryVat);

    const existingDeliveryVat = currentPriceBreakdown.deliveryVat || 0;
    console.log('  - existingDeliveryVat:', existingDeliveryVat);

    console.log('\n🧮 STEP 5: Calculating New Prices');

    const basePrice = parseFloat(paymentAmount);
    console.log('  - basePrice (parsed):', basePrice);
    console.log('  - basePrice type:', typeof basePrice);
    console.log('  - basePrice isNaN:', isNaN(basePrice));

    const subtotalBeforeVat = basePrice + existingDeliveryFee;
    console.log('  - Calculation: basePrice + existingDeliveryFee');
    console.log('    * basePrice:', basePrice);
    console.log('    * existingDeliveryFee:', existingDeliveryFee);
    console.log('    * Result: subtotalBeforeVat =', subtotalBeforeVat);

    const vat = subtotalBeforeVat * 0.21;
    console.log('  - Calculation: subtotalBeforeVat * 0.21');
    console.log('    * subtotalBeforeVat:', subtotalBeforeVat);
    console.log('    * Result: vat =', vat);

    const grandTotal = subtotalBeforeVat + vat;
    console.log('  - Calculation: subtotalBeforeVat + vat');
    console.log('    * subtotalBeforeVat:', subtotalBeforeVat);
    console.log('    * vat:', vat);
    console.log('    * Result: grandTotal =', grandTotal);

    console.log('\n📊 STEP 5 Summary:');
    console.log('  1. Base Price (items, excl VAT):', basePrice.toFixed(2));
    console.log('  2. Transport Fee (excl VAT):', existingDeliveryFee.toFixed(2));
    console.log('  3. Subtotal Before VAT:', subtotalBeforeVat.toFixed(2));
    console.log('  4. VAT (21%):', vat.toFixed(2));
    console.log('  5. Grand Total (incl VAT):', grandTotal.toFixed(2));

    console.log('\n🔧 STEP 6: Updating Order Fields Individually');
    console.log('  - Strategy: Update each field separately to avoid Mongoose subdocument issues');

    console.log('  - Setting order.priceBreakdown.basePrice =', basePrice);
    order.priceBreakdown.basePrice = basePrice;

    console.log('  - Setting order.priceBreakdown.rentalSurcharge = 0');
    order.priceBreakdown.rentalSurcharge = 0;

    console.log('  - Setting order.priceBreakdown.deliveryFee =', existingDeliveryFee);
    order.priceBreakdown.deliveryFee = existingDeliveryFee;

    console.log('  - Setting order.priceBreakdown.deliveryVat =', existingDeliveryVat);
    order.priceBreakdown.deliveryVat = existingDeliveryVat;

    console.log('  - Setting order.priceBreakdown.deliveryTotal =', existingTransportCost);
    order.priceBreakdown.deliveryTotal = existingTransportCost;

    console.log('  - Setting order.priceBreakdown.transportCost =', existingTransportCost);
    order.priceBreakdown.transportCost = existingTransportCost;

    console.log('  - Setting order.priceBreakdown.subtotalBeforeVat =', subtotalBeforeVat);
    order.priceBreakdown.subtotalBeforeVat = subtotalBeforeVat;

    console.log('  - Setting order.priceBreakdown.vat =', vat);
    order.priceBreakdown.vat = vat;

    console.log('  - Setting order.priceBreakdown.grandTotal =', grandTotal);
    order.priceBreakdown.grandTotal = grandTotal;

    console.log('  - Setting order.priceBreakdown.basePriceBreakdown = []');
    order.priceBreakdown.basePriceBreakdown = [];

    console.log('\n🚚 STEP 7: Preserving Transport Breakdown');
    if (existingTransportBreakdown) {
      console.log('  ✅ Transport breakdown EXISTS - preserving it');
      console.log('  - existingTransportBreakdown value:', JSON.stringify(existingTransportBreakdown, null, 2));
      console.log('  - Setting order.priceBreakdown.transportBreakdown');

      order.priceBreakdown.transportBreakdown = {
        numberOfBoxes: existingTransportBreakdown.numberOfBoxes,
        costPerBox: existingTransportBreakdown.costPerBox,
        distance: existingTransportBreakdown.distance,
        costPerKm: existingTransportBreakdown.costPerKm,
        durationMinutes: existingTransportBreakdown.durationMinutes,
        baseCost: existingTransportBreakdown.baseCost,
        vatOnTransport: existingTransportBreakdown.vatOnTransport,
        totalCost: existingTransportBreakdown.totalCost,
        Self: existingTransportBreakdown.Self,
      };

      console.log('  - Transport breakdown set successfully');
    } else {
      console.log('  ⚠️  Transport breakdown DOES NOT EXIST - skipping');
    }

    console.log('\n📋 STEP 8: Marking Modified');
    console.log('  - Calling order.markModified("priceBreakdown")');
    order.markModified('priceBreakdown');
    console.log('  - priceBreakdown marked as modified');

    console.log('\n📋 STEP 9: Final priceBreakdown State Before Save');
    console.log('  - order.priceBreakdown:', JSON.stringify(order.priceBreakdown, null, 2));
    console.log('  - Keys:', Object.keys(order.priceBreakdown.toObject ? order.priceBreakdown.toObject() : order.priceBreakdown));
    console.log('  - transportBreakdown exists:', !!order.priceBreakdown.transportBreakdown);
    console.log('  - transportBreakdown value:', JSON.stringify(order.priceBreakdown.transportBreakdown, null, 2));

    console.log('\n🔄 STEP 10: Updating Custom Order Status');
    console.log('  - Current customOrderStatus:', order.customOrderStatus);
    console.log('  - Allowed enum values: ["pending_admin_quote", "quote_sent", null]');
    console.log('  - Setting order.customOrderStatus to "quote_sent"');

    order.customOrderStatus = 'quote_sent';

    console.log('  - New customOrderStatus:', order.customOrderStatus);

    console.log('\n💾 STEP 11: Saving Order');
    console.log('  - Calling order.save()...');

    const savedOrder = await order.save();

    console.log('  ✅ Order saved successfully');
    console.log('  - Saved order ID:', savedOrder._id);
    console.log('  - Saved order customOrderStatus:', savedOrder.customOrderStatus);
    console.log('  - Saved order priceBreakdown:', JSON.stringify(savedOrder.priceBreakdown, null, 2));
    console.log('  - Saved transportBreakdown exists:', !!savedOrder.priceBreakdown.transportBreakdown);

    console.log('\n📧 STEP 12: Preparing Email Data');
    console.log('  - Generating payment link...');

    const paymentLink = getPaymentLink(savedOrder.orderId);
    console.log('  - Payment Link:', paymentLink);
    console.log('  - Customer Email:', savedOrder.customerDetails.email);
    console.log('  - Customer Name:', savedOrder.customerDetails.fullName);
    console.log('  - Customer Language:', savedOrder.customerDetails.language);

    const emailData = {
      fullName: savedOrder.customerDetails.fullName,
      orderId: savedOrder.orderId,
      saleType: savedOrder.saleDetails?.saleType,
      designType: savedOrder.saleDetails?.designType || null,
      totalAmount: savedOrder.priceBreakdown.grandTotal.toFixed(2),
      priceBreakdown: {
        basePrice: savedOrder.priceBreakdown.basePrice.toFixed(2),
        transportCost: savedOrder.priceBreakdown.transportCost.toFixed(2),
        subtotalBeforeVat: savedOrder.priceBreakdown.subtotalBeforeVat.toFixed(2),
        vat: savedOrder.priceBreakdown.vat.toFixed(2),
        grandTotal: savedOrder.priceBreakdown.grandTotal.toFixed(2)
      },
      paymentLink: paymentLink,
      year: new Date().getFullYear()
    };

    console.log('  - Email data prepared:', JSON.stringify(emailData, null, 2));

    console.log('\n📮 STEP 13: Rendering Email Template');
    console.log('  - Template: customQuoteAccepted.ejs');
    console.log('  - Data keys:', Object.keys(emailData));

    let emailHtml;
    let emailText;

    try {
      console.log('  - Calling renderEmailTemplate...');

      emailHtml = await renderEmailTemplate('customQuoteAccepted.ejs', emailData);

      console.log('  ✅ Email template rendered successfully');
      console.log('  - HTML length:', emailHtml.length, 'characters');

      emailText = `Uw offerte voor bestelling ${emailData.orderId} is goedgekeurd. Totaalbedrag: €${emailData.totalAmount}. Klik op de link in de email om te betalen.`;
      console.log('  - Plain text fallback created');

    } catch (renderError) {
      console.log('  ❌ Email template rendering failed');
      console.log('    - Error message:', renderError.message);
      console.log('    - Error stack:', renderError.stack);
      throw renderError;
    }

    console.log('\n📮 STEP 14: Sending Email');
    console.log('  - Recipient:', savedOrder.customerDetails.email);
    console.log('  - Language:', savedOrder.customerDetails.language);
    console.log('  - Email HTML type:', typeof emailHtml);
    console.log('  - Email HTML length:', emailHtml ? emailHtml.length : 0);

    const emailSubject = 'Uw Offerte is Goedgekeurd! 🎉'

    console.log('  - Subject:', emailSubject);

    try {
      console.log('  - Calling sendEmail function...');

      await sendEmail(
        savedOrder.customerDetails.email,
        emailSubject,
        emailText,
        emailHtml
      );

      console.log('  ✅ Email sent successfully');
    } catch (emailError) {
      console.log('  ⚠️  Email sending failed (non-blocking):');
      console.log('    - Error message:', emailError.message);
      console.log('    - Error stack:', emailError.stack);
      console.log('  - Continuing with response despite email failure');
    }

    console.log('\n📤 STEP 15: Sending Response');
    const responseData = {
      message: 'Custom order payment amount set successfully',
      order: {
        orderId: savedOrder.orderId,
        priceBreakdown: savedOrder.priceBreakdown,
        customOrderStatus: savedOrder.customOrderStatus
      },
      emailSent: true
    };

    console.log('  - Response data keys:', Object.keys(responseData));
    console.log('  - Response order keys:', Object.keys(responseData.order));
    console.log('\n✅ ===== FUNCTION COMPLETED SUCCESSFULLY =====\n');

    return res.status(200).json(responseData);

  } catch (error) {
    console.log('\n❌ ===== ERROR CAUGHT IN TRY-CATCH =====');
    console.log('  - Error message:', error.message);
    console.log('  - Error name:', error.name);
    console.log('  - Error stack:', error.stack);

    if (error.name === 'ValidationError') {
      console.log('\n🔴 MONGOOSE VALIDATION ERROR!');
      console.log('  - Validation errors:', JSON.stringify(error.errors, null, 2));

      if (error.errors['priceBreakdown.transportBreakdown']) {
        console.log('\n🚨 transportBreakdown validation failed!');
        console.log('  - Error details:', error.errors['priceBreakdown.transportBreakdown']);
      }

      if (error.errors['customOrderStatus']) {
        console.log('\n🚨 customOrderStatus validation failed!');
        console.log('  - Error details:', error.errors['customOrderStatus']);
        console.log('  - Value attempted:', error.errors['customOrderStatus'].value);
        console.log('  - Valid enum values: ["pending_admin_quote", "quote_sent", null]');
      }
    }

    console.log('\n📋 Full Error object:', error);
    console.log('\n❌ ===== FUNCTION FAILED =====\n');

    res.status(500).json({
      error: 'Failed to set custom order payment amount',
      details: error.message
    });
  }
};

const updateDeliveryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { deliveryStatus, pickupDate, deliveryDate } = req.body;
    const { sendEmail } = require("../utilities/email");

    if (deliveryStatus === "picked-up") {
      console.warn(
        "[updateDeliveryStatus] rejected picked-up: use PUT /api/driver/orders/pick-up/:orderId (markAsPickedUp) for inventory and rental completion.",
      );
      return errorHelper(
        res,
        null,
        "Bezorgstatus 'picked-up' kan hier niet worden gezet. Gebruik het ophaal-endpoint (chauffeur/admin): PUT /api/driver/orders/pick-up/:orderId — dit werkt inventaris en verhuurstatus correct bij.",
        400,
      );
    }

    const validStatuses = [
      "not-applicable",
      "planned",
      "delivered",
      "overdue",
    ];
    if (!validStatuses.includes(deliveryStatus)) {
      return errorHelper(res, null, "Ongeldige bezorgstatus", 400);
    }

    if (deliveryStatus === "planned") {
      if (!pickupDate || !deliveryDate) {
        return errorHelper(
          res,
          null,
          "pickupDate and deliveryDate are required when setting status to 'planned'",
          400
        );
      }
    }

    const order = await Order.findById(id).populate(
      "assignedDriver",
      "fullName email"
    );
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    const updateData = { deliveryStatus };

    if (deliveryStatus === "planned") {
      updateData.pickupDate = new Date(pickupDate);
      updateData.deliveryDate = new Date(deliveryDate);
    }

    const updatedOrder = await Order.findByIdAndUpdate(id, updateData, {
      new: true,
    }).populate("assignedDriver", "fullName email");

    const customerEmail = updatedOrder.customerDetails?.email;
    const driverEmail = updatedOrder.assignedDriver?.email;
    const adminEmail =
      process.env.ADMIN_EMAIL || process.env.SMTP_USER || "admin@sirldital.com";
    const customerName = updatedOrder.customerDetails?.fullName || "Klant";

    const emailSubject = `Bestelling ${updatedOrder.orderId} - Bezorgstatus: ${deliveryStatus}`;
    const emailHtml = `
      <h2>Bezorgstatus Bijgewerkt</h2>
      <p>Beste ${customerName},</p>
      <p>De bezorgstatus van uw bestelling <strong>${updatedOrder.orderId}</strong> is bijgewerkt naar: <strong>${deliveryStatus}</strong></p>
      <br/>
      <p>Met vriendelijke groet,<br/>XXL Lichtletters Team</p>
    `;

    if (!isPastOrderByAmsterdam(order)) {
      const emailPromises = [];
      if (customerEmail) {
        emailPromises.push(
          sendEmail(customerEmail, emailSubject, "", emailHtml)
            .then(() =>
              console.log(
                `✅ Customer email sent successfully to ${customerEmail} for order ${order.orderId}`
              )
            )
            .catch((err) => {
              console.error(
                `❌ Customer email failed for order ${order.orderId}:`,
                err.message
              );
              console.error(`❌ Customer email address: ${customerEmail}`);
              console.error(`❌ Full error:`, err);
            })
        );
      }
      if (driverEmail) {
        emailPromises.push(
          sendEmail(driverEmail, emailSubject, "", emailHtml).catch((err) =>
            console.error("Driver email failed:", err)
          )
        );
      }
      emailPromises.push(
        sendEmail(adminEmail, emailSubject, "", emailHtml).catch((err) =>
          console.error("Admin email failed:", err)
        )
      );

      await Promise.all(emailPromises);
    } else {
      console.log(`🔕 Skipping delivery status emails for past order ${order.orderId}`);
    }

    return successHelper(
      res,
      updatedOrder,
      "Delivery status updated successfully",
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Bezorgstatus bijwerken mislukt", 500);
  }
};

const assignDriver = async (req, res) => {
  try {
    const { id } = req.params;
    const { driverId } = req.body;

    if (!driverId) {
      return errorHelper(res, null, "Chauffeur-ID is vereist", 400);
    }

    const order = await Order.findById(id);
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    if (order.assignedDriver) {
      return errorHelper(
        res,
        null,
        "Order already has an assigned driver",
        400
      );
    }

    const driver = await Driver.findById(driverId);
    if (!driver) {
      return errorHelper(res, null, "Chauffeur niet gevonden", 404);
    }

    if (!driver.isActive) {
      return errorHelper(
        res,
        null,
        "Kan geen inactieve chauffeur toewijzen aan bestelling",
        400
      );
    }

    const now = new Date();
    order.assignedDriver = driverId;
    order.driverStatus = "assigned";
    order.assignedAt = now;

    if (!order.statusHistory) {
      order.statusHistory = [];
    }
    order.statusHistory.push({
      status: "assigned",
      driverId: driver._id,
      driverName: driver.fullName,
      driverEmail: driver.email,
      timestamp: now,
      note: `Driver ${driver.fullName} was assigned to this order`,
    });

    await order.save();

    const updatedOrder = await Order.findById(id).populate(
      "assignedDriver",
      "fullName email phoneNumber"
    );

    await notifyDriverAssignment(driver, order);

    return successHelper(
      res,
      updatedOrder,
      "Chauffeur succesvol toegewezen en melding verzonden",
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Chauffeur toewijzen mislukt", 500);
  }
};

const getUnassignedOrders = async (req, res) => {
  try {
    const filter = {
      assignedDriver: null,
      $and: [
        {
          $nor: [
            { deliveryMethod: "PostNL" },
            { "transportDetails.deliveryCompany": "PostNL" },
            { "transportDetails.transportType": "PostNL" },
            { transportType: "PostNL" },
            { deliveryMethod: "Self" },
            { "transportDetails.deliveryCompany": "Self" },
            { "transportDetails.transportType": "Self" },
            { transportType: "Self" },
          ],
        },
      ],
    };

    const orders = await Order.find(filter).sort({ createdAt: -1, _id: -1 });

    return successHelper(
      res,
      orders,
      "Niet-toegewezen bestellingen succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get Unassigned Orders Error:", error);
    return errorHelper(
      res,
      error,
      "Niet-toegewezen bestellingen ophalen mislukt",
      500
    );
  }
};

const notifyAllDriversUnassignedOrderAPI = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await Order.findById(id);
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    if (isPastOrderByAmsterdam(order)) {
      return successHelper(
        res,
        { orderId: order.orderId, driversNotified: 0 },
        "Historical order: no driver notifications sent",
        200
      );
    }

    if (order.assignedDriver) {
      return errorHelper(
        res,
        null,
        "Order already has an assigned driver",
        400
      );
    }

    const allDrivers = await Driver.find({ isActive: true });

    if (allDrivers.length === 0) {
      return errorHelper(res, null, "Geen actieve chauffeurs beschikbaar", 400);
    }

    await notifyAllDriversUnassignedOrder(order, allDrivers);

    return successHelper(
      res,
      {
        orderId: order.orderId,
        driversNotified: allDrivers.length,
      },
      `Unassigned order notification sent to ${allDrivers.length} drivers`,
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Chauffeurs melden mislukt", 500);
  }
};

/** VAT rate used for server-side recalculation on order update (21%). */
const UPDATE_ORDER_VAT_RATE = 0.21;

/**
 * Validates merged rental details (same rules as requestQuote): dates not in past,
 * deliveryDate ≤ eventDate ≤ pickupDate, same-day time order and 6-hour rule, time format HH:mm.
 * mergedRental should have date fields as Date or ISO string; times as "HH:mm".
 * Returns { valid: true } or { valid: false, message, statusCode }.
 */
function validateRentalDetailsForUpdate(mergedRental, options = {}) {
  if (!mergedRental) return { valid: true };
  const nowAmsterdam = getAmsterdamDateTime();
  const todayStartAmsterdam = nowAmsterdam.startOf("day");

  if (mergedRental.deliveryDate) {
    const deliveryDateAmsterdam = toAmsterdamDateTime(mergedRental.deliveryDate);
    if (!deliveryDateAmsterdam?.isValid) {
      return { valid: false, message: "Ongeldige bezorgdatum. Controleer het datumformaat.", statusCode: 400 };
    }
    if (!options.skipPastDateChecks && deliveryDateAmsterdam.startOf("day") < todayStartAmsterdam) {
      return { valid: false, message: "Bezorgdatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.", statusCode: 400 };
    }
  }
  if (mergedRental.eventDate) {
    const eventDateAmsterdam = toAmsterdamDateTime(mergedRental.eventDate);
    if (!eventDateAmsterdam?.isValid) {
      return { valid: false, message: "Ongeldige evenementdatum. Controleer het datumformaat.", statusCode: 400 };
    }
    if (!options.skipPastDateChecks && eventDateAmsterdam.startOf("day") < todayStartAmsterdam) {
      return { valid: false, message: "Evenementdatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.", statusCode: 400 };
    }
  }
  if (mergedRental.pickupDate) {
    const pickupDateAmsterdam = toAmsterdamDateTime(mergedRental.pickupDate);
    if (!pickupDateAmsterdam?.isValid) {
      return { valid: false, message: "Ongeldige ophaaldatum. Controleer het datumformaat.", statusCode: 400 };
    }
    const pickupDateStart = pickupDateAmsterdam.startOf("day");
    if (!options.skipPastDateChecks && pickupDateStart < todayStartAmsterdam) {
      return { valid: false, message: "Ophaaldatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.", statusCode: 400 };
    }

    if (mergedRental.eventDate) {
      const eventDateStart = toAmsterdamDateTime(mergedRental.eventDate).startOf("day");
      if (eventDateStart > pickupDateStart) {
        return { valid: false, message: "Evenementdatum moet op of vóór de ophaaldatum liggen. De evenementdatum moet tussen bezorg- en ophaaldatum vallen.", statusCode: 400 };
      }
      if (mergedRental.deliveryDate) {
        const deliveryDateStart = toAmsterdamDateTime(mergedRental.deliveryDate).startOf("day");
        if (deliveryDateStart > eventDateStart) {
          return { valid: false, message: "Bezorgdatum moet op of vóór de evenementdatum liggen. De evenementdatum moet tussen bezorg- en ophaaldatum vallen.", statusCode: 400 };
        }
      }

      const isSameDayOrder = pickupDateStart.equals(eventDateStart);
      if (isSameDayOrder) {
        if (mergedRental.deliveryTime) {
          const v = validateTimeFormat(mergedRental.deliveryTime, "Bezorgtijd");
          if (!v.valid) return { valid: false, message: v.error, statusCode: 400 };
        } else {
          return { valid: false, message: "Bezorgtijd is verplicht voor dezelfde-dag verhuur.", statusCode: 400 };
        }
        if (mergedRental.pickupTime) {
          const v = validateTimeFormat(mergedRental.pickupTime, "Ophaaltijd");
          if (!v.valid) return { valid: false, message: v.error, statusCode: 400 };
        } else {
          return { valid: false, message: "Ophaaltijd is verplicht voor dezelfde-dag verhuur.", statusCode: 400 };
        }
        const deliveryDateStart = mergedRental.deliveryDate ? toAmsterdamDateTime(mergedRental.deliveryDate).startOf("day") : eventDateStart;
        if (mergedRental.deliveryDate && !deliveryDateStart.equals(eventDateStart)) {
          return { valid: false, message: "Voor dezelfde-dag verhuur moet de bezorgdatum gelijk zijn aan de evenement- en ophaaldatum.", statusCode: 400 };
        }
        const isDeliveryToday = deliveryDateStart.equals(todayStartAmsterdam);
        if (isDeliveryToday && mergedRental.deliveryTime) {
          const [h, m] = mergedRental.deliveryTime.split(":").map(Number);
          const deliveryDateTime = nowAmsterdam.startOf("day").set({ hour: h, minute: m });
          const hoursFromNow = deliveryDateTime.diff(nowAmsterdam, "hours").hours;
          if (!options.skipPastDateChecks && hoursFromNow < 6) {
            const required = nowAmsterdam.plus({ hours: 6 }).toFormat("HH:mm");
            return { valid: false, message: `Voor bestellingen die vandaag worden bezorgd, moet de bezorgtijd minimaal 6 uur na de huidige tijd liggen. De vroegst mogelijke bezorgtijd is ${required}.`, statusCode: 400 };
          }
        }
      const [delH, delM] = mergedRental.deliveryTime.split(":").map(Number);
        const [pickH, pickM] = mergedRental.pickupTime.split(":").map(Number);
        const deliveryDt = deliveryDateStart.set({ hour: delH, minute: delM });
        const pickupDt = deliveryDateStart.set({ hour: pickH, minute: pickM });
        if (pickupDt <= deliveryDt) {
          return { valid: false, message: "Voor dezelfde-dag verhuur moet de ophaaltijd na de bezorgtijd liggen.", statusCode: 400 };
        }
        if (mergedRental.eventTime) {
          const v = validateTimeFormat(mergedRental.eventTime, "Evenementtijd");
          if (!v.valid) return { valid: false, message: v.error, statusCode: 400 };
          const [evH, evM] = mergedRental.eventTime.split(":").map(Number);
          const eventDt = deliveryDateStart.set({ hour: evH, minute: evM });
          if (eventDt <= deliveryDt) return { valid: false, message: "Evenementtijd moet na de bezorgtijd liggen.", statusCode: 400 };
          if (eventDt >= pickupDt) return { valid: false, message: "Evenementtijd moet voor de ophaaltijd liggen.", statusCode: 400 };
        }
      } else {
        if (pickupDateStart <= eventDateStart) {
          return { valid: false, message: "Ophaaldatum moet minimaal één dag na de evenementdatum zijn.", statusCode: 400 };
        }
      }
    }
  }

  if (mergedRental.deliveryTime) {
    const v = validateTimeFormat(mergedRental.deliveryTime, "Bezorgtijd");
    if (!v.valid) return { valid: false, message: v.error, statusCode: 400 };
  }
  if (mergedRental.pickupTime) {
    const v = validateTimeFormat(mergedRental.pickupTime, "Ophaaltijd");
    if (!v.valid) return { valid: false, message: v.error, statusCode: 400 };
  }
  if (mergedRental.eventTime) {
    const v = validateTimeFormat(mergedRental.eventTime, "Evenementtijd");
    if (!v.valid) return { valid: false, message: v.error, statusCode: 400 };
  }
  return { valid: true };
}

/**
 * Validates merged sale expectedDeliveryDate not in past.
 */
function validateSaleDetailsForUpdate(mergedSale, options = {}) {
  if (!mergedSale?.expectedDeliveryDate) return { valid: true };
  const todayStart = getAmsterdamDateTime().startOf("day");
  const expectedDate = toAmsterdamDateTime(mergedSale.expectedDeliveryDate).startOf("day");
  if (!options.skipPastDateChecks && expectedDate < todayStart) {
    return { valid: false, message: "Verwachte leverdatum kan niet in het verleden zijn. Selecteer een datum van vandaag of later.", statusCode: 400 };
  }
  return { valid: true };
}


/**
 * Safely converts a Mongoose document or subdocument to a plain JS object.
 * JSON round-trip guarantees all getter-based Mongoose fields are resolved
 * into real primitive values before we spread/mutate them.
 */
function toPlain(val) {
  if (val == null) return {};
  const raw = typeof val.toObject === "function" ? val.toObject() : val;
  return JSON.parse(JSON.stringify(raw));
}

/**
 * Recomputes subtotalBeforeVat, vat, grandTotal, totalAmount from:
 *   basePrice       (sum of basePriceBreakdown[].totalPrice, or merged.basePrice)
 *   rentalSurcharge
 *   deliveryFee     ← always the EX-VAT delivery fee
 *
 * subtotalBeforeVat = basePrice + rentalSurcharge + deliveryFee
 * vat               = subtotalBeforeVat × 21%
 * grandTotal        = subtotalBeforeVat + vat
 */
function recalculateOrderTotals(merged, orderType) {
  let basePrice = Number(merged.basePrice) || 0;
  if (Array.isArray(merged.basePriceBreakdown) && merged.basePriceBreakdown.length > 0) {
    basePrice =
      Math.round(
        merged.basePriceBreakdown.reduce((sum, line) => sum + (Number(line.totalPrice) || 0), 0) * 100
      ) / 100;
  }

  const rentalSurcharge = Number(merged.rentalSurcharge) || 0;
  const deliveryFee = Number(merged.deliveryFee) || 0;

  const rentalTotal =
    orderType === "Rental"
      ? Math.round((basePrice + rentalSurcharge) * 100) / 100
      : null;

  const subtotalBeforeVat = Math.round((basePrice + rentalSurcharge + deliveryFee) * 100) / 100;
  const vat = Math.round(subtotalBeforeVat * UPDATE_ORDER_VAT_RATE * 100) / 100;
  const grandTotal = Math.round((subtotalBeforeVat + vat) * 100) / 100;

  return {
    basePrice,
    rentalSurcharge,
    deliveryFee,
    rentalTotal,
    subtotalBeforeVat,
    vat,
    grandTotal,
    totalAmount: grandTotal,
  };
}

/**
 * deliveryFee is ex-VAT.
 * Derives deliveryVat and transportCost (VAT-inclusive) from it.
 *   deliveryVat   = deliveryFee × 21%
 *   transportCost = deliveryFee + deliveryVat   (VAT-inclusive)
 *   deliveryTotal = transportCost
 */
function ensureTransportDerivedFromDeliveryFee(merged) {
  const fee = Number(merged.deliveryFee);
  if (merged.deliveryFee === undefined || Number.isNaN(fee) || fee < 0) return merged;
  merged.deliveryVat = Math.round(fee * UPDATE_ORDER_VAT_RATE * 100) / 100;
  merged.transportCost = Math.round((fee + merged.deliveryVat) * 100) / 100;
  merged.deliveryTotal = merged.transportCost;
  return merged;
}

/**
 * transportCost is VAT-inclusive.
 * Back-calculates deliveryFee (ex-VAT) and deliveryVat from it.
 *   deliveryFee   = transportCost / 1.21   (ex-VAT)
 *   deliveryVat   = transportCost − deliveryFee
 *   deliveryTotal = transportCost
 */
function ensureDeliveryFeeDerivedFromTransportCost(merged) {
  const cost = Number(merged.transportCost);
  if (merged.transportCost === undefined || Number.isNaN(cost) || cost < 0) return merged;
  merged.deliveryFee = Math.round((cost / (1 + UPDATE_ORDER_VAT_RATE)) * 100) / 100;
  merged.deliveryVat = Math.round((cost - merged.deliveryFee) * 100) / 100;
  merged.deliveryTotal = cost;
  return merged;
}

const updateOrder = async (req, res) => {
  console.log("✅ updateOrder v2 loaded");
  try {
    const { id } = req.params;
    const body = req.body;

    // Block protected fields
    ["orderId", "_id", "createdAt", "__v", "previousPaymentStatus", "isHistoricalRecord", "paymentStatus"].forEach((field) => {
      if (body[field] !== undefined) {
        console.warn(`⚠️ Attempted to update protected field '${field}' on order ${id} - blocked`);
        delete body[field];
      }
    });

    const order = await Order.findById(id);
    if (!order) return errorHelper(res, null, "Bestelling niet gevonden", 404);

    // Lock checks
    const isRentalLocked =
      order.orderType === "Rental" &&
      (order.orderStatus?.rental === "completed" || order.orderStatus?.rental === "closed");
    const isSaleLocked = order.orderType === "Sale" && order.orderStatus?.sale === "closed";
    const isLocked = isRentalLocked || isSaleLocked;

    const onlyAdminNotesUpdate =
      isLocked &&
      body.adminNotes !== undefined &&
      Array.isArray(body.adminNotes) &&
      !body.itemsBreakdown &&
      !(body.priceBreakdown && typeof body.priceBreakdown === "object" && Object.keys(body.priceBreakdown).length > 0) &&
      !(body.rentalDetails && typeof body.rentalDetails === "object" && Object.keys(body.rentalDetails).length > 0) &&
      !(body.saleDetails && typeof body.saleDetails === "object" && Object.keys(body.saleDetails).length > 0) &&
      !(body.customerDetails && typeof body.customerDetails === "object" && Object.keys(body.customerDetails).length > 0);

    if (isLocked && !onlyAdminNotesUpdate) {
      return errorHelper(
        res, null,
        order.orderType === "Rental"
          ? "Voltooide of afgesloten verhuurbestellingen kunnen niet worden bewerkt. Alleen adminnotities kunnen worden toegevoegd of gewijzigd."
          : "Afgesloten verkoopbestellingen kunnen niet worden bewerkt. Alleen adminnotities kunnen worden toegevoegd of gewijzigd.",
        400
      );
    }

    // Require both lat+long when either is sent
    for (const [key, label] of [
      ["rentalDetails", "rentalDetails"],
      ["saleDetails", "saleDetails"],
      ["customerDetails", "customerDetails"],
    ]) {
      if (body[key] && typeof body[key] === "object") {
        const hasLat = body[key].lat !== undefined;
        const hasLong = body[key].long !== undefined;
        if (hasLat && !hasLong)
          return errorHelper(res, null, `Beide lat en long zijn verplicht bij het bijwerken van coördinaten (${label}).`, 400);
        if (hasLong && !hasLat)
          return errorHelper(res, null, `Beide lat en long zijn verplicht bij het bijwerken van coördinaten (${label}).`, 400);
      }
    }

    // ─── Negative value guard ─────────────────────────────────────────────────
    if (body.priceBreakdown?.deliveryFee !== undefined && Number(body.priceBreakdown.deliveryFee) < 0)
      return errorHelper(res, null, "Bezorgkosten kunnen niet negatief zijn.", 400);
    if (body.priceBreakdown?.transportCost !== undefined && Number(body.priceBreakdown.transportCost) < 0)
      return errorHelper(res, null, "Transportkosten kunnen niet negatief zijn.", 400);
    const _negativeItemCheck = body.itemsBreakdown?.items ?? body.itemsBreakdown;
    if (Array.isArray(_negativeItemCheck)) {
      for (const item of _negativeItemCheck) {
        if (item?.pricePerItem !== undefined && Number(item.pricePerItem) < 0)
          return errorHelper(res, null, `Prijs per stuk kan niet negatief zijn (karakter: "${item.character}").`, 400);
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    const setOps = {};

    // ─── itemsBreakdown ───────────────────────────────────────────────────────
    const rawItems = body.itemsBreakdown?.items ?? body.itemsBreakdown;
    const bodyItems = Array.isArray(rawItems) && rawItems.length > 0 ? rawItems : null;

    if (bodyItems) {
      const existing = toPlain(order.priceBreakdown);
      const existingBreakdown = Array.isArray(existing.basePriceBreakdown)
        ? existing.basePriceBreakdown
        : [];

      const priceByChar = {};
      bodyItems.forEach((item) => {
        const char = item?.character != null ? String(item.character).trim() : null;
        const price = item?.pricePerItem != null ? Number(item.pricePerItem) : NaN;
        if (char && !Number.isNaN(price)) priceByChar[char] = price;
      });

      const newBasePriceBreakdown = existingBreakdown.map((line) => {
        const plain = toPlain(line);
        const char = plain.character != null ? String(plain.character).trim() : null;
        const newPrice = char != null ? priceByChar[char] : undefined;
        if (newPrice != null) {
          const totalQuantity =
            Number(plain.totalQuantity) ||
            (Number(plain.quantity) || 1) * (Number(plain.countPerSet) || 1);
          return {
            ...plain,
            pricePerItem: Math.round(newPrice * 100) / 100,
            totalPrice: Math.round(newPrice * totalQuantity * 100) / 100,
          };
        }
        return plain;
      });

      const merged = { ...existing, basePriceBreakdown: newBasePriceBreakdown };

      if (body.priceBreakdown && typeof body.priceBreakdown === "object") {
        const pb = body.priceBreakdown;
        if (pb.deliveryFee !== undefined) merged.deliveryFee = Number(pb.deliveryFee);
        if (pb.deliveryVat !== undefined) merged.deliveryVat = Number(pb.deliveryVat);
        if (pb.deliveryTotal !== undefined) merged.deliveryTotal = Number(pb.deliveryTotal);
        if (pb.transportCost !== undefined) merged.transportCost = Number(pb.transportCost);
        if (pb.transportBreakdown !== undefined) merged.transportBreakdown = pb.transportBreakdown;
      }

      if (body.priceBreakdown?.deliveryFee !== undefined) {
        ensureTransportDerivedFromDeliveryFee(merged);
      } else if (body.priceBreakdown?.transportCost !== undefined) {
        ensureDeliveryFeeDerivedFromTransportCost(merged);
      }

      console.log("🧮 [updateOrder] merged transport before recalc:", {
        deliveryFee: merged.deliveryFee,
        deliveryVat: merged.deliveryVat,
        transportCost: merged.transportCost,
        deliveryTotal: merged.deliveryTotal,
      });

      const computed = recalculateOrderTotals(merged, order.orderType);

      setOps["priceBreakdown.basePrice"] = computed.basePrice;
      setOps["priceBreakdown.rentalSurcharge"] = computed.rentalSurcharge;
      setOps["priceBreakdown.deliveryFee"] = computed.deliveryFee;
      setOps["priceBreakdown.subtotalBeforeVat"] = computed.subtotalBeforeVat;
      setOps["priceBreakdown.vat"] = computed.vat;
      setOps["priceBreakdown.grandTotal"] = computed.grandTotal;
      if (computed.rentalTotal !== null)
        setOps["priceBreakdown.rentalTotal"] = computed.rentalTotal;
      setOps.totalAmount = computed.totalAmount;

      setOps["priceBreakdown.basePriceBreakdown"] = newBasePriceBreakdown.map((row) => ({
        character: row.character,
        countPerSet: row.countPerSet,
        quantity: row.quantity,
        totalQuantity: row.totalQuantity,
        pricePerItem: row.pricePerItem,
        originalPrice: row.originalPrice,
        discount: row.discount,
        totalPrice: row.totalPrice,
      }));

      setOps["priceBreakdown.deliveryVat"] = merged.deliveryVat ?? 0;
      setOps["priceBreakdown.deliveryTotal"] = merged.deliveryTotal ?? 0;
      setOps["priceBreakdown.transportCost"] = merged.transportCost ?? 0;
      if (merged.transportBreakdown !== undefined)
        setOps["priceBreakdown.transportBreakdown"] = merged.transportBreakdown;
    }

    // ─── priceBreakdown only (no itemsBreakdown) ─────────────────────────────
    const priceInputKeys = [
      "transportCost", "transportBreakdown",
      "deliveryFee", "deliveryVat", "deliveryTotal",
      "basePrice", "basePriceBreakdown", "rentalSurcharge",
    ];

    if (body.priceBreakdown && typeof body.priceBreakdown === "object" && !bodyItems) {
      const existing = toPlain(order.priceBreakdown);
      const incoming = body.priceBreakdown;
      const merged = { ...existing };

      priceInputKeys.forEach((k) => {
        if (incoming[k] !== undefined) merged[k] = incoming[k];
      });

      if (incoming.deliveryFee !== undefined) {
        ensureTransportDerivedFromDeliveryFee(merged);
      } else if (incoming.transportCost !== undefined) {
        ensureDeliveryFeeDerivedFromTransportCost(merged);
      }

      const computed = recalculateOrderTotals(merged, order.orderType);

      setOps["priceBreakdown.basePrice"] = computed.basePrice;
      setOps["priceBreakdown.rentalSurcharge"] = computed.rentalSurcharge;
      setOps["priceBreakdown.deliveryFee"] = computed.deliveryFee;
      setOps["priceBreakdown.subtotalBeforeVat"] = computed.subtotalBeforeVat;
      setOps["priceBreakdown.vat"] = computed.vat;
      setOps["priceBreakdown.grandTotal"] = computed.grandTotal;
      if (computed.rentalTotal !== null)
        setOps["priceBreakdown.rentalTotal"] = computed.rentalTotal;
      setOps.totalAmount = computed.totalAmount;

      setOps["priceBreakdown.deliveryVat"] = merged.deliveryVat ?? 0;
      setOps["priceBreakdown.deliveryTotal"] = merged.deliveryTotal ?? 0;
      setOps["priceBreakdown.transportCost"] = merged.transportCost ?? 0;
      if (merged.transportBreakdown !== undefined)
        setOps["priceBreakdown.transportBreakdown"] = merged.transportBreakdown;
      if (Array.isArray(merged.basePriceBreakdown))
        setOps["priceBreakdown.basePriceBreakdown"] = merged.basePriceBreakdown;
    }

    // ─── rentalDetails ────────────────────────────────────────────────────────
    const rentalDateKeys = ["eventDate", "deliveryDate", "pickupDate"];
    const rentalKeys = [
      "eventDate", "eventTime", "deliveryDate", "deliveryTime",
      "pickupDate", "pickupTime", "deliveryAddress", "lat", "long",
      "pickupAddress", "pickupLat", "pickupLong",
    ];

    if (order.orderType === "Rental" && body.rentalDetails && typeof body.rentalDetails === "object") {
      const existingRental = toPlain(order.rentalDetails);
      const mergedRental = { ...existingRental, ...body.rentalDetails };
      rentalDateKeys.forEach((k) => {
        if (typeof mergedRental[k] === "string") {
          const iso = parseDDMMYYToISO(mergedRental[k]);
          mergedRental[k] = iso ? new Date(iso) : mergedRental[k];
        }
      });
      const v = validateRentalDetailsForUpdate(mergedRental, { skipPastDateChecks: true });
      if (!v.valid) return errorHelper(res, null, v.message, v.statusCode);
    }

    if (order.orderType === "Sale" && body.saleDetails && typeof body.saleDetails === "object") {
      const existingSale = toPlain(order.saleDetails);
      const mergedSale = { ...existingSale, ...body.saleDetails };
      if (typeof mergedSale.expectedDeliveryDate === "string") {
        const iso = parseDDMMYYToISO(mergedSale.expectedDeliveryDate);
        mergedSale.expectedDeliveryDate = iso ? new Date(iso) : mergedSale.expectedDeliveryDate;
      }
      const v = validateSaleDetailsForUpdate(mergedSale, { skipPastDateChecks: true });
      if (!v.valid) return errorHelper(res, null, v.message, v.statusCode);
    }

    if (body.rentalDetails && typeof body.rentalDetails === "object") {
      rentalKeys.forEach((k) => {
        if (body.rentalDetails[k] === undefined) return;
        if (rentalDateKeys.includes(k) && typeof body.rentalDetails[k] === "string") {
          const iso = parseDDMMYYToISO(body.rentalDetails[k]);
          setOps[`rentalDetails.${k}`] = iso ? new Date(iso) : body.rentalDetails[k];
        } else {
          setOps[`rentalDetails.${k}`] = body.rentalDetails[k];
        }
      });
    }

    // ─── saleDetails ──────────────────────────────────────────────────────────
    const saleKeys = ["expectedDeliveryDate", "deliveryAddress", "lat", "long"];
    if (body.saleDetails && typeof body.saleDetails === "object") {
      saleKeys.forEach((k) => {
        if (body.saleDetails[k] === undefined) return;
        if (k === "expectedDeliveryDate" && typeof body.saleDetails[k] === "string") {
          const iso = parseDDMMYYToISO(body.saleDetails[k]);
          setOps[`saleDetails.${k}`] = iso ? new Date(iso) : body.saleDetails[k];
        } else {
          setOps[`saleDetails.${k}`] = body.saleDetails[k];
        }
      });
    }

    // ─── customerDetails ──────────────────────────────────────────────────────
    if (body.customerDetails && typeof body.customerDetails === "object") {
      ["deliveryAddress", "lat", "long"].forEach((k) => {
        if (body.customerDetails[k] !== undefined)
          setOps[`customerDetails.${k}`] = body.customerDetails[k];
      });
    }

    // ─── adminNotes ───────────────────────────────────────────────────────────
    if (body.adminNotes !== undefined && Array.isArray(body.adminNotes)) {
      setOps.adminNotes = body.adminNotes.map((note) => {
        if (note._id) {
          const existingNote = order.adminNotes.find(
            (n) => n._id.toString() === note._id.toString()
          );
          return { ...note, createdAt: existingNote?.createdAt || new Date(), updatedAt: new Date() };
        }
        return { ...note, createdAt: new Date(), updatedAt: new Date() };
      });
    }

    // ─── Recalculate distance/transport when coordinates change ───────────────
    const newLat  = body.rentalDetails?.lat  ?? body.saleDetails?.lat  ?? body.customerDetails?.lat;
    const newLong = body.rentalDetails?.long ?? body.saleDetails?.long ?? body.customerDetails?.long;
    const coordsChanged = newLat !== undefined && newLong !== undefined;

    console.log("[updateOrder] 📍 COORDS RECALC CHECK:", {
      newLat,
      newLong,
      coordsChanged,
      isLocked,
      deliveryMethod: order.deliveryMethod,
      orderType: order.orderType,
    });

    if (!coordsChanged) {
      console.log("[updateOrder] ⏭️ Skip distance recalc: no lat/long in request body (rentalDetails/saleDetails/customerDetails).");
    }
    if (coordsChanged && isLocked) {
      console.log("[updateOrder] ⏭️ Skip distance recalc: order is locked (completed/closed).");
    }

    if (coordsChanged && !isLocked) {
      const deliveryMethod = order.deliveryMethod;

      if (deliveryMethod !== "Self" && deliveryMethod !== "OnDelivery") {
        console.log("[updateOrder] ⏭️ Skip distance recalc: deliveryMethod is", deliveryMethod, "(PostNL has no coordinate-based recalc).");
      }

      if (deliveryMethod === "Self" || deliveryMethod === "OnDelivery") {
        console.log("[updateOrder] 🚚 COORDS RECALC: calling calculateOnDeliveryCostByCoordinates(", newLat, ",", newLong, ",", order.orderType, ")");
        try {
          const distResult = await calculateOnDeliveryCostByCoordinates(
            newLat,
            newLong,
            order.orderType
          );

          console.log("[updateOrder] 📦 distResult from API:", {
            distance: distResult.distance,
            oneWayDistance: distResult.oneWayDistance,
            durationMinutes: distResult.durationMinutes,
            baseCost: distResult.baseCost,
            vat: distResult.vat,
            totalCost: distResult.totalCost,
            costPerKm: distResult.costPerKm,
            isRoundTrip: distResult.isRoundTrip,
          });

          if (deliveryMethod === "Self") {
            const tb = {
              distance:        parseFloat(distResult.distance || 0),
              costPerKm:       0,
              baseCost:        0,
              totalCost:       0,
              durationMinutes: distResult.durationMinutes || 0,
              Self:            true,
            };
            setOps["priceBreakdown.transportBreakdown"] = tb;
            const basePrice       = setOps["priceBreakdown.basePrice"]       ?? order.priceBreakdown?.basePrice       ?? 0;
            const rentalSurcharge = setOps["priceBreakdown.rentalSurcharge"] ?? order.priceBreakdown?.rentalSurcharge ?? 0;
            const newSubtotal     = Math.round((basePrice + rentalSurcharge + 0) * 100) / 100;
            const newVat          = Math.round(newSubtotal * UPDATE_ORDER_VAT_RATE * 100) / 100;
            const newGrandTotal   = Math.round((newSubtotal + newVat) * 100) / 100;
            setOps["priceBreakdown.deliveryFee"]       = 0;
            setOps["priceBreakdown.deliveryVat"]       = 0;
            setOps["priceBreakdown.transportCost"]     = 0;
            setOps["priceBreakdown.deliveryTotal"]     = 0;
            setOps["priceBreakdown.subtotalBeforeVat"] = newSubtotal;
            setOps["priceBreakdown.vat"]               = newVat;
            setOps["priceBreakdown.grandTotal"]        = newGrandTotal;
            setOps["totalAmount"]                      = newGrandTotal;

            console.log("[updateOrder] ✅ Self branch: transportBreakdown (distance only, zero cost):", tb);
            console.log("[updateOrder] ✅ Self branch: totals (no delivery in subtotal):", {
              basePrice,
              rentalSurcharge,
              newSubtotal,
              newVat,
              newGrandTotal,
            });
          } else {
            // OnDelivery: use manual transportCost from request if provided, otherwise use API result
            const newDeliveryFee = body.priceBreakdown?.deliveryFee !== undefined
              ? Number(body.priceBreakdown.deliveryFee)
              : parseFloat(distResult.baseCost || 0);

            // ✅ FIX: respect manually sent transportCost over distance API result
            // If transportCost not sent but deliveryFee is, derive transportCost = deliveryFee * 1.21
            const newTransportCost = body.priceBreakdown?.transportCost !== undefined
              ? Number(body.priceBreakdown.transportCost)
              : body.priceBreakdown?.deliveryFee !== undefined
                ? Math.round(Number(body.priceBreakdown.deliveryFee) * 1.21 * 100) / 100
                : parseFloat(distResult.totalCost || 0);

            // vatOnTransport = transportCost - deliveryFee (the 21% VAT portion)
            const newDeliveryVat = Math.round((newTransportCost - newDeliveryFee) * 100) / 100;

            const basePrice       = setOps["priceBreakdown.basePrice"]       ?? order.priceBreakdown?.basePrice       ?? 0;
            const rentalSurcharge = setOps["priceBreakdown.rentalSurcharge"] ?? order.priceBreakdown?.rentalSurcharge ?? 0;

            const newSubtotal   = Math.round((basePrice + rentalSurcharge + newDeliveryFee) * 100) / 100;
            const newVat        = Math.round(newSubtotal * UPDATE_ORDER_VAT_RATE * 100) / 100;
            const newGrandTotal = Math.round((newSubtotal + newVat) * 100) / 100;

            setOps["priceBreakdown.transportBreakdown"] = {
              distance:        parseFloat(distResult.distance       || 0),
              oneWayDistance:  parseFloat(distResult.oneWayDistance || 0),
              isRoundTrip:     distResult.isRoundTrip || false,
              costPerKm:       distResult.costPerKm   || 0,
              baseCost:        newDeliveryFee,
              totalCost:       newTransportCost,
              vatOnTransport:  newDeliveryVat,
              durationMinutes: distResult.durationMinutes || 0,
            };
            setOps["priceBreakdown.deliveryFee"]       = newDeliveryFee;
            setOps["priceBreakdown.deliveryVat"]       = newDeliveryVat;
            setOps["priceBreakdown.transportCost"]     = newTransportCost;
            setOps["priceBreakdown.deliveryTotal"]     = newTransportCost;
            setOps["priceBreakdown.subtotalBeforeVat"] = newSubtotal;
            setOps["priceBreakdown.vat"]               = newVat;
            setOps["priceBreakdown.grandTotal"]        = newGrandTotal;
            setOps["totalAmount"]                      = newGrandTotal;

            console.log("[updateOrder] ✅ OnDelivery branch: transportBreakdown set:", {
              distance: parseFloat(distResult.distance || 0),
              durationMinutes: distResult.durationMinutes || 0,
              baseCost: newDeliveryFee,
              totalCost: newTransportCost,
              vatOnTransport: newDeliveryVat,
            });
            console.log("[updateOrder] ✅ OnDelivery branch: subtotalBeforeVat = basePrice + rentalSurcharge + deliveryFee:", {
              basePrice,
              rentalSurcharge,
              newDeliveryFee,
              newSubtotal,
              newVat,
              newGrandTotal,
            });
          }

          console.log("[updateOrder] ✅ Distance recalculated:", distResult.distance, "km,", deliveryMethod);
        } catch (distErr) {
          console.warn("[updateOrder] ⚠️ Distance recalculation failed (address/lat-long still saved):", distErr.message);
          if (distErr.stack) console.warn("[updateOrder] Stack:", distErr.stack);
        }
      }
    }
    console.log("[updateOrder] 📍 END COORDS RECALC BLOCK");
    // ─────────────────────────────────────────────────────────────────────────

    if (Object.keys(setOps).length === 0)
      return errorHelper(res, null, "Geen toegestane velden om bij te werken", 400);

    await Order.findByIdAndUpdate(id, { $set: setOps });
    console.log("setOps being written:", JSON.stringify(setOps, null, 2));
    const updatedOrder = await Order.findById(id);

    return successHelper(res, updatedOrder, "Bestelling succesvol bijgewerkt", 200);
  } catch (error) {
    return errorHelper(res, error, "Bestelling bijwerken mislukt", 500);
  }
};

/**
 * Delete a single admin note from an order by note _id.
 * DELETE /orders/:id/admin-notes/:noteId
 */
const deleteAdminNote = async (req, res) => {
  try {
    const { id: orderId, noteId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return errorHelper(res, null, "Ongeldig bestel-ID", 400);
    }
    if (!mongoose.Types.ObjectId.isValid(noteId)) {
      return errorHelper(res, null, "Ongeldig notitie-ID", 400);
    }

    const order = await Order.findByIdAndUpdate(
      orderId,
      { $pull: { adminNotes: { _id: noteId } } },
      { new: true }
    );

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    return successHelper(res, order, "Adminnotitie verwijderd", 200);
  } catch (error) {
    return errorHelper(res, error, "Adminnotitie verwijderen mislukt", 500);
  }
};

const deleteOrder = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await Order.findByIdAndDelete(id);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    return successHelper(res, order, "Bestelling succesvol verwijderd", 200);
  } catch (error) {
    return errorHelper(res, error, "Bestelling verwijderen mislukt", 500);
  }
};

const createPaymentIntentAPI = async (req, res) => {
  try {
    const { id } = req.params;
    const order = await Order.findById(id);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    if (order.paymentStatus === "paid") {
      return errorHelper(res, null, "Deze bestelling is al betaald", 400);
    }

    if (!order.totalAmount) {
      return errorHelper(res, null, "Bestellingstotaal niet berekend", 400);
    }

    try {
      const paymentIntentData = await createPaymentIntent(
        order.orderId,
        order.totalAmount,
        order.customerDetails.email,
        order.customerDetails.fullName,
        order._id
      );

      order.stripePaymentIntentId = paymentIntentData.paymentIntentId;
      order.stripeClientSecret = paymentIntentData.clientSecret;
      await order.save();

      await createNotification(
        `Betaling Geïnitieerd - ${order.orderId}`,
        `Klant heeft betaling voor bestelling geïnitieerd. Bedrag: €${order.totalAmount.toFixed(
          2
        )}`,
        `Betaling Geïnitieerd voor Bestelling ${order.orderId}`,
        order._id,
        "payment_pending"
      );

      return successHelper(
        res,
        {
          orderId: order.orderId,
          paymentIntentId: paymentIntentData.paymentIntentId,
          clientSecret: paymentIntentData.clientSecret,
          amount: paymentIntentData.amount,
          currency: paymentIntentData.currency,
          status: paymentIntentData.status,
        },
        "Payment intent created successfully",
        200
      );
    } catch (stripeErr) {
      return errorHelper(
        res,
        stripeErr,
        "Betalingsintentie aanmaken mislukt",
        500
      );
    }
  } catch (error) {
    return errorHelper(res, error, "Betalingsintentie aanmaken mislukt", 500);
  }
};

const confirmPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentIntentId } = req.body;

    if (!paymentIntentId) {
      return errorHelper(res, null, "Betalingsintentie-ID is vereist", 400);
    }

    const order = await Order.findById(id);
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    if (order.paymentStatus === "paid") {
      return errorHelper(
        res,
        null,
        "Bestelling is al gemarkeerd als betaald",
        400
      );
    }

    const paymentStatus = await getPaymentIntentStatus(paymentIntentId);

    if (paymentStatus.status === "succeeded") {
      const wasFromToBePaid = order.paymentStatus === "to_be_paid";

      console.log(`📋 [PAYMENT AUDIT] Order ${order.orderId} | ${order.paymentStatus} → paid | by: system/stripe | at: ${new Date().toISOString()}`);

      order.paymentStatus = "paid";
      order.stripePaymentIntentId = paymentIntentId;
      const paymentTime = new Date();

      if (
        order.orderType === "Rental" &&
        order.orderStatus?.rental === "planned"
      ) {
        order.orderStatus.rental = "active";
      }
      if (order.orderType === "Sale") {
        order.orderStatus.sale = "planned";
        if (!order.saleDetails) {
          order.saleDetails = {};
        }
        if (!order.saleDetails.expectedDeliveryDate) {
          order.saleDetails.expectedDeliveryDate = paymentTime;
        }
      }

      await order.save();

      if (!wasFromToBePaid) {
        try {
          const isSale = order.orderType === "Sale";
          const details = isSale ? order.saleDetails : order.rentalDetails;
          const quantity = details?.quantity || 1;
          const orderedItems = details?.orderedItems || [];
          if (orderedItems.length > 0) {
            await reserveInventoryItems(orderedItems, quantity);
            const lowStockItems = await checkLowStockAfterReservation(orderedItems);
            if (!isHistorical && lowStockItems.length > 0) {
              await createLowStockNotifications(lowStockItems, order.orderId);
            }
          }
        } catch (inventoryError) {
          console.error(`⚠️ [confirmPayment] Inventory reservation failed for order ${order.orderId}:`, inventoryError.message);
        }
      } else {
        console.log(`📦 [confirmPayment] Skipping inventory reservation for order ${order.orderId} — already reserved at to_be_paid`);
      }

      if (!isHistorical) {
        await createNotification(
          `Betaling bevestigd - ${order.orderId}`,
          `Payment of €${paymentStatus.amount.toFixed(2)} confirmed for order ${order.orderId
          }`,
          `Betaling bevestigd voor bestelling ${order.orderId}`,
          order._id,
          "payment_confirmed"
        );
      } else {
        console.log(`🔕 Skipping confirmPayment notifications for historical order ${order.orderId}`);
      }

      try {
        if (!isHistorical) {
          await checkAndNotifyOverbookedItems(order);
        }
      } catch (overbookedError) {
        console.error("Failed to check overbooked items:", overbookedError);
      }

      return successHelper(
        res,
        order,
        "Betaling bevestigd en bestelling gemarkeerd als betaald",
        200
      );
    } else {
      return errorHelper(
        res,
        null,
        `Betaling niet voltooid. Status: ${paymentStatus.status}`,
        400
      );
    }
  } catch (error) {
    return errorHelper(res, error, "Betaling bevestigen mislukt", 500);
  }
};

const getAllPaidOrders = async (req, res) => {
  try {
    const {
      search,
      transportType,
      dateFrom,
      dateTo,
      orderType,
      page = 1,
      limit = 10,
    } = req.query;

    const filter = {
      paymentStatus: "paid",
      $or: [
        { "orderStatus.sale": { $ne: "closed" } },
        { "orderStatus.rental": { $ne: "closed" } },
      ],
    };
    const andConditions = [];

    if (orderType && orderType !== "all") {
      filter.orderType = orderType;
    }

    if (search) {
      andConditions.push({
        $or: [
          { orderId: { $regex: search, $options: "i" } },
          { "customerDetails.fullName": { $regex: search, $options: "i" } },
        ],
      });
    }

    if (transportType && transportType !== "all") {
      andConditions.push({
        $or: [
          { "transportDetails.transportType": transportType },
          { deliveryMethod: transportType },
        ],
      });
    }

    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        fromDate.setHours(0, 0, 0, 0);
        filter.createdAt.$gte = fromDate;
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = endDate;
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const total = await Order.countDocuments(filter);
    const skip = (page - 1) * limit;

    const orders = await Order.find(filter)
      .select(
        "orderId customerDetails.fullName orderType totalAmount transportDetails.transportType deliveryMethod"
      )
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const formattedOrders = orders.map((order) => {
      let transportType =
        order.transportDetails?.transportType || order.deliveryMethod;
      if (!transportType) {
        transportType =
          order.orderType === "Sale" ? "OnDelivery" : "OnDelivery";
      }
      return {
        orderId: order.orderId,
        customerName: order.customerDetails?.fullName || "Unknown",
        orderType: order.orderType,
        totalAmount: order.totalAmount || 0,
        transportType: transportType,
        deliveryMethod: order.deliveryMethod || "Not specified",
      };
    });

    return successHelper(
      res,
      {
        orders: formattedOrders,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
      "Paid orders retrieved successfully",
      200
    );
  } catch (error) {
    return errorHelper(
      res,
      error,
      "Betaalde bestellingen ophalen mislukt",
      500
    );
  }
};

const getAdminDashboard = async (req, res) => {
  try {
    const { date, orderType } = req.query;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const last7DaysStart = new Date(today);
    last7DaysStart.setDate(today.getDate() - 7);
    const last7DaysEnd = new Date(today);
    last7DaysEnd.setHours(23, 59, 59, 999);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(
      today.getFullYear(),
      today.getMonth() + 1,
      0,
      23,
      59,
      59,
      999
    );
    const next7DaysEnd = new Date(today);
    next7DaysEnd.setDate(today.getDate() + 7);
    next7DaysEnd.setHours(23, 59, 59, 999);

    const [
      plannedDeliveriesThisWeek,
      activeRentals,
      pickupsPendingBeyondDate,
      completedThisMonth,
      itemsOverview,
      weeklyOperationSummary,
      todaysTasks,
    ] = await Promise.all([
      Order.countDocuments({
        paymentStatus: { $in: ["paid", "to_be_paid"] },
        orderType: "Rental",
        "orderStatus.rental": { $nin: ["completed", "closed"] },
        $or: [
          {
            "rentalDetails.deliveryDate": { $gte: today, $lte: next7DaysEnd },
          },
          {
            "rentalDetails.pickupDate": { $gte: today, $lte: next7DaysEnd },
          },
        ],
      }),

      Order.countDocuments({
        orderType: "Rental",
        paymentStatus: { $in: ["paid", "to_be_paid"] },
        "orderStatus.rental": { $in: ["planned", "active"] },
      }),

      Order.countDocuments({
        orderType: "Rental",
        paymentStatus: { $in: ["paid", "to_be_paid"] },
        "rentalDetails.pickupDate": { $lt: today },
        "orderStatus.rental": { $nin: ["completed", "closed"] }
      }),

      Order.countDocuments({
        paymentStatus: "paid",
        $or: [
          { "orderStatus.sale": "delivered" },
          { "orderStatus.rental": "completed" },
        ],
        createdAt: { $gte: monthStart, $lte: monthEnd },
      }),

      (async () => {
        const itemsOverviewMatch = {
          paymentStatus: "paid",
          $or: [
            { "orderStatus.sale": { $ne: "closed" } },
            { "orderStatus.rental": { $ne: "closed" } },
          ],
        };
        if (date) {
          const filterDate = new Date(date);
          filterDate.setHours(0, 0, 0, 0);
          const filterDateEnd = new Date(filterDate);
          filterDateEnd.setHours(23, 59, 59, 999);
          itemsOverviewMatch.createdAt = {
            $gte: filterDate,
            $lte: filterDateEnd,
          };
        }
        return Order.aggregate([
          { $match: itemsOverviewMatch },
          {
            $group: {
              _id: "$orderType",
              total: { $sum: 1 },
              totalRevenue: { $sum: "$totalAmount" },
            },
          },
        ]);
      })(),

      Order.find({
        orderType: "Rental",
        paymentStatus: { $in: ["paid", "to_be_paid"] },
        "orderStatus.rental": { $nin: ["completed", "closed"] },
        $or: [
          { "rentalDetails.deliveryDate": { $gte: today, $lte: next7DaysEnd } },
          { "rentalDetails.pickupDate": { $gte: today, $lte: next7DaysEnd } },
        ],
      })
        .select(
          "orderId customerDetails.fullName customerDetails.deliveryAddress rentalDetails.deliveryAddress rentalDetails.deliveryDate rentalDetails.deliveryTime rentalDetails.pickupDate rentalDetails.pickupTime orderStatus orderType deliveryStatus deliveryMethod"
        )
        .lean(),

      (async () => {
        console.log("\n========================================");
        console.log("📅 DASHBOARD - TODAY'S TASKS QUERY");
        console.log("========================================");
        console.log("📅 Today:", today.toISOString());

        const todaysTasksQuery = {
          paymentStatus: { $in: ["paid", "to_be_paid"] },
          $or: [
            {
              orderType: "Rental",
              "orderStatus.rental": { $in: ["planned", "active"] },
              deliveryStatus: { $nin: ["delivered"] },
              "rentalDetails.deliveryDate": { $exists: true, $ne: null },
              $or: [
                {
                  "rentalDetails.deliveryDate": {
                    $gte: today,
                    $lte: last7DaysEnd,
                  },
                },
                { "rentalDetails.deliveryDate": { $lt: today } },
              ],
            },
            {
              orderType: "Rental",
              "orderStatus.rental": { $in: ["planned", "active"] },
              "rentalDetails.pickupDate": { $exists: true, $ne: null },
              $or: [
                {
                  "rentalDetails.pickupDate": {
                    $gte: today,
                    $lte: last7DaysEnd,
                  },
                },
                { "rentalDetails.pickupDate": { $lt: today } },
              ],
            },
            {
              orderType: "Sale",
              "orderStatus.sale": {
                $in: ["new", "planned", "out-for-delivery"],
              },
              "saleDetails.expectedDeliveryDate": { $exists: true, $ne: null },
              $or: [
                {
                  "saleDetails.expectedDeliveryDate": {
                    $gte: today,
                    $lte: last7DaysEnd,
                  },
                },
                { "saleDetails.expectedDeliveryDate": { $lt: today } },
              ],
            },
          ],
        };

        if (orderType && orderType !== "all") {
          const lowerOrderType = orderType.toLowerCase();
          if (lowerOrderType === "sale") {
            todaysTasksQuery.orderType = "Sale";
            delete todaysTasksQuery.$or;
            todaysTasksQuery["orderStatus.sale"] = {
              $in: ["new", "planned", "out-for-delivery"],
            };
          } else if (lowerOrderType === "rental") {
            todaysTasksQuery.orderType = "Rental";
            delete todaysTasksQuery.$or;
            todaysTasksQuery["orderStatus.rental"] = {
              $in: ["planned", "active"],
            };
          } else if (
            ["not-applicable", "picked-up", "delivered", "overdue"].includes(
              lowerOrderType
            )
          ) {
            todaysTasksQuery.deliveryStatus = lowerOrderType;
          }
        }

        console.log("🔍 Query:", JSON.stringify(todaysTasksQuery, null, 2));

        const tasks = await Order.find(todaysTasksQuery)
          .select(
            "orderId customerDetails.fullName customerDetails.deliveryAddress rentalDetails.deliveryAddress rentalDetails.deliveryDate rentalDetails.deliveryTime rentalDetails.pickupDate rentalDetails.pickupTime saleDetails.expectedDeliveryDate orderType orderStatus deliveryStatus deliveryMethod"
          )
          .lean();

        console.log(`📦 Found ${tasks.length} tasks`);

        tasks.forEach((order, index) => {
          console.log(`\n--- Task ${index + 1} ---`);
          console.log(`Order ID: ${order.orderId}`);
          console.log(`Order Type: ${order.orderType}`);
          console.log(`Order Status:`, order.orderStatus);
          console.log(`Delivery Status: ${order.deliveryStatus}`);
        });

        console.log("========================================\n");

        return tasks;
      })(),
    ]);

    const upcomingWorkload = [];
    const workloadPromises = [];

    for (let i = 0; i < 7; i++) {
      const day = new Date(today);
      day.setDate(today.getDate() + i);
      const dayStart = new Date(day);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(day);
      dayEnd.setHours(23, 59, 59, 999);

      workloadPromises.push(
        Promise.all([
          Order.countDocuments({
            orderType: "Rental",
            paymentStatus: "paid",
            "orderStatus.rental": { $ne: "closed" },
            "rentalDetails.deliveryDate": { $gte: dayStart, $lte: dayEnd },
          }),
          Order.countDocuments({
            orderType: "Rental",
            paymentStatus: "paid",
            "orderStatus.rental": { $ne: "closed" },
            "rentalDetails.pickupDate": { $gte: dayStart, $lte: dayEnd },
          }),
          Order.countDocuments({
            orderType: "Rental",
            paymentStatus: "paid",
            "orderStatus.rental": "active",
            "rentalDetails.deliveryDate": { $lte: dayEnd },
            "rentalDetails.pickupDate": { $gte: dayStart },
          }),
        ]).then(([deliveries, pickups, activeRentalsCount]) => {
          const total = deliveries + pickups + activeRentalsCount;
          const percentage =
            total > 0 ? Math.min(100, Math.round((total / 25) * 100)) : 0;
          return {
            day: day.toLocaleDateString("en-US", { weekday: "long" }),
            date: day.toISOString().split("T")[0],
            deliveries,
            pickups,
            activeRentals: activeRentalsCount,
            total,
            percentage,
          };
        })
      );
    }

    const workloadResults = await Promise.all(workloadPromises);
    upcomingWorkload.push(...workloadResults);

    const rentalData = itemsOverview.find((item) => item._id === "Rental") || {
      total: 0,
      totalRevenue: 0,
    };
    const saleData = itemsOverview.find((item) => item._id === "Sale") || {
      total: 0,
      totalRevenue: 0,
    };

    const weeklySummary = weeklyOperationSummary.map((order) => {
      const address =
        order.rentalDetails?.deliveryAddress ||
        order.customerDetails?.deliveryAddress ||
        "N/A";
      let deliveryDate = null;
      let deliveryTime = null;
      let pickupDate = null;
      let pickupTime = null;

      if (order.orderType === "Rental") {
        deliveryDate = order.rentalDetails?.deliveryDate || null;
        deliveryTime = order.rentalDetails?.deliveryTime || null;
        pickupDate = order.rentalDetails?.pickupDate || null;
        pickupTime = order.rentalDetails?.pickupTime || null;
      } else {
        deliveryDate = order.saleDetails?.expectedDeliveryDate || null;
        deliveryTime = "-";
        pickupDate = null;
        pickupTime = "-";
      }

      return {
        _id: order._id,
        orderId: order.orderId,
        orderType: order.orderType,
        clientName: order.customerDetails?.fullName || "Unknown",
        address,
        deliveryDate: deliveryDate
          ? new Date(deliveryDate).toISOString().split("T")[0]
          : null,
        deliveryTime: order.orderType === "Sale" ? "-" : deliveryTime || null,
        pickupDate: pickupDate
          ? new Date(pickupDate).toISOString().split("T")[0]
          : null,
        pickupTime: order.orderType === "Sale" ? "-" : pickupTime || null,
        deliveryStatus: order.deliveryStatus,
        deliveryMethod: order.deliveryMethod || "Not specified",
      };
    });

    const tasks = todaysTasks
      .map((order) => {
        const address =
          order.rentalDetails?.deliveryAddress ||
          order.customerDetails?.deliveryAddress ||
          "N/A";
        let taskType = null;
        let time = null;
        let taskDate = null;
        let isOverdue = false;

        if (order.orderType === "Rental") {
          const deliveryDate = order.rentalDetails?.deliveryDate
            ? new Date(order.rentalDetails.deliveryDate)
            : null;
          const pickupDate = order.rentalDetails?.pickupDate
            ? new Date(order.rentalDetails.pickupDate)
            : null;

          if (deliveryDate) {
            deliveryDate.setHours(0, 0, 0, 0);
            const isDeliveryToday = deliveryDate.getTime() === today.getTime();
            const isDeliveryOverdue = deliveryDate < today;

            if (isDeliveryToday || isDeliveryOverdue) {
              taskType = "delivery";
              time = order.rentalDetails?.deliveryTime || null;
              taskDate = deliveryDate;
              isOverdue = isDeliveryOverdue;
            }
          }

          if (pickupDate && !taskType) {
            pickupDate.setHours(0, 0, 0, 0);
            const isPickupToday = pickupDate.getTime() === today.getTime();
            const isPickupOverdue = pickupDate < today;

            if (isPickupToday || isPickupOverdue) {
              taskType = "pickup";
              time = order.rentalDetails?.pickupTime || null;
              taskDate = pickupDate;
              isOverdue = isPickupOverdue;
            }
          }
        } else if (order.orderType === "Sale") {
          const deliveryDate = order.saleDetails?.expectedDeliveryDate
            ? new Date(order.saleDetails.expectedDeliveryDate)
            : null;

          if (deliveryDate) {
            deliveryDate.setHours(0, 0, 0, 0);
            const isDeliveryToday = deliveryDate.getTime() === today.getTime();
            const isDeliveryOverdue = deliveryDate < today;

            if (isDeliveryToday || isDeliveryOverdue) {
              taskType = "delivery";
              time = null;
              taskDate = deliveryDate;
              isOverdue = isDeliveryOverdue;
            }
          }
        }

        if (!taskType) return null;

        const { calculateTimeRange } = require("../utilities/dateTimeHelpers");
        let timeRange = calculateTimeRange(time);

        const formattedDate = taskDate
          ? formatDateDDMMYY(taskDate, "API-TodayTasks")
          : null;

        const status =
          order.orderType === "Rental"
            ? order.orderStatus?.rental || "planned"
            : order.orderStatus?.sale || "new";

        return {
          orderId: order.orderId,
          location: address,
          customerName: order.customerDetails?.fullName || "Unknown",
          orderType: order.orderType,
          orderStatus: status,
          deliveryStatus: order.deliveryStatus,
          deliveryMethod: order.deliveryMethod || "Not specified",
          taskType,
          time: timeRange,
          date: formattedDate,
          isOverdue,
        };
      })
      .filter((task) => task !== null);

    return successHelper(
      res,
      {
        plannedDeliveriesThisWeek,
        activeRentals,
        pickupsPendingBeyondDate,
        completedThisMonth,
        upcomingWorkload,
        itemsOverview: {
          rental: {
            total: rentalData.total,
            totalRevenue: rentalData.totalRevenue,
          },
          sale: {
            total: saleData.total,
            totalRevenue: saleData.totalRevenue,
          },
        },
        weeklyOperationSummary: weeklySummary,
        todaysTasks: tasks,
      },
      "Dashboard data retrieved successfully",
      200
    );
  } catch (error) {
    console.error("[DASHBOARD] Error:", error);
    return errorHelper(res, error, "Dashboardgegevens ophalen mislukt", 500);
  }
};

const getTodaysTasks = async (req, res) => {
  try {
    const { filter } = req.query;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayEnd = new Date(today);
    todayEnd.setHours(23, 59, 59, 999);

    console.log("\n========================================");
    console.log("📅 GET TODAY'S TASKS - START");
    console.log("========================================");
    console.log("📅 Today (start):", today.toISOString());
    console.log("📅 Today (end):", todayEnd.toISOString());
    console.log("🔍 Filter parameter:", filter || "none");

    const conditions = [];

    const rentalDeliveryCondition = {
      orderType: "Rental",
      paymentStatus: { $in: ["paid", "to_be_paid"] },
      "orderStatus.rental": { $in: ["planned", "active"] },
      deliveryStatus: { $nin: ["delivered"] },
      "rentalDetails.deliveryDate": { $exists: true, $ne: null },
      $or: [
        { "rentalDetails.deliveryDate": { $gte: today, $lte: todayEnd } },
        { "rentalDetails.deliveryDate": { $lt: today } },
      ],
    };
    conditions.push(rentalDeliveryCondition);

    const rentalPickupCondition = {
      orderType: "Rental",
      paymentStatus: { $in: ["paid", "to_be_paid"] },
      "orderStatus.rental": { $in: ["planned", "active"] },
      "rentalDetails.pickupDate": { $exists: true, $ne: null },
      $or: [
        { "rentalDetails.pickupDate": { $gte: today, $lte: todayEnd } },
        { "rentalDetails.pickupDate": { $lt: today } },
      ],
    };
    conditions.push(rentalPickupCondition);

    const saleDeliveryCondition = {
      orderType: "Sale",
      paymentStatus: { $in: ["paid", "to_be_paid"] },
      "orderStatus.sale": { $in: ["new", "planned", "out-for-delivery"] },
      "saleDetails.expectedDeliveryDate": { $exists: true, $ne: null },
      $or: [
        { "saleDetails.expectedDeliveryDate": { $gte: today, $lte: todayEnd } },
        { "saleDetails.expectedDeliveryDate": { $lt: today } },
      ],
    };
    conditions.push(saleDeliveryCondition);

    let query = { $or: conditions };

    if (filter && filter !== "all") {
      if (filter === "delivery") {
        query = {
          $or: [
            conditions[0],
            conditions[2]
          ],
        };
      } else if (filter === "pickup") {
        query = conditions[1];
      }
    }

    console.log("\n🔍 MongoDB Query (stringified):");
    console.log(JSON.stringify(query, null, 2));

    const tasks = await Order.find(query)
      .select(
        "orderId customerDetails.fullName customerDetails.deliveryAddress rentalDetails.deliveryAddress rentalDetails.deliveryDate rentalDetails.deliveryTime rentalDetails.pickupDate rentalDetails.pickupTime saleDetails.expectedDeliveryDate orderType orderStatus deliveryStatus deliveryMethod"
      )
      .lean();

    console.log(`\n📦 Found ${tasks.length} orders from database`);

    tasks.forEach((order, index) => {
      console.log(`\n--- Order ${index + 1}/${tasks.length} ---`);
      console.log(`Order ID: ${order.orderId}`);
      console.log(`Order Type: ${order.orderType}`);
      console.log(`Order Status:`, order.orderStatus);
      console.log(`Delivery Status: ${order.deliveryStatus}`);
      console.log(`Payment Status: (not selected)`);

      if (order.orderType === "Rental") {
        console.log(
          `Delivery Date: ${order.rentalDetails?.deliveryDate || "null"}`
        );
        console.log(
          `Pickup Date: ${order.rentalDetails?.pickupDate || "null"}`
        );
      } else {
        console.log(
          `Expected Delivery: ${order.saleDetails?.expectedDeliveryDate || "null"
          }`
        );
      }
    });

    const formattedTasks = tasks
      .map((order, index) => {
        console.log(`\n🔄 Processing Order ${index + 1}: ${order.orderId}`);

        const address =
          order.rentalDetails?.deliveryAddress ||
          order.customerDetails?.deliveryAddress ||
          "N/A";
        let taskType = null;
        let time = null;
        let taskDate = null;
        let isOverdue = false;

        if (order.orderType === "Rental") {
          const deliveryDate = order.rentalDetails?.deliveryDate
            ? new Date(order.rentalDetails.deliveryDate)
            : null;
          const pickupDate = order.rentalDetails?.pickupDate
            ? new Date(order.rentalDetails.pickupDate)
            : null;

          console.log(`  Type: Rental`);
          console.log(`  Status: ${order.orderStatus?.rental}`);
          console.log(`  Delivery Status: ${order.deliveryStatus}`);

          // Check delivery task
          if (deliveryDate) {
            const originalDeliveryDate = new Date(deliveryDate);
            deliveryDate.setHours(0, 0, 0, 0);
            const isDeliveryToday = deliveryDate.getTime() === today.getTime();
            const isDeliveryOverdue = deliveryDate < today;

            console.log(
              `  📅 Delivery Date: ${originalDeliveryDate.toISOString()}`
            );
            console.log(
              `  📅 Delivery Date (normalized): ${deliveryDate.toISOString()}`
            );
            console.log(`  ✅ Is Today?: ${isDeliveryToday}`);
            console.log(`  ⚠️  Is Overdue?: ${isDeliveryOverdue}`);

            if (isDeliveryToday || isDeliveryOverdue) {
              taskType = "delivery";
              time = order.rentalDetails?.deliveryTime || null;
              taskDate = deliveryDate;
              isOverdue = isDeliveryOverdue;
              console.log(
                `  ✅ MATCHED as delivery task (Overdue: ${isOverdue})`
              );
            } else {
              console.log(`  ❌ NOT matched as delivery task`);
            }
          }

          // Check pickup task (only if no delivery task shown)
          if (pickupDate && !taskType) {
            const originalPickupDate = new Date(pickupDate);
            pickupDate.setHours(0, 0, 0, 0);
            const isPickupToday = pickupDate.getTime() === today.getTime();
            const isPickupOverdue = pickupDate < today;

            console.log(
              `  📅 Pickup Date: ${originalPickupDate.toISOString()}`
            );
            console.log(
              `  📅 Pickup Date (normalized): ${pickupDate.toISOString()}`
            );
            console.log(`  ✅ Is Today?: ${isPickupToday}`);
            console.log(`  ⚠️  Is Overdue?: ${isPickupOverdue}`);

            if (isPickupToday || isPickupOverdue) {
              taskType = "pickup";
              time = order.rentalDetails?.pickupTime || null;
              taskDate = pickupDate;
              isOverdue = isPickupOverdue;
              console.log(
                `  ✅ MATCHED as pickup task (Overdue: ${isOverdue})`
              );
            } else {
              console.log(`  ❌ NOT matched as pickup task`);
            }
          }
        } else if (order.orderType === "Sale") {
          const deliveryDate = order.saleDetails?.expectedDeliveryDate
            ? new Date(order.saleDetails.expectedDeliveryDate)
            : null;

          console.log(`  Type: Sale`);
          console.log(`  Status: ${order.orderStatus?.sale}`);

          if (deliveryDate) {
            const originalDeliveryDate = new Date(deliveryDate);
            deliveryDate.setHours(0, 0, 0, 0);
            const isDeliveryToday = deliveryDate.getTime() === today.getTime();
            const isDeliveryOverdue = deliveryDate < today;

            console.log(
              `  📅 Expected Delivery: ${originalDeliveryDate.toISOString()}`
            );
            console.log(
              `  📅 Expected Delivery (normalized): ${deliveryDate.toISOString()}`
            );
            console.log(`  ✅ Is Today?: ${isDeliveryToday}`);
            console.log(`  ⚠️  Is Overdue?: ${isDeliveryOverdue}`);

            if (isDeliveryToday || isDeliveryOverdue) {
              taskType = "delivery";
              time = null;
              taskDate = deliveryDate;
              isOverdue = isDeliveryOverdue;
              console.log(
                `  ✅ MATCHED as sale delivery task (Overdue: ${isOverdue})`
              );
            } else {
              console.log(`  ❌ NOT matched as sale delivery task`);
            }
          }
        }

        if (!taskType) {
          console.log(`  ⚠️  NO VALID TASK TYPE - Returning null`);
          return null;
        }

        const { calculateTimeRange } = require("../utilities/dateTimeHelpers");
        let timeRange = calculateTimeRange(time);

        const formattedDate = taskDate
          ? formatDateDDMMYY(taskDate, "API-TodayTasks") //datehere
          : null;

        const status =
          order.orderType === "Rental"
            ? order.orderStatus?.rental || "planned"
            : order.orderStatus?.sale || "new";

        const result = {
          orderId: order.orderId,
          location: address,
          customerName: order.customerDetails?.fullName || "Unknown",
          orderType: order.orderType,
          orderStatus: status,
          deliveryStatus: order.deliveryStatus,
          deliveryMethod: order.deliveryMethod || "Not specified",
          taskType,
          time: timeRange,
          date: formattedDate,
          isOverdue,
        };

        console.log(`  ✅ Formatted task:`, JSON.stringify(result, null, 2));
        return result;
      })
      .filter((task) => task !== null);

    console.log(`\n✅ Total formatted tasks: ${formattedTasks.length}`);
    console.log("========================================");
    console.log("📅 GET TODAY'S TASKS - END");
    console.log("========================================\n");

    return successHelper(
      res,
      { tasks: formattedTasks, total: formattedTasks.length },
      "Today's and overdue tasks retrieved successfully",
      200
    );
  } catch (error) {
    console.error("\n❌ ========================================");
    console.error("❌ GET TODAY'S TASKS ERROR:");
    console.error("❌ ========================================");
    console.error(error);
    console.error("❌ ========================================\n");
    return errorHelper(res, error, "Taken van vandaag ophalen mislukt", 500);
  }
};

const getItemsOverview = async (req, res) => {
  try {
    const { dateFrom, dateTo } = req.query;
    let matchFilter = {
      paymentStatus: "paid",
      $or: [
        { "orderStatus.sale": { $ne: "closed" } },
        { "orderStatus.rental": { $ne: "closed" } },
      ],
    };

    if (dateFrom || dateTo) {
      matchFilter.createdAt = {};
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        fromDate.setHours(0, 0, 0, 0);
        matchFilter.createdAt.$gte = fromDate;
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        matchFilter.createdAt.$lte = endDate;
      }
    }

    const overview = await Order.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: "$orderType",
          total: { $sum: 1 },
          totalRevenue: { $sum: "$totalAmount" },
        },
      },
    ]);

    const rentalData = overview.find((item) => item._id === "Rental") || {
      total: 0,
      totalRevenue: 0,
    };
    const saleData = overview.find((item) => item._id === "Sale") || {
      total: 0,
      totalRevenue: 0,
    };

    return successHelper(
      res,
      {
        rental: {
          total: rentalData.total,
          totalRevenue: parseFloat((rentalData.totalRevenue || 0).toFixed(2)),
        },
        sale: {
          total: saleData.total,
          totalRevenue: parseFloat((saleData.totalRevenue || 0).toFixed(2)),
        },
      },
      "Items overview retrieved successfully",
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Items overzicht ophalen mislukt", 500);
  }
};

const getCalendarOrders = async (req, res) => {
  try {
    const {
      year,
      month,
      week,
      day,
      orderType,
      deliveryStatus,
      startDate: startDateParam,
      endDate: endDateParam,
    } = req.body;

    console.log(`\n[getCalendarOrders] API called with params:`, {
      year,
      month,
      week,
      day,
      orderType,
      deliveryStatus,
      startDateParam,
      endDateParam,
    });

    let startDate, endDate;
    let filterType = "date-range";
    let filterValue = null;

    if (startDateParam && endDateParam) {
      startDate = new Date(startDateParam);
      startDate.setHours(0, 0, 0, 0);
      endDate = new Date(endDateParam);
      endDate.setHours(23, 59, 59, 999);

      if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
        return errorHelper(
          res,
          null,
          "Ongeldige datumformaten voor startDate of endDate",
          400
        );
      }

      if (startDate > endDate) {
        return errorHelper(
          res,
          null,
          "startDate moet voor endDate liggen",
          400
        );
      }
    } else if (!year) {
      return errorHelper(
        res,
        null,
        "Geef een jaarparameter op of startDate en endDate",
        400
      );
    } else {
      const yearNum = parseInt(year);
      filterType = "year";
      filterValue = null;

      if (day) {
        filterType = "day";
        filterValue = day;
        const dayDate = new Date(day);
        dayDate.setHours(0, 0, 0, 0);
        startDate = new Date(dayDate);
        endDate = new Date(dayDate);
        endDate.setHours(23, 59, 59, 999);
      } else if (week && month) {
        filterType = "week-in-month";
        const weekNum = parseInt(week);
        const monthNum = parseInt(month) - 1;

        const monthStart = new Date(yearNum, monthNum, 1);
        monthStart.setHours(0, 0, 0, 0);

        const daysInMonth = new Date(yearNum, monthNum + 1, 0).getDate();

        let weekCount = 0;
        let weekStartDate = null;

        for (let day = 1; day <= daysInMonth; day++) {
          const currentDay = new Date(yearNum, monthNum, day);
          const dayOfWeek = currentDay.getDay();

          if (dayOfWeek === 0 && day > 1) {
            weekCount++;
          }

          if (weekCount + 1 === weekNum && !weekStartDate) {
            weekStartDate = new Date(currentDay);
            weekStartDate.setHours(0, 0, 0, 0);
          }
        }

        if (!weekStartDate) {
          const firstDayOfMonth = new Date(yearNum, monthNum, 1);
          const firstDayOfWeek = firstDayOfMonth.getDay();

          const daysUntilFirstSunday = (7 - firstDayOfWeek) % 7 || 7;
          weekStartDate = new Date(
            yearNum,
            monthNum,
            1 + daysUntilFirstSunday + (weekNum - 1) * 7
          );
          weekStartDate.setHours(0, 0, 0, 0);
        }

        startDate = new Date(weekStartDate);
        endDate = new Date(weekStartDate);
        endDate.setDate(weekStartDate.getDate() + 6);
        endDate.setHours(23, 59, 59, 999);

        const monthEnd = new Date(yearNum, monthNum + 1, 0);
        if (endDate > monthEnd) {
          endDate = new Date(monthEnd);
          endDate.setHours(23, 59, 59, 999);
        }
      } else if (week) {
        filterType = "week";
        filterValue = week;
        const weekNum = parseInt(week);
        const jan4 = new Date(yearNum, 0, 4);
        const dayOfWeek = jan4.getDay();
        const weekStart = new Date(jan4);
        weekStart.setDate(jan4.getDate() - dayOfWeek + 1);

        startDate = new Date(weekStart);
        startDate.setDate(weekStart.getDate() + (weekNum - 1) * 7);
        startDate.setHours(0, 0, 0, 0);

        endDate = new Date(startDate);
        endDate.setDate(startDate.getDate() + 6);
        endDate.setHours(23, 59, 59, 999);
      } else if (month) {
        filterType = "month";
        filterValue = month;
        const monthNum = parseInt(month) - 1;
        startDate = new Date(yearNum, monthNum, 1);
        endDate = new Date(yearNum, monthNum + 1, 0, 23, 59, 59, 999);
      } else {
        startDate = new Date(yearNum, 0, 1);
        endDate = new Date(yearNum, 11, 31, 23, 59, 59, 999);
      }
    }

    const dateRangeConditions = [];

    if (!orderType || orderType === "Rental") {
      dateRangeConditions.push(
        {
          orderType: "Rental",
          paymentStatus: { $in: ["paid", "to_be_paid"] },
          "rentalDetails.deliveryDate": {
            $gte: startDate,
            $lte: endDate,
          },
        },
        {
          orderType: "Rental",
          paymentStatus: { $in: ["paid", "to_be_paid"] },
          "rentalDetails.pickupDate": {
            $gte: startDate,
            $lte: endDate,
          },
        }
      );
    }

    if (!orderType || orderType === "Sale") {
      dateRangeConditions.push(
        {
          "saleDetails.expectedDeliveryDate": {
            $gte: startDate,
            $lte: endDate,
          },
        },
        {
          orderType: "Sale",
          paymentStatus: { $in: ["paid", "to_be_paid"] },
          createdAt: {
            $gte: startDate,
            $lte: endDate,
          },
          $or: [
            { "saleDetails.expectedDeliveryDate": null },
            { "saleDetails.expectedDeliveryDate": { $exists: false } },
          ],
        }
      );
    }

    const calendarQuery = {
      $or: dateRangeConditions,
      paymentStatus: { $in: ["paid", "to_be_paid"] },
    };

    if (orderType) {
      calendarQuery.orderType = orderType;
    }

    if (deliveryStatus) {
      calendarQuery.deliveryStatus = deliveryStatus;
    }

    // Exclude closed, delivered (sale), and completed (rental) orders
    calendarQuery.$and = [
      {
        $or: [
          { "orderStatus.sale": { $ne: "closed" } },
          { "orderStatus.rental": { $ne: "closed" } },
        ],
      },
      {
        "orderStatus.sale": { $ne: "delivered" },
      },
      {
        "orderStatus.rental": { $ne: "completed" },
      },
    ];

    const orders = await Order.find(calendarQuery).sort({
      createdAt: -1,
      _id: -1,
    });

    // Build set of overbooked item names (quantityBooked > quantityTotal) for isOverbooked flag
    const inventoryItems = await InventoryItem.find({})
      .select("name quantityTotal quantityBooked")
      .lean();
    const overbookedNamesSet = new Set(
      inventoryItems
        .filter((i) => (i.quantityTotal || 0) - (i.quantityBooked || 0) < 0)
        .map((i) => String(i.name).toUpperCase())
    );

    const orderHasOverbookedItem = (order) => {
      const chars = new Set();
      const baseBreakdown = order.priceBreakdown?.basePriceBreakdown || [];
      baseBreakdown.forEach((line) => {
        if (line.character) chars.add(String(line.character).toUpperCase());
      });
      const orderedItems =
        order.orderType === "Sale"
          ? order.saleDetails?.orderedItems || []
          : order.rentalDetails?.orderedItems || [];
      orderedItems.forEach((oi) => {
        if (oi.char) chars.add(String(oi.char).toUpperCase());
      });
      return [...chars].some((c) => overbookedNamesSet.has(c));
    };

    console.log(`\n[getCalendarOrders] Found ${orders.length} orders`);
    const targetOrder = orders.find((o) => o.orderId === "ORD-1766587299146");
    if (targetOrder) {
      console.log(`[getCalendarOrders] Target order found in query results:`);
      console.log(`  Order ID: ${targetOrder.orderId}`);
      console.log(`  Order type: ${targetOrder.orderType}`);
      console.log(`  Payment status: ${targetOrder.paymentStatus}`);
      console.log(`  createdAt (from DB): ${targetOrder.createdAt}`);
      console.log(`  createdAt type: ${typeof targetOrder.createdAt}`);
      console.log(`  createdAt value:`, targetOrder.createdAt);
    }

    const calendarData = {};

    orders.forEach((order) => {
      if (order.orderType === "Rental") {
        // For rental orders, show on BOTH delivery and pickup dates
        const datesToShow = [];

        if (order.rentalDetails?.deliveryDate) {
          datesToShow.push({
            date: new Date(order.rentalDetails.deliveryDate),
            eventType: "delivery",
            timeInfo: {
              deliveryTime: order.rentalDetails.deliveryTime || "Not specified",
              pickupTime: order.rentalDetails.pickupTime || "Not specified",
            },
          });
        }

        if (order.rentalDetails?.pickupDate) {
          datesToShow.push({
            date: new Date(order.rentalDetails.pickupDate),
            eventType: "pickup",
            timeInfo: {
              pickupTime: order.rentalDetails.pickupTime || "Not specified",
              deliveryTime: order.rentalDetails.deliveryTime || "Not specified",
            },
          });
        }

        // Add order to calendar for each date
        datesToShow.forEach(({ date, timeInfo, eventType }) => {
          const dateForKey = new Date(date.getTime() + 5 * 60 * 60 * 1000);
          const pakistanDateStr = dateForKey.toISOString();
          const dateKey = pakistanDateStr.split("T")[0];

          if (!calendarData[dateKey]) {
            calendarData[dateKey] = [];
          }

          let address =
            order.rentalDetails?.deliveryAddress ||
            order.customerDetails?.deliveryAddress ||
            "";

          const calendarEntry = {
            orderId: order.orderId,
            _id: order._id,
            deliveryStatus: order.deliveryStatus || "Not specified",
            orderType: order.orderType,
            calendarEventType: eventType,
            customerName: order.customerDetails?.fullName || "Unknown",
            deliveryTime: timeInfo.deliveryTime,
            pickupTime: timeInfo.pickupTime,
            address: address,
            paymentStatus: order.paymentStatus,
            createdAt: order.createdAt,
            deliveryMethod: order.deliveryMethod || "Not specified",
            enteredItem: order?.rentalDetails?.enteredItem || "N/A",
            isOverbooked: orderHasOverbookedItem(order),
          };

          calendarData[dateKey].push(calendarEntry);
        });
      } else if (order.orderType === "Sale") {
        // Sale orders logic
        let relevantDate = null;
        let timeInfo = {};

        if (order.saleDetails?.expectedDeliveryDate) {
          // ── BRANCH A: expectedDeliveryDate is set ────────────────────────────
          // Rule: if expectedDeliveryDate is in the past (Amsterdam) → EXCLUDE
          //       regardless of payment status.
          //       If today or future → show the order:
          //         - paid:   anchor on createdAt
          //         - unpaid: anchor on expectedDeliveryDate
          try {
            const todayStartAmsterdam = getAmsterdamDateTime().startOf("day");
            const rawExpectedDate =
              order.saleDetails.expectedDeliveryDate instanceof Date
                ? order.saleDetails.expectedDeliveryDate.toISOString()
                : order.saleDetails.expectedDeliveryDate;

            const expectedDateAmsterdam = toAmsterdamDateTime(rawExpectedDate);

            if (expectedDateAmsterdam && expectedDateAmsterdam.isValid) {
              const expectedDateStart = expectedDateAmsterdam.startOf("day");
              console.log(
                `[getCalendarOrders][SaleDateCheck] order=${order.orderId} paymentStatus=${order.paymentStatus} expectedRaw=${rawExpectedDate} expectedStartAMS=${expectedDateStart.toISO()} todayStartAMS=${todayStartAmsterdam.toISO()} isPast=${expectedDateStart < todayStartAmsterdam}`
              );

              if (expectedDateStart < todayStartAmsterdam) {
                // ✅ Past expectedDeliveryDate → exclude from calendar
                // regardless of paymentStatus. relevantDate stays null.
                console.log(
                  `[getCalendarOrders] Excluding order ${order.orderId} — expectedDeliveryDate is in the past`
                );
              } else {
                // Today or future → show the order
                if (order.paymentStatus === "paid" && order.createdAt) {
                  console.log(
                    `[getCalendarOrders][SaleDateCheck] Including paid order ${order.orderId} using createdAt anchor ${new Date(order.createdAt).toISOString()}`
                  );
                  // Paid: anchor on createdAt
                  const createdDate = new Date(order.createdAt);
                  const pakistanTime = new Date(
                    createdDate.getTime() + 5 * 60 * 60 * 1000
                  );
                  relevantDate = pakistanTime;
                  const pakHours = pakistanTime.getUTCHours();
                  const pakMinutes = pakistanTime.getUTCMinutes();
                  timeInfo = {
                    deliveryTime: `${String(pakHours).padStart(2, "0")}:${String(pakMinutes).padStart(2, "0")}`,
                  };
                } else {
                  console.log(
                    `[getCalendarOrders][SaleDateCheck] Including unpaid/to_be_paid order ${order.orderId} using expectedDeliveryDate anchor ${new Date(order.saleDetails.expectedDeliveryDate).toISOString()}`
                  );
                  // Unpaid / to_be_paid: anchor on expectedDeliveryDate
                  relevantDate = new Date(
                    order.saleDetails.expectedDeliveryDate
                  );
                  timeInfo = {
                    deliveryTime: "Not specified",
                    pickupTime: undefined,
                  };
                }
              }
            } else {
              // Unparseable expectedDeliveryDate — fall back to createdAt
              // so we do not accidentally hide a legitimate paid order
              console.warn(
                `[getCalendarOrders] Unparseable expectedDeliveryDate for order ${order.orderId} — falling back to createdAt`
              );
              if (order.paymentStatus === "paid" && order.createdAt) {
                console.log(
                  `[getCalendarOrders][SaleDateCheck] Fallback include for paid order ${order.orderId} using createdAt ${new Date(order.createdAt).toISOString()}`
                );
                const createdDate = new Date(order.createdAt);
                const pakistanTime = new Date(
                  createdDate.getTime() + 5 * 60 * 60 * 1000
                );
                relevantDate = pakistanTime;
                const pakHours = pakistanTime.getUTCHours();
                const pakMinutes = pakistanTime.getUTCMinutes();
                timeInfo = {
                  deliveryTime: `${String(pakHours).padStart(2, "0")}:${String(pakMinutes).padStart(2, "0")}`,
                };
              }
            }
          } catch (e) {
            // On any unexpected error, fall back to existing behaviour
            console.error(
              `[getCalendarOrders] Error processing expectedDeliveryDate for order ${order.orderId}:`,
              e.message
            );
            if (order.paymentStatus === "paid" && order.createdAt) {
              console.log(
                `[getCalendarOrders][SaleDateCheck] Error fallback include for paid order ${order.orderId} using createdAt ${new Date(order.createdAt).toISOString()}`
              );
              const createdDate = new Date(order.createdAt);
              const pakistanTime = new Date(
                createdDate.getTime() + 5 * 60 * 60 * 1000
              );
              relevantDate = pakistanTime;
              const pakHours = pakistanTime.getUTCHours();
              const pakMinutes = pakistanTime.getUTCMinutes();
              timeInfo = {
                deliveryTime: `${String(pakHours).padStart(2, "0")}:${String(pakMinutes).padStart(2, "0")}`,
              };
            }
          }
          // ── END BRANCH A ────────────────────────────────────────────────────
        } else {
          // ── BRANCH B: no expectedDeliveryDate — existing behaviour, untouched ──
          if (order.paymentStatus === "paid" && order.createdAt) {
            const createdDate = new Date(order.createdAt);
            const pakistanTime = new Date(
              createdDate.getTime() + 5 * 60 * 60 * 1000
            );

            relevantDate = pakistanTime;

            const pakHours = pakistanTime.getUTCHours();
            const pakMinutes = pakistanTime.getUTCMinutes();

            const hours = String(pakHours).padStart(2, "0");
            const minutes = String(pakMinutes).padStart(2, "0");
            const timeOnly = `${hours}:${minutes}`;

            timeInfo = {
              deliveryTime: timeOnly,
            };
          }
          // ── END BRANCH B ────────────────────────────────────────────────────
        }

        if (relevantDate) {
          const dateForKey = new Date(
            relevantDate.getTime() + 5 * 60 * 60 * 1000
          );
          const pakistanDateStr = dateForKey.toISOString();
          const dateKey = pakistanDateStr.split("T")[0];

          if (!calendarData[dateKey]) {
            calendarData[dateKey] = [];
          }

          let address = order.customerDetails?.deliveryAddress || "";

          const calendarEntry = {
            orderId: order.orderId,
            _id: order._id,
            orderType: order.orderType,
            calendarEventType: "delivery",
            customerName: order.customerDetails?.fullName || "Unknown",
            deliveryStatus: order.deliveryStatus,
            deliveryTime: timeInfo.deliveryTime,
            pickupTime: timeInfo.pickupTime,
            address: address,
            paymentStatus: order.paymentStatus,
            createdAt: order.createdAt,
            deliveryMethod: order.deliveryMethod || "Not specified",
            enteredItem: order?.saleDetails?.enteredItem || "N/A",
            isOverbooked: orderHasOverbookedItem(order),
          };

          calendarData[dateKey].push(calendarEntry);
        }
      }
    }); // ← closes orders.forEach

    if (targetOrder) {
      console.log(
        `\n[getCalendarOrders] Final calendarData for order ${targetOrder.orderId}:`
      );
      Object.keys(calendarData).forEach((dateKey) => {
        const ordersOnDate = calendarData[dateKey];
        const targetOrderEntry = ordersOnDate.find(
          (o) => o.orderId === "ORD-1766587299146"
        );
        if (targetOrderEntry) {
          console.log(`  Found in calendarData[${dateKey}]:`, targetOrderEntry);
        }
      });
    }

    const responseData = {
      filterType: filterType,
      calendarData: calendarData,
      totalOrders: orders.length,
    };

    if (startDateParam && endDateParam) {
      responseData.startDate = startDateParam;
      responseData.endDate = endDateParam;
    } else {
      const yearNum = parseInt(year);
      responseData.year = yearNum;
      if (month) responseData.month = parseInt(month);
      if (week) responseData.week = parseInt(week);
      if (day) responseData.day = day;
    }

    return successHelper(
      res,
      responseData,
      "Calendar orders retrieved successfully",
      200
    );
  } catch (error) {
    return errorHelper(res, error, "Kalenderbestellingen ophalen mislukt", 500);
  }
};

const getRevenueDashboard = async (req, res) => {
  try {
    const {
      year,
      search,
      transportType,
      dateFrom,
      dateTo,
      startDate,
      endDate,
      city,
      page = 1,
      limit = 10,
      getAll = false, // NEW PARAMETER
    } = req.query;

    const targetYear = year ? parseInt(year) : new Date().getFullYear(); //datehere
    const yearStart = new Date(targetYear, 0, 1);
    const yearEnd = new Date(targetYear, 11, 31, 23, 59, 59, 999);

    const statsFilter = {
      paymentStatus: "paid",
      createdAt: { $gte: yearStart, $lte: yearEnd },
      $and: [
        {
          $or: [
            { "orderStatus.sale": { $ne: "closed" } },
            { "orderStatus.rental": { $ne: "closed" } },
          ],
        },
      ],
    };

    const allPaidOrders = await Order.find(statsFilter);

    let rentalRevenueNet = 0;
    let salesRevenueNet = 0;

    let totalTransportCost = 0;
    let totalDeliveryFee = 0;
    let totalDeliveryVat = 0;
    let totalTransportVat = 0;
    let totalVat = 0;
    let totalBasePrice = 0;
    let totalRentalSurcharge = 0;
    let totalSubtotalBeforeVat = 0;

    let postnlCost = 0;
    let postnlBoxes = 0;
    let postnlVat = 0;
    let postnlBaseCost = 0;

    let onDeliveryCost = 0;
    let onDeliveryDistance = 0;
    let onDeliveryVat = 0;
    let onDeliveryBaseCost = 0;
    let onDeliveryDuration = 0;

    const monthNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    const monthlyRevenueData = {};
    const monthlyTransportData = {};
    const monthlyCostData = {};

    monthNames.forEach((name, index) => {
      monthlyRevenueData[index] = {
        month: name,
        rentalRevenueNet: 0,
        salesRevenueNet: 0,
        transportCost: 0,
      };
      monthlyTransportData[index] = {
        month: name,
        transportCost: 0,
        postnlCost: 0,
        onDeliveryCost: 0,
        transportVat: 0,
      };
      monthlyCostData[index] = {
        month: name,
        basePrice: 0,
        rentalSurcharge: 0,
        deliveryFee: 0,
        vat: 0,
        grandTotal: 0,
      };
    });

    allPaidOrders.forEach((order) => {
      const orderDate = new Date(order.createdAt);
      const monthIndex = orderDate.getMonth();

      const amount = order.totalAmount || 0;
      const basePrice = order.priceBreakdown?.basePrice || 0;
      const rentalSurcharge = order.priceBreakdown?.rentalSurcharge || 0;
      const deliveryFee = order.priceBreakdown?.deliveryFee || 0;
      const deliveryVat = order.priceBreakdown?.deliveryVat || 0;

      let transportCost = 0;
      if (order.orderType === "Sale") {
        transportCost = order.priceBreakdown?.transportCost || 0;
      } else {
        transportCost = order.priceBreakdown?.transportCost || deliveryFee;
      }

      const subtotalBeforeVat = order.priceBreakdown?.subtotalBeforeVat || 0;
      const vat = order.priceBreakdown?.vat || 0;
      const grandTotal = order.priceBreakdown?.grandTotal || amount;

      const revenueWithoutTransport = grandTotal - transportCost;

      let orderTransportType =
        order.transportDetails?.transportType || order.deliveryMethod;
      if (!orderTransportType) {
        orderTransportType =
          order.orderType === "Sale" ? "OnDelivery" : "OnDelivery";
      }
      const transportBreakdown = order.priceBreakdown?.transportBreakdown;

      totalBasePrice += basePrice;
      totalRentalSurcharge += rentalSurcharge;
      totalDeliveryFee += deliveryFee;
      totalDeliveryVat += deliveryVat;
      totalTransportCost += transportCost;
      totalSubtotalBeforeVat += subtotalBeforeVat;
      totalVat += vat;

      monthlyCostData[monthIndex].basePrice += basePrice;
      monthlyCostData[monthIndex].rentalSurcharge += rentalSurcharge;
      monthlyCostData[monthIndex].deliveryFee += deliveryFee;
      monthlyCostData[monthIndex].vat += vat;
      monthlyCostData[monthIndex].grandTotal += grandTotal;

      console.log(`📋 Order ${order.orderId} (${order.orderType}):`, {
        totalAmount: amount,
        transportCost: transportCost,
        revenueWithoutTransport: revenueWithoutTransport,
        transportType: orderTransportType,
      });

      if (orderTransportType === "PostNL") {
        const boxes = transportBreakdown?.numberOfBoxes || 0;
        const postnlBaseCostOrder = transportBreakdown?.baseCost || deliveryFee;
        const postnlVatOrder = transportBreakdown?.vatOnTransport || 0;

        postnlCost += transportCost;
        postnlBoxes += boxes;
        postnlBaseCost += postnlBaseCostOrder;
        postnlVat += postnlVatOrder;
        totalTransportVat += postnlVatOrder;

        monthlyTransportData[monthIndex].postnlCost += transportCost;
        monthlyTransportData[monthIndex].transportVat += postnlVatOrder;

        console.log(`📦 PostNL Order ${order.orderId}:`, {
          boxes,
          baseCost: postnlBaseCostOrder,
          vat: postnlVatOrder,
          total: transportCost,
        });
      } else if (orderTransportType === "OnDelivery") {
        const distance = transportBreakdown?.distance
          ? parseFloat(transportBreakdown.distance)
          : 0;
        const duration = transportBreakdown?.durationMinutes || 0;
        const onDeliveryBaseCostOrder =
          transportBreakdown?.baseCost || deliveryFee || transportCost;
        const onDeliveryVatOrder = transportBreakdown?.vatOnTransport || 0;

        onDeliveryCost += transportCost;
        onDeliveryDistance += distance;
        onDeliveryDuration += duration;
        onDeliveryBaseCost += onDeliveryBaseCostOrder;
        onDeliveryVat += onDeliveryVatOrder;
        totalTransportVat += onDeliveryVatOrder;

        monthlyTransportData[monthIndex].onDeliveryCost += transportCost;
        monthlyTransportData[monthIndex].transportVat += onDeliveryVatOrder;

        console.log(`🚚 OnDelivery Order ${order.orderId}:`, {
          distance: `${distance} km`,
          duration: `${duration} min`,
          baseCost: onDeliveryBaseCostOrder,
          vat: onDeliveryVatOrder,
          total: transportCost,
        });
      }

      if (order.orderType === "Rental") {
        rentalRevenueNet += revenueWithoutTransport;
        monthlyRevenueData[monthIndex].rentalRevenueNet +=
          revenueWithoutTransport;
      } else if (order.orderType === "Sale") {
        salesRevenueNet += revenueWithoutTransport;
        monthlyRevenueData[monthIndex].salesRevenueNet +=
          revenueWithoutTransport;
      }

      monthlyTransportData[monthIndex].transportCost += transportCost;
      monthlyRevenueData[monthIndex].transportCost += transportCost;
    });

    onDeliveryDistance = Math.round(onDeliveryDistance * 100) / 100;
    onDeliveryDuration = Math.round(onDeliveryDuration);

    const totalRevenue =
      rentalRevenueNet + salesRevenueNet + totalTransportCost;

    const rentalPercentage =
      totalRevenue > 0
        ? parseFloat(((rentalRevenueNet / totalRevenue) * 100).toFixed(2))
        : 0;

    const salesPercentage =
      totalRevenue > 0
        ? parseFloat(((salesRevenueNet / totalRevenue) * 100).toFixed(2))
        : 0;

    const transportPercentage =
      totalRevenue > 0
        ? parseFloat(((totalTransportCost / totalRevenue) * 100).toFixed(2))
        : 0;

    const postnlPercentage =
      totalTransportCost > 0
        ? parseFloat(((postnlCost / totalTransportCost) * 100).toFixed(2))
        : 0;

    const onDeliveryPercentage =
      totalTransportCost > 0
        ? parseFloat(((onDeliveryCost / totalTransportCost) * 100).toFixed(2))
        : 0;

    const monthlyRevenueTrend = Object.values(monthlyRevenueData).map(
      (data) => ({
        month: data.month,
        rentalRevenue: parseFloat(data.rentalRevenueNet.toFixed(2)),
        salesRevenue: parseFloat(data.salesRevenueNet.toFixed(2)),
        transportCost: parseFloat(data.transportCost.toFixed(2)),
        totalRevenue: parseFloat(
          (
            data.rentalRevenueNet +
            data.salesRevenueNet +
            data.transportCost
          ).toFixed(2)
        ),
      })
    );

    const monthlyTransportTrend = Object.values(monthlyTransportData).map(
      (data) => ({
        month: data.month,
        totalTransportCost: parseFloat(data.transportCost.toFixed(2)),
        postnlCost: parseFloat(data.postnlCost.toFixed(2)),
        onDeliveryCost: parseFloat(data.onDeliveryCost.toFixed(2)),
        transportVat: parseFloat(data.transportVat.toFixed(2)),
      })
    );

    const monthlyCostTrend = Object.values(monthlyCostData).map((data) => ({
      month: data.month,
      basePrice: parseFloat(data.basePrice.toFixed(2)),
      rentalSurcharge: parseFloat(data.rentalSurcharge.toFixed(2)),
      deliveryFee: parseFloat(data.deliveryFee.toFixed(2)),
      vat: parseFloat(data.vat.toFixed(2)),
      grandTotal: parseFloat(data.grandTotal.toFixed(2)),
    }));

    const tableFilter = {
      paymentStatus: "paid",
      createdAt: { $gte: yearStart, $lte: yearEnd },
      $and: [
        {
          $or: [
            { "orderStatus.sale": { $ne: "closed" } },
            { "orderStatus.rental": { $ne: "closed" } },
          ],
        },
      ],
    };
    const andConditions = [];

    if (search) {
      const searchConditions = [
        { orderId: { $regex: search, $options: "i" } },
        { "saleDetails.enteredItem": { $regex: search, $options: "i" } },
        { "rentalDetails.enteredItem": { $regex: search, $options: "i" } },
        { "customerDetails.fullName": { $regex: search, $options: "i" } },
      ];
      andConditions.push({
        $or: searchConditions,
      });
    }

    if (city) {
      andConditions.push({
        "customerDetails.city": { $regex: city, $options: "i" },
      });
    }

    if (transportType && transportType !== "all") {
      if (transportType === "PostNL" || transportType === "OnDelivery") {
        andConditions.push({
          $or: [
            { "transportDetails.transportType": transportType },
            { "transportDetails.deliveryCompany": transportType },
            { deliveryMethod: transportType },
            { transportType: transportType },
          ],
        });
      }
    }

    if (startDate || endDate) {
      tableFilter.createdAt = {};
      if (startDate) {
        const fromDate = new Date(startDate);
        fromDate.setHours(0, 0, 0, 0);
        tableFilter.createdAt.$gte = fromDate;
      } else {
        tableFilter.createdAt.$gte = yearStart;
      }
      if (endDate) {
        const toDate = new Date(endDate);
        toDate.setHours(23, 59, 59, 999);
        tableFilter.createdAt.$lte = toDate;
      } else {
        tableFilter.createdAt.$lte = yearEnd;
      }
    } else if (dateFrom || dateTo) {
      tableFilter.createdAt = {};
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        fromDate.setHours(0, 0, 0, 0);
        tableFilter.createdAt.$gte = fromDate;
      } else {
        tableFilter.createdAt.$gte = yearStart;
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        tableFilter.createdAt.$lte = endDate;
      } else {
        tableFilter.createdAt.$lte = yearEnd;
      }
    }

    if (andConditions.length > 0) {
      tableFilter.$and = andConditions;
    }

    const totalOrdersCount = await Order.countDocuments(tableFilter);

    const ordersForTable = await Order.find(tableFilter)
      .skip((page - 1) * limit)
      .limit(Number(limit))
      .sort({ createdAt: -1 })
      .lean();

    const orderDetails = ordersForTable.map((order) => {
      const transportBreakdown = order.priceBreakdown?.transportBreakdown;
      let transportType =
        order.transportDetails?.transportType || order.deliveryMethod;
      if (!transportType) {
        transportType =
          order.orderType === "Sale" ? "OnDelivery" : "OnDelivery";
      }

      return {
        _id: order._id,
        orderId: order.orderId,
        customerName: order.customerDetails?.fullName || "Unknown",
        customerEmail: order.customerDetails?.email || "Unknown",
        customerPhone: order.customerDetails?.phoneNumber || "Unknown",
        customerCity: order.customerDetails?.city || "Unknown",
        orderType: order.orderType,
        createdAt: order.createdAt,

        pricing: {
          basePrice: order.priceBreakdown?.basePrice || 0,
          rentalSurcharge: order.priceBreakdown?.rentalSurcharge || 0,
          deliveryFee: order.priceBreakdown?.deliveryFee || 0,
          deliveryVat: order.priceBreakdown?.deliveryVat || 0,
          transportCost: order.priceBreakdown?.transportCost || 0,
          subtotalBeforeVat: order.priceBreakdown?.subtotalBeforeVat || 0,
          vat: order.priceBreakdown?.vat || 0,
          grandTotal:
            order.priceBreakdown?.grandTotal || order.totalAmount || 0,
        },
        saleDetails: order.orderType === "Sale" ? order.saleDetails : undefined,
        rentalDetails: order.orderType === "Rental" ? order.rentalDetails : undefined,
        // if(order.orderType === "Sale") {
        //   saleDetails: {
        //     saleType: order.saleDetails?.saleType || "Unknown",
        //     selectedItems: order.saleDetails?.selectedItems || "Unknown",
        //     expectedDeliveryDate: order.saleDetails?.expectedDeliveryDate || "Unknown",
        //   },
        // }
        // else if(order.orderType === "Rental") {
        //   rentalDetails: {
        //     deliveryDate: order.rentalDetails?.deliveryDate || "Unknown",
        //     deliveryTime: order.rentalDetails?.deliveryTime || "Unknown",
        //     pickupDate: order.rentalDetails?.pickupDate || "Unknown",
        //     pickupTime: order.rentalDetails?.pickupTime || "Unknown",
        //   },
        // },

        transportType: transportType,
        deliveryMethod: order.deliveryMethod || "Not specified",
        transportDetails: transportBreakdown
          ? {
            numberOfBoxes: transportBreakdown.numberOfBoxes || null,
            costPerBox: transportBreakdown.costPerBox || null,
            distance: transportBreakdown.distance || null,
            costPerKm: transportBreakdown.costPerKm || null,
            durationMinutes: transportBreakdown.durationMinutes || null,
            baseCost: transportBreakdown.baseCost || null,
            vatOnTransport: transportBreakdown.vatOnTransport || null,
            totalCost: transportBreakdown.totalCost || null,
          }
          : null,
      };
    });

    // NEW CODE - Fetch complete order data when getAll is tru
    // END NEW CODE

    console.log(
      `\n📊 ========== REVENUE DASHBOARD SUMMARY ${targetYear} ==========`
    );
    console.log(`💰 Total Revenue: €${totalRevenue.toFixed(2)}`);
    console.log(
      `   ├─ Rental Revenue (Net): €${rentalRevenueNet.toFixed(
        2
      )} (${rentalPercentage}%)`
    );
    console.log(
      `   ├─ Sales Revenue (Net): €${salesRevenueNet.toFixed(
        2
      )} (${salesPercentage}%)`
    );
    console.log(
      `   └─ Transport Cost: €${totalTransportCost.toFixed(
        2
      )} (${transportPercentage}%)`
    );
    console.log(`\n💵 Cost Breakdown:`);
    console.log(`   ├─ Base Price (Items): €${totalBasePrice.toFixed(2)}`);
    console.log(`   ├─ Rental Surcharge: €${totalRentalSurcharge.toFixed(2)}`);
    console.log(`   ├─ Delivery Fees: €${totalDeliveryFee.toFixed(2)}`);
    console.log(
      `   ├─ Subtotal Before VAT: €${totalSubtotalBeforeVat.toFixed(2)}`
    );
    console.log(`   ├─ Total VAT: €${totalVat.toFixed(2)}`);
    console.log(`   └─ Grand Total: €${totalRevenue.toFixed(2)}`);
    console.log(`\n🚚 Transport Cost Breakdown:`);
    console.log(`   Total Transport: €${totalTransportCost.toFixed(2)}`);
    console.log(
      `   ├─ PostNL: €${postnlCost.toFixed(2)} (${postnlPercentage}%)`
    );
    console.log(`   │  ├─ Base Cost: €${postnlBaseCost.toFixed(2)}`);
    console.log(`   │  ├─ VAT: €${postnlVat.toFixed(2)}`);
    console.log(`   │  ├─ Total Boxes: ${postnlBoxes}`);
    console.log(
      `   │  └─ Avg Cost/Box: €${postnlBoxes > 0 ? (postnlCost / postnlBoxes).toFixed(2) : "0.00"
      }`
    );
    console.log(
      `   └─ OnDelivery: €${onDeliveryCost.toFixed(
        2
      )} (${onDeliveryPercentage}%)`
    );
    console.log(`      ├─ Base Cost: €${onDeliveryBaseCost.toFixed(2)}`);
    console.log(`      ├─ VAT: €${onDeliveryVat.toFixed(2)}`);
    console.log(`      ├─ Total Distance: ${onDeliveryDistance} km`);
    console.log(`      ├─ Total Duration: ${onDeliveryDuration} min`);
    console.log(
      `      └─ Avg Cost/km: €${onDeliveryDistance > 0
        ? (onDeliveryCost / onDeliveryDistance).toFixed(2)
        : "0.00"
      }`
    );
    console.log(`\n📦 Total Orders: ${allPaidOrders.length}`);
    console.log(
      `============================================================\n`
    );

    return successHelper(
      res,
      {
        year: targetYear,
        totalRevenue: parseFloat(totalRevenue.toFixed(2)),
        rentalRevenue: parseFloat(rentalRevenueNet.toFixed(2)),
        salesRevenue: parseFloat(salesRevenueNet.toFixed(2)),
        totalOrders: allPaidOrders.length,
        revenueSplit: {
          rental: {
            amount: parseFloat(rentalRevenueNet.toFixed(2)),
            percentage: rentalPercentage,
          },
          sales: {
            amount: parseFloat(salesRevenueNet.toFixed(2)),
            percentage: salesPercentage,
          },
          transportCost: {
            amount: parseFloat(totalTransportCost.toFixed(2)),
            percentage: transportPercentage,
          },
        },
        costBreakdown: {
          basePrice: parseFloat(totalBasePrice.toFixed(2)),
          rentalSurcharge: parseFloat(totalRentalSurcharge.toFixed(2)),
          deliveryFee: parseFloat(totalDeliveryFee.toFixed(2)),
          deliveryVat: parseFloat(totalDeliveryVat.toFixed(2)),
          transportCost: parseFloat(totalTransportCost.toFixed(2)),
          transportVat: parseFloat(totalTransportVat.toFixed(2)),
          subtotalBeforeVat: parseFloat(totalSubtotalBeforeVat.toFixed(2)),
          totalVat: parseFloat(totalVat.toFixed(2)),
          grandTotal: parseFloat(totalRevenue.toFixed(2)),
        },
        transportCost: {
          total: parseFloat(totalTransportCost.toFixed(2)),
          totalVat: parseFloat(totalTransportVat.toFixed(2)),

          postNL: {
            totalCost: parseFloat(postnlCost.toFixed(2)),
            baseCost: parseFloat(postnlBaseCost.toFixed(2)),
            vat: parseFloat(postnlVat.toFixed(2)),
            percentage: postnlPercentage,
            totalBoxes: postnlBoxes,
            averageCostPerBox:
              postnlBoxes > 0
                ? parseFloat((postnlCost / postnlBoxes).toFixed(2))
                : 0,
            averageBaseCostPerBox:
              postnlBoxes > 0
                ? parseFloat((postnlBaseCost / postnlBoxes).toFixed(2))
                : 0,
          },

          ownDelivery: {
            totalCost: parseFloat(onDeliveryCost.toFixed(2)),
            baseCost: parseFloat(onDeliveryBaseCost.toFixed(2)),
            vat: parseFloat(onDeliveryVat.toFixed(2)),
            percentage: onDeliveryPercentage,
            totalDistanceKm: parseFloat(onDeliveryDistance.toFixed(2)),
            totalDurationMinutes: onDeliveryDuration,
            averageCostPerKm:
              onDeliveryDistance > 0
                ? parseFloat((onDeliveryCost / onDeliveryDistance).toFixed(2))
                : 0,
            averageBaseCostPerKm:
              onDeliveryDistance > 0
                ? parseFloat(
                  (onDeliveryBaseCost / onDeliveryDistance).toFixed(2)
                )
                : 0,
            averageDurationPerDelivery:
              allPaidOrders.filter(
                (o) =>
                  (o.transportDetails?.transportType || o.deliveryMethod) ===
                  "OnDelivery"
              ).length > 0
                ? Math.round(
                  onDeliveryDuration /
                  allPaidOrders.filter(
                    (o) =>
                      (o.transportDetails?.transportType ||
                        o.deliveryMethod) === "OnDelivery"
                  ).length
                )
                : 0,
          },
        },
        monthlyRevenueTrend: monthlyRevenueTrend,
        monthlyTransportTrend: monthlyTransportTrend,
        monthlyCostTrend: monthlyCostTrend,
        transportCostDistribution: {
          totalCost: parseFloat(totalTransportCost.toFixed(2)),
          postNL: {
            cost: parseFloat(postnlCost.toFixed(2)),
            percentage: postnlPercentage,
            boxes: postnlBoxes,
          },
          ownDelivery: {
            cost: parseFloat(onDeliveryCost.toFixed(2)),
            percentage: onDeliveryPercentage,
            distanceKm: parseFloat(onDeliveryDistance.toFixed(2)),
            durationMinutes: onDeliveryDuration,
          },
        },
        orderDetails: {
          pagination: {
            total: totalOrdersCount,
            page: Number(page),
            limit: Number(limit),
            totalPages: Math.ceil(totalOrdersCount / limit),
          },
          data: orderDetails,
        },
      },
      "Revenue dashboard data retrieved successfully",
      200
    );
  } catch (error) {
    console.error("Revenue dashboard error:", error);
    return errorHelper(res, error, "Omzetdashboard ophalen mislukt", 500);
  }
};

const revenueDashboardOrders = async (req, res) => {
  try {
    const {
      search,
      transportType,
      dateFrom,
      dateTo,
      orderType,
      page = 1,
      limit = 10,
    } = req.query;

    const filter = {
      paymentStatus: "paid",
    };
    const andConditions = [];

    if (search) {
      andConditions.push({
        $or: [
          { orderId: { $regex: search, $options: "i" } },
          { "customerDetails.fullName": { $regex: search, $options: "i" } },
          {
            "customerDetails.deliveryAddress": {
              $regex: search,
              $options: "i",
            },
          },
        ],
      });
    }

    if (transportType && transportType !== "all") {
      andConditions.push({
        $or: [
          { "transportDetails.transportType": transportType },
          { deliveryMethod: transportType },
        ],
      });
    }

    if (orderType && orderType !== "all") {
      filter.orderType = orderType;
    }

    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        fromDate.setHours(0, 0, 0, 0);
        filter.createdAt.$gte = fromDate;
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = endDate;
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const totalOrdersCount = await Order.countDocuments(filter);

    const ordersForTable = await Order.find(filter)
      .skip((Number(page) - 1) * Number(limit))
      .limit(Number(limit))
      .sort({ createdAt: -1 })
      .lean();

    const orderDetails = ordersForTable.map((order) => ({
      _id: order._id,
      orderId: order.orderId,
      customerName: order.customerDetails?.fullName || "Unknown",
      orderType: order.orderType,
      totalAmount: parseFloat(
        (order.priceBreakdown?.grandTotal || order.totalAmount || 0).toFixed(2)
      ),
      transportType: (() => {
        const transport =
          order.transportDetails?.transportType || order.deliveryMethod;
        return (
          transport ||
          (order.orderType === "Sale" ? "OnDelivery" : "OnDelivery")
        );
      })(),
      deliveryMethod: order.deliveryMethod || "Not specified",
      createdAt: order.createdAt,
    }));

    return successHelper(
      res,
      {
        orders: orderDetails,
        pagination: {
          total: totalOrdersCount,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(totalOrdersCount / Number(limit)),
        },
      },
      "Revenue dashboard orders retrieved successfully",
      200
    );
  } catch (error) {
    console.error("Revenue dashboard orders error:", error);
    return errorHelper(
      res,
      error,
      "Omzetdashboard bestellingen ophalen mislukt",
      500
    );
  }
};

const createClientSecret = async (req, res, next) => {
  const { amount, orderId } = req.body;

  try {
    if (!req.body) {
      return errorHelper(res, null, "Verzoekbody is vereist", 400);
    }

    if (amount === undefined || amount === null) {
      return errorHelper(res, null, "Bedrag is vereist", 400);
    }

    const amountNumber = Number(amount);

    if (isNaN(amountNumber) || amountNumber <= 0) {
      return errorHelper(res, null, "Bedrag moet een positief getal zijn", 400);
    }

    let order = null;
    let orderMongoId = null;
    if (orderId) {
      order = await Order.findOne({ orderId });
      if (!order) {
        return errorHelper(res, null, "Bestelling niet gevonden", 404);
      }
      orderMongoId = order._id.toString();
    }

    const amountInCents = Math.round(amountNumber * 100);

    const paymentIntentData = {
      amount: amountInCents,
      currency: "eur",
      payment_method_types: ["ideal", "card"],
    };

    if (orderId && order) {
      paymentIntentData.metadata = {
        orderId: orderId,
        orderMongoId: orderMongoId,
      };
    }

    const paymentIntent = await stripe.paymentIntents.create(paymentIntentData);

    if (order) {
      order.stripePaymentIntentId = paymentIntent.id;
      await order.save();
    }

    return successHelper(
      res,
      {
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
      },
      "Client secret created successfully"
    );
  } catch (error) {
    console.error("Create client secret error:", error);
    return errorHelper(res, error, "Client secret aanmaken mislukt", 500);
  }
};

const getOrderPaymentInfo = async (req, res) => {
  try {
    const { orderId } = req.params;

    if (!orderId) {
      return errorHelper(res, null, "Bestel-ID is vereist", 400);
    }

    const isMongoId =
      mongoose.Types.ObjectId.isValid(orderId) && orderId.length === 24;

    let order;
    if (isMongoId) {
      order = await Order.findById(orderId);
    } else {
      order = await Order.findOne({ orderId });
    }

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    const paymentInfo = {
      amount: order.priceBreakdown?.grandTotal || order.totalAmount || 0,
      paymentStatus: order.paymentStatus,
      orderStatus: order.orderStatus,
    };

    return successHelper(
      res,
      paymentInfo,
      "Betalingsinformatie bestelling succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get order payment info error:", error);

    return errorHelper(
      res,
      error,
      "Betalingsinformatie bestelling ophalen mislukt",
      500
    );
  }
};

const updatePaymentStatusAfterPayment = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { paymentIntentId } = req.body;

    if (!orderId) {
      return errorHelper(res, null, "Bestel-ID is vereist", 400);
    }

    if (!paymentIntentId) {
      return errorHelper(res, null, "Betalingsintentie-ID is vereist", 400);
    }

    const isMongoId =
      mongoose.Types.ObjectId.isValid(orderId) && orderId.length === 24;

    let order;
    if (isMongoId) {
      order = await Order.findById(orderId);
    } else {
      order = await Order.findOne({ orderId });
    }

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    if (order.paymentStatus === "paid") {
      return successHelper(
        res,
        {
          orderId: order.orderId,
          paymentStatus: order.paymentStatus,
          message: "Order is already marked as paid",
        },
        "Order is already paid",
        200
      );
    }

    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    } catch (stripeError) {
      console.log("Stripe verification error:", stripeError);
      return errorHelper(res, null, "Ongeldig betalingsintentie-ID", 400);
    }

    if (paymentIntent.status !== "succeeded") {
      return errorHelper(
        res,
        null,
        `Payment not successful. Status: ${paymentIntent.status}`,
        400
      );
    }

    const wasFromToBePaid = order.paymentStatus === "to_be_paid";

    console.log(`📋 [PAYMENT AUDIT] Order ${order.orderId} | ${order.paymentStatus} → paid | by: system/stripe | at: ${new Date().toISOString()}`);

    order.paymentStatus = "paid";
    order.stripePaymentIntentId = paymentIntentId;
    const paymentTime = new Date();

    if (
      order.orderType === "Rental" &&
      order.orderStatus?.rental === "planned"
    ) {
      order.orderStatus.rental = "active";
    }
    if (order.orderType === "Sale") {
      order.orderStatus.sale = "planned";
      if (!order.saleDetails) {
        order.saleDetails = {};
      }
      if (!order.saleDetails.expectedDeliveryDate) {
        order.saleDetails.expectedDeliveryDate = paymentTime;
      }
    }

    await order.save();

    if (!wasFromToBePaid) {
      try {
        const isSale = order.orderType === "Sale";
        const details = isSale ? order.saleDetails : order.rentalDetails;
        const quantity = details?.quantity || 1;
        const orderedItems = details?.orderedItems || [];

        if (orderedItems.length > 0) {
          console.log(`📦 Reserving inventory for paid order ${order.orderId}`);
          await reserveInventoryItems(orderedItems, quantity);
          console.log(`✅ Inventory reserved successfully for order ${order.orderId}`);
          for (const item of orderedItems) {
            try {
              const inventoryItem = await InventoryItem.findOne({ name: item.char });
              if (inventoryItem && !isHistorical) {
                await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after reserve - mark paid Sale");
              }
            } catch (err) {
              console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
            }
          }
        }
      } catch (inventoryError) {
        console.error(
          `❌ Failed to reserve inventory for order ${order.orderId}:`,
          inventoryError.message
        );
      }
    } else {
      console.log(`⏭️ [TO_BE_PAID → PAID] Skipping inventory reservation for order ${order.orderId} — already reserved at to_be_paid`);
    }

    if (!isHistorical) {
      await createNotification(
        `Betaling Ontvangen - ${order.orderId}`,
        `Betaling van €${(paymentIntent.amount / 100).toFixed(
          2
        )} ontvangen voor bestelling ${order.orderId}`,
        `Betaling Bevestigd voor Bestelling ${order.orderId}`,
        order._id,
        "payment_success"
      );
    } else {
      console.log(`🔕 Skipping payment-success notifications for historical order ${order.orderId}`);
    }

    if (!isHistorical) {
      const {
        updateOverbookedBannerNotification,
      } = require("../utilities/notifications");
      await updateOverbookedBannerNotification().catch((err) =>
        console.error(
          "Failed to update banner notification after payment confirmation:",
          err.message
        )
      );
    }

    if (!isHistorical && !wasFromToBePaid && !order.assignedDriver) {
      const Driver = require("../models/driver");
      const {
        notifyAllDriversUnassignedOrder,
      } = require("../utilities/notifications");
      const allDrivers = await Driver.find({ isActive: true });
      await notifyAllDriversUnassignedOrder(order, allDrivers).catch((err) =>
        console.error(
          "Failed to notify drivers about unassigned order:",
          err.message
        )
      );
    }

    const amountPaid = (paymentIntent.amount / 100).toFixed(2);
    const customerEmail = order.customerDetails?.email;
    const customerName = order.customerDetails?.fullName || "Customer";

    if (!isHistorical && customerEmail) {
      try {
        const emailHTML = await renderEmailTemplate("paymentConfirmation.ejs", {
          fullName: customerName,
          orderId: order.orderId,
          orderType: order.orderType,
          amountPaid: amountPaid,
          priceBreakdown: order.priceBreakdown
            ? {
              basePrice: (order.priceBreakdown.basePrice || 0).toFixed(2),
              rentalSurcharge: (
                order.priceBreakdown.rentalSurcharge || 0
              ).toFixed(2),
              deliveryFee: (order.priceBreakdown.deliveryFee || 0).toFixed(2),
              vat: (order.priceBreakdown.vat || 0).toFixed(2),
              grandTotal: (order.priceBreakdown.grandTotal || 0).toFixed(2),
            }
            : null,
          language: order.customerDetails?.language || "en",
          year: new Date().getFullYear()
        });

        await sendEmail(
          customerEmail,
          `Betaling bevestigd- ${order.orderId}`,
          `Your payment of €${amountPaid} has been received for order ${order.orderId}.`,
          emailHTML
        );
      } catch (emailError) {
        console.error("Failed to send payment confirmation email:", emailError);
      }
    }

    // ❌ REMOVED: Duplicate driver notification
    // try {
    //   const allActiveDrivers = await Driver.find({ isActive: true });
    //   if (allActiveDrivers.length > 0) {
    //     await notifyAllDriversUnassignedOrder(order, allActiveDrivers);
    //     console.log(
    //       `📧 Notified ${allActiveDrivers.length} drivers about paid order ${order.orderId}`
    //     );
    //   }
    // } catch (driverNotifyError) {
    //   console.error(
    //     "Failed to notify drivers about paid order:",
    //     driverNotifyError
    //   );
    // }

    return successHelper(
      res,
      {
        orderId: order.orderId,
        paymentStatus: order.paymentStatus,
        orderStatus: order.orderStatus,
        amountPaid: parseFloat(amountPaid),
        currency: paymentIntent.currency.toUpperCase(),
      },
      "Betalingsstatus succesvol bijgewerkt",
      200
    );
  } catch (error) {
    console.error("Update payment status error:", error);
    return errorHelper(res, error, "Betalingsstatus bijwerken mislukt", 500);
  }
};

const closeOrder = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await Order.findById(id).populate("assignedDriver", "_id");
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    const currentStatus =
      order.orderType === "Sale"
        ? order.orderStatus?.sale
        : order.orderStatus?.rental;

    if (currentStatus === "closed") {
      return errorHelper(res, null, "Bestelling is al gesloten", 400);
    }

    // Rental: do not allow closing completed orders (pickup done, rental finished)
    if (order.orderType === "Rental" && currentStatus === "completed") {
      return errorHelper(
        res,
        null,
        "Voltooide verhuurorders kunnen niet worden gesloten.",
        400
      );
    }

    // Sale: do not allow closing delivered orders
    if (order.orderType === "Sale" && currentStatus === "delivered") {
      return errorHelper(
        res,
        null,
        "Geleverde verkooporders kunnen niet worden gesloten.",
        400
      );
    }

    // Store assigned driver ID before closing (for notification)
    const assignedDriverId = order.assignedDriver?._id || order.assignedDriver;

    if (order.orderType === "Sale") {
      order.orderStatus.sale = "closed";
    } else {
      order.orderStatus.rental = "closed";
    }

    order.previousPaymentStatus = order.paymentStatus;
    order.paymentStatus = "unpaid"

    await order.save();

    // Send notification to driver if one was assigned
    if (!isHistorical && assignedDriverId) {
      try {
        const {
          createDriverNotification,
        } = require("../utilities/notifications");
        await createDriverNotification(
          "Order has been closed",
          `Order ${order.orderId} has been closed by the admin. This order is no longer assigned to you.`,
          `Order ${order.orderId} Closed`,
          order._id,
          assignedDriverId,
          "order_closed"
        );
        console.log(
          `✅ Driver notification sent for closed order ${order.orderId} to driver ${assignedDriverId}`
        );
      } catch (notificationError) {
        console.error(
          `❌ Failed to send driver notification for closed order ${order.orderId}:`,
          notificationError.message
        );
      }
    }

    const orderedItems =
      order.orderType === "Sale"
        ? order.saleDetails?.orderedItems || []
        : order.rentalDetails?.orderedItems || [];

    const quantity =
      order.orderType === "Sale"
        ? order.saleDetails?.quantity || 1
        : order.rentalDetails?.quantity || 1;

    const skipInventoryReleaseOnClose =
      shouldSkipInventoryReleaseAfterAutoPickupDay(order);
    if (skipInventoryReleaseOnClose) {
      console.log(
        `⏭️ Skipping inventory release on close for order ${order.orderId} — auto pickup-day release already applied (autoPickupReleasedAt: ${order.autoPickupReleasedAt})`,
      );
    }

    if (!skipInventoryReleaseOnClose && orderedItems.length > 0) {
      await releaseInventoryItems(orderedItems, quantity);
      // (Optional) Real-time check after releasing inventory
      for (const item of orderedItems) {
        try {
          const inventoryItem = await InventoryItem.findOne({ name: item.char });
          if (inventoryItem && !isHistorical) {
            await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after release - close order");
          }
        } catch (err) {
          console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
        }
      }
    }

    return successHelper(
      res,
      order,
      "Bestelling succesvol gesloten en inventaris vrijgegeven",
      200
    );
  } catch (error) {
    console.error("Close order error:", error);
    return errorHelper(res, error, "Bestelling sluiten mislukt", 500);
  }
};

const reopenOrder = async (req, res) => {
  try {
    const { id } = req.params;

    const order = await Order.findById(id);
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }
    const isHistorical = isPastOrderByAmsterdam(order);

    // Check if order is actually closed
    const currentStatus =
      order.orderType === "Sale"
        ? order.orderStatus?.sale
        : order.orderStatus?.rental;

    if (currentStatus !== "closed") {
      return errorHelper(res, null, "Bestelling is niet gesloten", 400);
    }

    order.paymentStatus = order.previousPaymentStatus || "unpaid";

    // Re-reserve inventory items
    const orderedItems =
      order.orderType === "Sale"
        ? order.saleDetails?.orderedItems || []
        : order.rentalDetails?.orderedItems || [];

    const quantity =
      order.orderType === "Sale"
        ? order.saleDetails?.quantity || 1
        : order.rentalDetails?.quantity || 1;

    if (orderedItems.length > 0) {
      await reserveInventoryItems(orderedItems, quantity);
      // Real-time low stock check after reserving inventory
      for (const item of orderedItems) {
        try {
          const inventoryItem = await InventoryItem.findOne({ name: item.char });
          if (inventoryItem && !isHistorical) {
            await notifyLowStockOrOverbookedIfNeeded(inventoryItem, "after reserve - reopen order");
          }
        } catch (err) {
          console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
        }
      }
    }

    // Set order status based on order type
    if (order.orderType === "Rental") {
      order.orderStatus.rental = "active";
    } else if (order.orderType === "Sale") {
      order.orderStatus.sale = "planned";
    }

    // Note: assignedDriver remains null - admin will manually assign if needed

    await order.save();

    // Send normal notifications/emails as per existing flow
    // (Notifications will be sent automatically through other flows if needed)

    return successHelper(
      res,
      order,
      "Bestelling succesvol heropend en inventaris gereserveerd",
      200
    );
  } catch (error) {
    console.error("Reopen order error:", error);
    return errorHelper(res, error, "Bestelling heropenen mislukt", 500);
  }
};

const updateAutoPickupSetting = async (req, res) => {
  try {
    const { id } = req.params;
    const { autoPickupEnabled } = req.body;

    if (typeof autoPickupEnabled !== "boolean") {
      return errorHelper(
        res,
        null,
        "autoPickupEnabled moet een boolean zijn (true of false)",
        400,
      );
    }

    const order = await Order.findById(id);
    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    if (order.orderType !== "Rental") {
      return errorHelper(
        res,
        null,
        "Auto-pickup instelling kan alleen voor Rental bestellingen worden aangepast",
        400,
      );
    }

    order.autoPickupEnabled = autoPickupEnabled;
    await order.save();

    return successHelper(
      res,
      {
        _id: order._id,
        orderId: order.orderId,
        orderType: order.orderType,
        deliveryStatus: order.deliveryStatus,
        paymentStatus: order.paymentStatus,
        autoPickupEnabled: order.autoPickupEnabled,
      },
      "Auto-pickup instelling succesvol bijgewerkt",
      200,
    );
  } catch (error) {
    console.error("Update auto pickup setting error:", error);
    return errorHelper(
      res,
      error,
      "Auto-pickup instelling bijwerken mislukt",
      500,
    );
  }
};

const reReserveAutoReleasedOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const order = await Order.findById(id);

    if (!order) {
      return errorHelper(res, null, "Bestelling niet gevonden", 404);
    }

    if (order.orderType !== "Rental") {
      return errorHelper(
        res,
        null,
        "Herreserveren is alleen toegestaan voor Rental bestellingen",
        400,
      );
    }

    if (order.autoPickupReleaseApplied !== true) {
      return errorHelper(
        res,
        null,
        "Deze bestelling is niet automatisch vrijgegeven en kan niet worden hergereserveerd",
        400,
      );
    }

    if (order.autoPickupReReservedAt) {
      return errorHelper(
        res,
        null,
        "Deze bestelling is al hergereserveerd",
        400,
      );
    }

    const orderedItems = order.rentalDetails?.orderedItems || [];
    const quantity = order.rentalDetails?.quantity || 1;

    if (orderedItems.length > 0) {
      await reserveInventoryItems(orderedItems, quantity);
      for (const item of orderedItems) {
        try {
          const inventoryItem = await InventoryItem.findOne({ name: item.char });
          if (inventoryItem) {
            await notifyLowStockOrOverbookedIfNeeded(
              inventoryItem,
              "after reserve - admin re-reserve auto released",
            );
          }
        } catch (err) {
          console.error(`❌ Failed to check low stock for ${item.char}:`, err.message);
        }
      }
    }

    const {
      updateOverbookedBannerNotification,
    } = require("../utilities/notifications");
    await updateOverbookedBannerNotification().catch((err) =>
      console.error("Failed to update overbooked banner after re-reserve:", err.message),
    );

    order.autoPickupReleaseApplied = false;
    order.autoPickupReReservedAt = new Date();
    await order.save();

    return successHelper(
      res,
      {
        _id: order._id,
        orderId: order.orderId,
        orderType: order.orderType,
        deliveryStatus: order.deliveryStatus,
        paymentStatus: order.paymentStatus,
        autoPickupReleaseApplied: order.autoPickupReleaseApplied,
        autoPickupReleasedAt: order.autoPickupReleasedAt,
        autoPickupReReservedAt: order.autoPickupReReservedAt,
      },
      "Bestelling succesvol hergereserveerd voor handmatige afhandeling",
      200,
    );
  } catch (error) {
    console.error("Re-reserve auto released order error:", error);
    return errorHelper(
      res,
      error,
      "Bestelling herreserveren mislukt",
      500,
    );
  }
};

module.exports = {
  requestQuote,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  updatePaymentStatus,
  markAsPaid,
  setCustomOrderPaymentAmount,
  updateDeliveryStatus,
  assignDriver,
  getUnassignedOrders,
  notifyAllDriversUnassignedOrderAPI,
  updateOrder,
  deleteAdminNote,
  deleteOrder,
  createPaymentIntentAPI,
  confirmPayment,
  getCalendarOrders,
  getRevenueDashboard,
  getAllPaidOrders,
  getAdminDashboard,
  getTodaysTasks,
  getItemsOverview,
  createClientSecret,
  getOrderPaymentInfo,
  updatePaymentStatusAfterPayment,
  revenueDashboardOrders,
  closeOrder,
  reopenOrder,
  updateAutoPickupSetting,
  reReserveAutoReleasedOrder,
};
