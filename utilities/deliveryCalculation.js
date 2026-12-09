const TransportSettings = require("../models/transportSettings");
const axios = require("axios");

const getGoogleMapsApiKey = () => {
  return process.env.GOOGLE_MAPS_API_KEY;
};

const geocodeAddress = async (address) => {
  try {
    const apiKey = getGoogleMapsApiKey();
    if (!apiKey) {
      throw new Error("Google Maps API key not configured");
    }

    const url = `https://maps.googleapis.com/maps/api/geocode/json`;
    const response = await axios.get(url, {
      params: {
        address: address,
        key: apiKey,
      },
    });

    if (response.data.status === "OK" && response.data.results.length > 0) {
      const location = response.data.results[0].geometry.location;
      return {
        lat: location.lat,
        lng: location.lng,
        formattedAddress: response.data.results[0].formatted_address,
      };
    } else {
      throw new Error(`Geocoding failed: ${response.data.status}`);
    }
  } catch (error) {
    console.error("❌ Error geocoding address:", error.message);
    throw error;
  }
};

// Fallback to Distance Matrix API for long international routes
const getDistanceFromDistanceMatrix = async (lat1, lon1, lat2, lon2) => {
  try {
    const apiKey = getGoogleMapsApiKey();
    if (!apiKey) {
      throw new Error("Google Maps API key not configured");
    }

    const url = "https://maps.googleapis.com/maps/api/distancematrix/json";
    const response = await axios.get(url, {
      params: {
        origins: `${lat1},${lon1}`,
        destinations: `${lat2},${lon2}`,
        key: apiKey,
        units: "metric",
        mode: "driving",
      },
    });

    if (response.data.status === "OK" && response.data.rows && response.data.rows[0]) {
      const element = response.data.rows[0].elements[0];
      if (element.status === "OK") {
        const distanceKm = element.distance.value / 1000; // Convert meters to km
        const durationMinutes = Math.round(element.duration.value / 60); // Convert seconds to minutes
        
        console.log(`✅ Distance calculated via Distance Matrix: ${distanceKm} km, ${durationMinutes} min`);
        return {
          distanceKm: Math.round(distanceKm * 100) / 100,
          durationMinutes,
        };
      } else {
        throw new Error(`Distance Matrix API error: ${element.status}`);
      }
    } else {
      throw new Error(`Distance Matrix API error: ${response.data.status}`);
    }
  } catch (error) {
    console.error("❌ Error with Distance Matrix API:", error.message);
    throw error;
  }
};

const getDistanceFromGoogleMaps = async (lat1, lon1, lat2, lon2) => {
  try {
    const apiKey = getGoogleMapsApiKey();
    if (!apiKey) {
      throw new Error("Google Maps API key not configured");
    }

    const url = "https://routes.googleapis.com/directions/v2:computeRoutes";

    const body = {
      origin: {
        location: {
          latLng: {
            latitude: lat1,
            longitude: lon1,
          },
        },
      },
      destination: {
        location: {
          latLng: {
            latitude: lat2,
            longitude: lon2,
          },
        },
      },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
      computeAlternativeRoutes: false,
      routeModifiers: {
        avoidTolls: false,
        avoidHighways: false,
        avoidFerries: false,
      },
      languageCode: "en-US",
      units: "METRIC",
    };

    console.log(`🔄 Calling Google Routes API v2: ${url}`);
    console.log(`📍 From: ${lat1}, ${lon1}`);
    console.log(`📍 To: ${lat2}, ${lon2}`);
    
    const response = await axios.post(url, body, {
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
    });

    console.log("📦 Full API Response:", JSON.stringify(response.data, null, 2));

    // Check if response is empty or has errors
    if (!response.data || Object.keys(response.data).length === 0) {
      console.warn("⚠️ Empty response from Routes API v2, falling back to Distance Matrix API");
      return await getDistanceFromDistanceMatrix(lat1, lon1, lat2, lon2);
    }

    // Check for error in response
    if (response.data.error) {
      console.warn("⚠️ Routes API v2 error, falling back to Distance Matrix API:", response.data.error.message);
      return await getDistanceFromDistanceMatrix(lat1, lon1, lat2, lon2);
    }

    if (!response.data.routes || response.data.routes.length === 0) {
      console.warn("⚠️ No routes in Routes API v2 response, falling back to Distance Matrix API");
      return await getDistanceFromDistanceMatrix(lat1, lon1, lat2, lon2);
    }

    const route = response.data.routes[0];

    if (lat1 === lat2 && lon1 === lon2) {
      console.log("⚠️ Origin and destination are the same, returning zero distance");
      return {
        distanceKm: 0,
        durationMinutes: 0,
      };
    }

    if (!route.distanceMeters && route.distanceMeters !== 0) {
      console.warn("⚠️ Missing distanceMeters in Routes API v2, falling back to Distance Matrix API");
      return await getDistanceFromDistanceMatrix(lat1, lon1, lat2, lon2);
    }

    const distanceKm = Math.round((route.distanceMeters / 1000) * 100) / 100;
    
    let durationMinutes = 0;
    if (route.duration) {
      const durationSeconds = parseFloat(route.duration.replace("s", ""));
      durationMinutes = Math.round(durationSeconds / 60);
    }

    console.log(`✅ Distance calculated via Routes API v2: ${distanceKm} km, ${durationMinutes} min`);

    return {
      distanceKm,
      durationMinutes,
    };
  } catch (error) {
    console.error("❌ Error with Routes API v2:", error.response?.data || error.message);
    console.log("🔄 Falling back to Distance Matrix API...");
    
    // Fallback to Distance Matrix API
    try {
      return await getDistanceFromDistanceMatrix(lat1, lon1, lat2, lon2);
    } catch (fallbackError) {
      console.error("❌ Both APIs failed:", fallbackError.message);
      const errorMessage = error.response?.data?.error?.message || error.response?.data?.message || error.message;
      throw new Error(`Failed to calculate distance: ${errorMessage}`);
    }
  }
};

const calculatePostNLCost = async (totalItems) => {
  try {
    const settings = await TransportSettings.findOne({ isActive: true });
    if (!settings?.postNL?.enabled) {
      throw new Error("PostNL delivery not available");
    }

    const itemsPerBox = settings.postNL.itemsPerBox || 3;
    const costPerBox = settings.postNL.costPerBox || 30;
    const vatRate = (settings.postNL.vat || 21) / 100;

    const numberOfBoxes = Math.ceil(totalItems / itemsPerBox);
    const baseCost = numberOfBoxes * costPerBox;
    const vat = Math.round(baseCost * vatRate * 100) / 100;
    const totalCost = Math.round((baseCost + vat) * 100) / 100;

    return {
      deliveryType: "PostNL",
      numberOfBoxes,
      costPerBox,
      baseCost,
      vat: vat.toFixed(2),
      totalCost: totalCost.toFixed(2),
      currency: "EUR",
      estimatedDays: settings.estimatedDeliveryDays?.maxDays || 5,
    };
  } catch (error) {
    console.error("❌ Error calculating PostNL cost:", error.message);
    throw error;
  }
};

const calculateOnDeliveryCost = async (warehouseLat, warehouseLon, deliveryLat, deliveryLon, orderType = null) => {
  try {
    console.log(`\n🚚 ========== TRANSPORT COST CALCULATION START ==========`);
    console.log(`📦 Order Type: ${orderType}`);
    console.log(`📍 Warehouse: ${warehouseLat}, ${warehouseLon}`);
    console.log(`📍 Delivery: ${deliveryLat}, ${deliveryLon}`);
    
    const settings = await TransportSettings.findOne({ isActive: true });
    if (!settings?.onDelivery?.enabled) {
      throw new Error("OnDelivery service not available");
    }

    const costPerKm = settings.onDelivery.costPerKilometer || 1.5;
    const vatRate = (settings.onDelivery.vat || 21) / 100;

    console.log(`💰 Settings: €${costPerKm}/km, VAT: ${(vatRate * 100).toFixed(0)}%`);

    const distanceData = await getDistanceFromGoogleMaps(warehouseLat, warehouseLon, deliveryLat, deliveryLon);
    const oneWayDistance = distanceData.distanceKm;
    
    console.log(`\n📏 Distance Calculation:`);
    console.log(`   - One-way distance: ${oneWayDistance} km`);

    let finalDistance = oneWayDistance;
    
    if (orderType === "Rental") {
      finalDistance = oneWayDistance * 2;
      console.log(`   - 🔄 RENTAL ORDER: Applying round trip multiplier`);
      console.log(`   - Round trip distance: ${oneWayDistance} km × 2 = ${finalDistance} km`);
    } else {
      console.log(`   - 📦 SALE ORDER: One-way distance only`);
      console.log(`   - Final distance: ${finalDistance} km`);
    }

    const baseCost = Math.round(finalDistance * costPerKm * 100) / 100;
    const vat = Math.round(baseCost * vatRate * 100) / 100;
    const totalCost = Math.round((baseCost + vat) * 100) / 100;

    console.log(`\n💰 Cost Breakdown:`);
    console.log(`   - Distance: ${finalDistance} km`);
    console.log(`   - Rate: €${costPerKm}/km`);
    console.log(`   - Base cost: €${baseCost} (${finalDistance} × ${costPerKm})`);
    console.log(`   - VAT (${(vatRate * 100).toFixed(0)}%): €${vat}`);
    console.log(`   - TOTAL: €${totalCost}`);
    console.log(`========== TRANSPORT COST CALCULATION END ==========\n`);

    return {
      deliveryType: "OnDelivery",
      distance: finalDistance.toFixed(2),
      oneWayDistance: oneWayDistance.toFixed(2),
      isRoundTrip: orderType === "Rental",
      durationMinutes: distanceData.durationMinutes,
      costPerKm,
      baseCost: baseCost.toFixed(2),
      vat: vat.toFixed(2),
      totalCost: totalCost.toFixed(2),
      currency: "EUR",
      estimatedDays: settings.estimatedDeliveryDays?.maxDays || 5,
    };
  } catch (error) {
    console.error("❌ Error calculating OnDelivery cost:", error.message);
    throw error;
  }
};

const calculateOnDeliveryCostByCoordinates = async (deliveryLat, deliveryLong, orderType = null) => {
  try {
    console.log(`\n🚚 ========== COORDINATE-BASED TRANSPORT CALCULATION ==========`);
    console.log(`📦 Order Type: ${orderType}`);
    console.log(`📍 Delivery Coordinates: ${deliveryLat}, ${deliveryLong}`);
    
    const settings = await TransportSettings.findOne({ isActive: true });
    if (!settings?.onDelivery?.enabled) {
      throw new Error("OnDelivery service not available");
    }

    const warehouseLat = settings.warehouseLocation?.lat;
    const warehouseLon = settings.warehouseLocation?.long;

    if (!warehouseLat || !warehouseLon) {
      throw new Error("Warehouse location not configured in transport settings");
    }

    console.log(`📍 Warehouse Coordinates: ${warehouseLat}, ${warehouseLon}`);

    if (!deliveryLat || !deliveryLong) {
      throw new Error("Delivery coordinates (lat, long) are required");
    }

    const costPerKm = settings.onDelivery.costPerKilometer || 1.5;
    const vatRate = (settings.onDelivery.vat || 21) / 100;

    console.log(`💰 Settings: €${costPerKm}/km, VAT: ${(vatRate * 100).toFixed(0)}%`);

    const distanceData = await getDistanceFromGoogleMaps(
      warehouseLat, 
      warehouseLon, 
      deliveryLat, 
      deliveryLong
    );
    
    const oneWayDistance = distanceData.distanceKm;

    console.log(`\n📏 Distance Calculation:`);
    console.log(`   - One-way distance from Google Maps: ${oneWayDistance} km`);

    // Validate that we got a valid distance
    if (oneWayDistance === undefined || oneWayDistance === null || isNaN(oneWayDistance)) {
      throw new Error("Invalid distance returned from Google Maps API");
    }

    let finalDistance = oneWayDistance;

    if (orderType === "Rental") {
      finalDistance = oneWayDistance * 2;
      console.log(`   - 🔄 RENTAL ORDER: Applying round trip multiplier`);
      console.log(`   - Delivery trip: ${oneWayDistance} km (warehouse → customer)`);
      console.log(`   - Pickup trip: ${oneWayDistance} km (customer → warehouse)`);
      console.log(`   - Round trip total: ${oneWayDistance} km × 2 = ${finalDistance} km`);
    } else {
      console.log(`   - 📦 SALE ORDER: One-way delivery only`);
      console.log(`   - Final distance: ${finalDistance} km`);
    }

    const baseCost = Math.round(finalDistance * costPerKm * 100) / 100;
    const vat = Math.round(baseCost * vatRate * 100) / 100;
    const totalCost = Math.round((baseCost + vat) * 100) / 100;

    console.log(`\n💰 Cost Breakdown:`);
    console.log(`   - Distance used: ${finalDistance} km`);
    console.log(`   - Rate: €${costPerKm}/km`);
    console.log(`   - Calculation: ${finalDistance} km × €${costPerKm}/km = €${baseCost}`);
    console.log(`   - Base cost (excl. VAT): €${baseCost}`);
    console.log(`   - VAT (${(vatRate * 100).toFixed(0)}%): €${vat}`);
    console.log(`   - TOTAL (incl. VAT): €${totalCost}`);
    console.log(`========== CALCULATION END ==========\n`);

    return {
      deliveryType: "OnDelivery",
      distance: finalDistance.toFixed(2),
      oneWayDistance: oneWayDistance.toFixed(2),
      isRoundTrip: orderType === "Rental",
      durationMinutes: distanceData.durationMinutes,
      costPerKm,
      baseCost: baseCost.toFixed(2),
      vat: vat.toFixed(2),
      totalCost: totalCost.toFixed(2),
      currency: "EUR",
      estimatedDays: settings.estimatedDeliveryDays?.maxDays || 5,
      warehouseLocation: {
        lat: warehouseLat,
        lng: warehouseLon,
        address: settings.warehouseLocation?.address,
      },
      deliveryLocation: {
        lat: deliveryLat,
        lng: deliveryLong,
      },
    };
  } catch (error) {
    console.error("❌ Error calculating OnDelivery cost:", error.message);
    throw error;
  }
};

const getAvailableTransportOptions = async () => {
  try {
    const settings = await TransportSettings.findOne({ isActive: true });
    if (!settings) {
      return [];
    }

    const options = [];

    if (settings.postNL?.enabled) {
      options.push({
        id: settings._id,
        deliveryType: "PostNL",
        isActive: settings.isActive,
        details: {
          costPerBox: settings.postNL.costPerBox,
          itemsPerBox: settings.postNL.itemsPerBox,
          vat: settings.postNL.vat,
          estimatedDays: settings.estimatedDeliveryDays?.maxDays,
        },
      });
    }

    if (settings.onDelivery?.enabled) {
      options.push({
        id: settings._id,
        deliveryType: "OnDelivery",
        isActive: settings.isActive,
        details: {
          costPerKilometer: settings.onDelivery.costPerKilometer,
          vat: settings.onDelivery.vat,
          estimatedDays: settings.estimatedDeliveryDays?.maxDays,
        },
      });
    }

    return options;
  } catch (error) {
    console.error("❌ Error getting transport options:", error.message);
    throw error;
  }
};

const updateTransportSettings = async (updateData) => {
  try {
    let settings = await TransportSettings.findOne({ isActive: true });

    if (!settings) {
      settings = new TransportSettings({ isActive: true });
    }

    if (updateData.postNL) {
      settings.postNL = { ...settings.postNL, ...updateData.postNL };
    }

    if (updateData.onDelivery) {
      settings.onDelivery = { ...settings.onDelivery, ...updateData.onDelivery };
    }

    if (updateData.warehouseLocation) {
      settings.warehouseLocation = updateData.warehouseLocation;
    }
    
    if (updateData.estimatedDeliveryDays) {
      settings.estimatedDeliveryDays = updateData.estimatedDeliveryDays;
    }
    
    if (updateData.deliveryCharges !== undefined) {
      settings.deliveryCharges = updateData.deliveryCharges;
    }
    
    if (updateData.rentalSurcharge) {
      settings.rentalSurcharge = { ...settings.rentalSurcharge, ...updateData.rentalSurcharge };
    }
    
    if (updateData.notes !== undefined) {
      settings.notes = updateData.notes;
    }

    await settings.save();
    console.log("✅ Transport settings updated");

    return settings;
  } catch (error) {
    console.error("❌ Error updating transport settings:", error.message);
    throw error;
  }
};

module.exports = {
  getDistanceFromGoogleMaps,
  geocodeAddress,
  calculatePostNLCost,
  calculateOnDeliveryCost,
  calculateOnDeliveryCostByCoordinates,
  getAvailableTransportOptions,
  updateTransportSettings,
};