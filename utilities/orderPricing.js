const InventoryItem = require("../models/inventoryItem");
const TransportSettings = require("../models/transportSettings");

const getRentalSurchargeSettings = async () => {
  try {
    const settings = await TransportSettings.findOne({ isActive: true });
    if (settings?.rentalSurcharge) {
      return {
        applySurchargeAfterDays: settings.rentalSurcharge.applySurchargeAfterDays || 3,
        surchargePercentage: settings.rentalSurcharge.surchargePercentage || 50,
      };
    }
    return {
      applySurchargeAfterDays: 3,
      surchargePercentage: 50,
    };
  } catch (error) {
    console.error("❌ Error fetching rental surcharge settings:", error);
    return {
      applySurchargeAfterDays: 3,
      surchargePercentage: 50,
    };
  }
};

const validateInventoryAvailability = async (orderedItems, orderType, quantity = 1) => {
  try {
    const insufficientItems = [];
    const availabilityMap = {};
    const inactiveItems = [];
    const currentDate = new Date();
    const totalQuantityNeeded = quantity;

    for (const item of orderedItems) {
      const inventoryItem = await InventoryItem.findOne({
        name: item.char,
      });

      if (!inventoryItem) {
        insufficientItems.push({
          char: item.char,
          requested: totalQuantityNeeded,
          available: 0,
          status: "Niet Gevonden",
          reason: "Item bestaat niet in inventaris",
          date: currentDate.toISOString(),
        });
        continue;
      }

      const available = inventoryItem.quantityTotal - inventoryItem.quantityBooked;
      const discount = inventoryItem.discount || 0;
      const discountMultiplier = (100 - discount) / 100;
      
      if (inventoryItem.status === "Inactive") {
        inactiveItems.push({
          char: item.char,
          itemId: inventoryItem.itemId,
          status: "Inactive",
          reason: "This item is currently inactive and unavailable for ordering",
          date: currentDate.toISOString(),
        });
      }
      
      availabilityMap[item.char] = {
        available,
        total: inventoryItem.quantityTotal,
        booked: inventoryItem.quantityBooked,
        rentalPrice: inventoryItem.rentalPrice,
        salePrice: inventoryItem.salePrice,
        discount: discount,
        discountedRentalPrice: Math.round(inventoryItem.rentalPrice * discountMultiplier * 100) / 100,
        discountedSalePrice: Math.round(inventoryItem.salePrice * discountMultiplier * 100) / 100,
        itemId: inventoryItem.itemId,
        _id: inventoryItem._id,
        isInactive: inventoryItem.status === "Inactive"
      };

      if (available < totalQuantityNeeded) {
        const shortfall = totalQuantityNeeded - available;
        // Only "Overbooked" when available is negative; otherwise "Insufficient"
        const isOverbooked = available < 0;
        insufficientItems.push({
          char: item.char,
          itemId: inventoryItem.itemId,
          requested: totalQuantityNeeded,
          available: Math.max(0, available),
          overbookedBy: isOverbooked ? Math.abs(available) : shortfall,
          status: isOverbooked ? "Overbooked" : "Insufficient",
          reason: isOverbooked
            ? `Letter ${item.char}, overbooked by ${Math.abs(available)} units on ${currentDate.toLocaleDateString()}, prepare additional stock before delivery.`
            : `Letter ${item.char}, insufficient stock: need ${shortfall} more (available: ${available}) on ${currentDate.toLocaleDateString()}.`,
          date: currentDate.toISOString(),
        });
      }
    }

    return {
      isValid: insufficientItems.length === 0,
      insufficientItems,
      inactiveItems,
      availabilityMap,
    };
  } catch (error) {
    console.error("❌ Inventory validation error:", error);
    throw error;
  }
};

const calculateOrderTotal = async (orderedItems, availabilityMap, orderType, rentalDetails = null, quantity = 1) => {
  const breakdown = {
    basePrice: 0,
    rentalSurcharge: 0,
    deliveryFee: 0,
    subtotal: 0,
    vat: 0,
    totalAmount: 0,
  };

  console.log("🔍 Starting calculation...");
  console.log(`   Order Type: ${orderType}`);
  console.log(`   Quantity: ${quantity}`);
  console.log(`   Ordered Items: ${orderedItems.length} characters`);

  if (orderType === "Sale") {
    let pricePerSet = 0;
    for (const item of orderedItems) {
      let salePrice = 0;
      let discount = 0;
      
      const itemData = availabilityMap[item.char];
      if (itemData) {
        salePrice = itemData.discountedSalePrice !== undefined ? itemData.discountedSalePrice : itemData.salePrice;
        discount = itemData.discount || 0;
      } else if (item._id) {
        const inventoryItem = await InventoryItem.findById(item._id);
        if (inventoryItem) {
          discount = inventoryItem.discount || 0;
          const discountMultiplier = (100 - discount) / 100;
          salePrice = Math.round(inventoryItem.salePrice * discountMultiplier * 100) / 100;
        }
      } else {
        const inventoryItem = await InventoryItem.findOne({ name: item.char, status: "Active" });
        if (inventoryItem) {
          discount = inventoryItem.discount || 0;
          const discountMultiplier = (100 - discount) / 100;
          salePrice = Math.round(inventoryItem.salePrice * discountMultiplier * 100) / 100;
        }
      }
      
      if (discount > 0) {
        console.log(`   - ${item.char}: €${salePrice} (sale, ${discount}% discount applied)`);
      } else {
        console.log(`   - ${item.char}: €${salePrice} (sale)`);
      }
      pricePerSet += salePrice;
    }
    breakdown.basePrice = pricePerSet * quantity;
    console.log(`   Sale Base Price: €${breakdown.basePrice} (€${pricePerSet} × ${quantity} sets)`);
  }

  if (orderType === "Rental" && rentalDetails) {
    let rentalDays = 1;
    
    if (rentalDetails.eventDate && rentalDetails.pickupDate) {
      const eventDate = new Date(rentalDetails.eventDate);
      const pickupDate = new Date(rentalDetails.pickupDate);

      const isSameDayOrder = eventDate.toDateString() === pickupDate.toDateString();

      if (isSameDayOrder) {
        rentalDays = 1;
      } else {
        const diffTime = pickupDate - eventDate;
        rentalDays = Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
      }
    } else if (rentalDetails.rentalDuration) {
      rentalDays = rentalDetails.rentalDuration;
    }
    
    console.log(`   Rental Duration: ${rentalDays} days (from event: ${rentalDetails.eventDate} up to but not including pickup: ${rentalDetails.pickupDate})`);
    
    let dailyRentalPrice = 0;
    for (const item of orderedItems) {
      let rentalPrice = 0;
      let discount = 0;
      
      const itemData = availabilityMap[item.char];
      if (itemData) {
        rentalPrice = itemData.discountedRentalPrice !== undefined ? itemData.discountedRentalPrice : itemData.rentalPrice;
        discount = itemData.discount || 0;
        if (discount > 0) {
          console.log(`   - ${item.char}: €${rentalPrice} (rental, ${discount}% discount applied)`);
        } else {
          console.log(`   - ${item.char}: €${rentalPrice} (rental)`);
        }
        dailyRentalPrice += rentalPrice;
      } else {
        const inventoryItem = await InventoryItem.findOne({ name: item.char, status: "Active" });
        if (inventoryItem) {
          discount = inventoryItem.discount || 0;
          const discountMultiplier = (100 - discount) / 100;
          rentalPrice = Math.round(inventoryItem.rentalPrice * discountMultiplier * 100) / 100;
          if (discount > 0) {
            console.log(`   - ${item.char}: €${rentalPrice} (rental - fetched, ${discount}% discount applied)`);
          } else {
            console.log(`   - ${item.char}: €${rentalPrice} (rental - fetched)`);
          }
          dailyRentalPrice += rentalPrice;
        }
      }
    }

    // One-time letter total (no multiplication by days)
    const oneTimeBasePrice = Math.round((dailyRentalPrice * quantity) * 100) / 100;

    const surchargeSettings = await getRentalSurchargeSettings();
    const surchargeThreshold = surchargeSettings.applySurchargeAfterDays;
    const surchargePercentage = surchargeSettings.surchargePercentage / 100;

    console.log(`💰 Rental One-Time Pricing:`);
    console.log(`   - Rental price per set: €${dailyRentalPrice}`);
    console.log(`   - Quantity (sets): ${quantity}`);
    console.log(`   - One-time base price: €${oneTimeBasePrice}`);
    console.log(`📊 Surcharge Settings:`);
    console.log(`   - Threshold: ${surchargeThreshold} days`);
    console.log(`   - Percentage: ${surchargeSettings.surchargePercentage}%`);

    breakdown.basePrice = oneTimeBasePrice;

    // One-time surcharge: rentalSurcharge = basePrice + (basePrice × surchargePercentage) when over threshold
    if (rentalDays > surchargeThreshold) {
      const surchargeAmount = Math.round(oneTimeBasePrice * surchargePercentage * 100) / 100;
      breakdown.rentalSurcharge = Math.round((oneTimeBasePrice + surchargeAmount) * 100) / 100;
      console.log(`   ✅ Surcharge APPLIED (${rentalDays} days > ${surchargeThreshold}): €${breakdown.rentalSurcharge} (base €${oneTimeBasePrice} + €${surchargeAmount})`);
    } else {
      breakdown.rentalSurcharge = 0;
      console.log(`   ❌ No surcharge (${rentalDays} days ≤ ${surchargeThreshold} threshold)`);
    }

    breakdown.rentalDayBreakdown = [];
    // Explicit rental total (base + surcharge) so UI can show "Totaal verhuur €45" then + transport
    breakdown.rentalTotal = Math.round((breakdown.basePrice + breakdown.rentalSurcharge) * 100) / 100;

    console.log(`   - Total Base Price: €${breakdown.basePrice}`);
    console.log(`   - Total Rental Surcharge: €${breakdown.rentalSurcharge}`);
    console.log(`   - Rental total (letters): €${breakdown.rentalTotal}`);
  }

  breakdown.subtotal = Math.round((breakdown.basePrice + breakdown.rentalSurcharge + breakdown.deliveryFee) * 100) / 100;

  const VAT_RATE = 0.21;
  breakdown.vat = Math.round(breakdown.subtotal * VAT_RATE * 100) / 100;
  breakdown.totalAmount = Math.round((breakdown.subtotal + breakdown.vat) * 100) / 100;
  
  console.log(`✅ FINAL BREAKDOWN:`);
  console.log(`   - Base Price: €${breakdown.basePrice}`);
  console.log(`   - Rental Surcharge: €${breakdown.rentalSurcharge}`);
  console.log(`   - Subtotal (before VAT): €${breakdown.subtotal}`);
  console.log(`   - VAT (21%): €${breakdown.vat}`);
  console.log(`   - GRAND TOTAL: €${breakdown.totalAmount}`);
  
  return breakdown;
};

const reserveInventoryItems = async (orderedItems, quantity = 1) => {
  try {
    for (const item of orderedItems) {
      await InventoryItem.findOneAndUpdate(
        { name: item.char },  
        { $inc: { quantityBooked: quantity } },
        { new: true }
      );
    }
    console.log(`✅ Inventory items reserved for order (quantity: ${quantity})`);
  } catch (error) {
    console.error("❌ Error reserving inventory:", error);
    throw error;
  }
};

const releaseInventoryItems = async (orderedItems, quantity = 1) => {
  try {
    for (const item of orderedItems) {
      const result = await InventoryItem.findOneAndUpdate(
        { name: item.char },
        [
          {
            $set: {
              quantityBooked: {
                $max: [0, { $subtract: ["$quantityBooked", quantity] }]
              }
            }
          }
        ],
        { new: true }
      );
      
      if (result && result.quantityBooked < 0) {
        console.error(`❌ CRITICAL: quantityBooked went negative for ${item.char}. Value: ${result.quantityBooked}`);
      }
    }
    console.log(`✅ Inventory items released (quantity: ${quantity})`);
  } catch (error) {
    console.error("❌ Error releasing inventory:", error);
    throw error;
  }
};

/**
 * When true, pickup / close must NOT call releaseInventoryItems again for this rental:
 * the scheduled auto pickup-day job already released ghost bookings once.
 * Admin re-reserve clears autoPickupReleaseApplied so a normal release runs again.
 */
const shouldSkipInventoryReleaseAfterAutoPickupDay = (order) =>
  order.orderType === "Rental" && order.autoPickupReleaseApplied === true;

module.exports = {
  validateInventoryAvailability,
  calculateOrderTotal,
  getRentalSurchargeSettings,
  reserveInventoryItems,
  releaseInventoryItems,
  shouldSkipInventoryReleaseAfterAutoPickupDay,
};