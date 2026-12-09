const TransportSettings = require("../models/transportSettings");
const { successHelper, errorHelper } = require("../utilities/helpers");
const {
  calculatePostNLCost,
  calculateOnDeliveryCost,
  calculateOnDeliveryCostByCoordinates,
  getAvailableTransportOptions,
  updateTransportSettings,
} = require("../utilities/deliveryCalculation");

const getTransportSettings = async (req, res) => {
  try {
    const settings = await TransportSettings.findOne({ isActive: true });
    if (!settings) {
      return errorHelper(res, null, "Transportinstellingen niet gevonden", 404);
    }
    return successHelper(res, settings, "Transportinstellingen opgehaald", 200);
  } catch (error) {
    console.error("❌ Error fetching transport settings:", error);
    return errorHelper(res, error, "Transportinstellingen ophalen mislukt", 500);
  }
};

const updateSaleTransportCharges = async (req, res) => {
  const { deliveryCharges } = req.body;
  console.log(deliveryCharges, "DELIVERY CHARGES");
  if (deliveryCharges === undefined || deliveryCharges === null) {
    return errorHelper(res, null, "Bezorgkosten zijn vereist", 400);
  }
  if (typeof deliveryCharges !== "number" || deliveryCharges < 0) {
    return errorHelper(res, null, "Bezorgkosten moeten een geldig positief getal zijn", 400);
  }
  try {
    let settings = await TransportSettings.findOne({ isActive: true });
    
    if (!settings) {
      settings = await TransportSettings.create({
        deliveryCharges: deliveryCharges,
        isActive: true,
      });
    } else {
      settings.deliveryCharges = deliveryCharges;
      await settings.save();
    }
    
    return successHelper(res, settings, "Bezorgkosten succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Error updating delivery charges:", error);
    return errorHelper(res, error, "Bezorgkosten bijwerken mislukt", 500);
  }
};

const getAvailableOptions = async (req, res) => {
  try {
    const options = await getAvailableTransportOptions();
    return successHelper(res, options, "Beschikbare transportopties", 200);
  } catch (error) {
    console.error("❌ Error fetching available options:", error);
    return errorHelper(res, error, "Beschikbare opties ophalen mislukt", 500);
  }
};

const updateSettings = async (req, res) => {
  try {
    const updateData = req.body;

    const structuredUpdate = {};

    if (updateData.postNL) {
      structuredUpdate.postNL = {
        costPerBox: updateData.postNL.costPerBox,
        itemsPerBox: updateData.postNL.itemsPerBox,
        vat: updateData.postNL.vat,
        enabled: updateData.postNL.enabled,
      };
    }

    if (updateData.onDelivery) {
      structuredUpdate.onDelivery = {
        costPerKilometer: updateData.onDelivery.costPerKilometer,
        staticCost: updateData.onDelivery.staticCost,
        vat: updateData.onDelivery.vat,
        googleMapsApiKey: updateData.onDelivery.googleMapsApiKey,
        enabled: updateData.onDelivery.enabled,
      };
    }

    if (updateData.rentalSurcharge) {
      structuredUpdate.rentalSurcharge = {
        applySurchargeAfterDays: updateData.rentalSurcharge.applySurchargeAfterDays,
        surchargePercentage: updateData.rentalSurcharge.surchargePercentage,
      };
    }

    if (updateData.deliveryCharges !== undefined) {
      structuredUpdate.deliveryCharges = updateData.deliveryCharges;
    }

    if (updateData.warehouseLocation) {
      structuredUpdate.warehouseLocation = updateData.warehouseLocation;
    }

    if (updateData.estimatedDeliveryDays) {
      structuredUpdate.estimatedDeliveryDays = updateData.estimatedDeliveryDays;
    }

    const updated = await updateTransportSettings(structuredUpdate);

    return successHelper(
      res,
      updated,
      "Transportinstellingen succesvol bijgewerkt",
      200
    );
  } catch (error) {
    console.error("❌ Error updating transport settings:", error);
    return errorHelper(res, error, "Transportinstellingen bijwerken mislukt", 500);
  }
};

const estimatePostNLCost = async (req, res) => {
  try {
    const { totalItems } = req.body;

    if (!totalItems || totalItems < 1) {
      return errorHelper(res, null, "Geldig totaal aantal items vereist", 400);
    }

    const cost = await calculatePostNLCost(totalItems);

    return successHelper(res, cost, "PostNL kosten geschat", 200);
  } catch (error) {
    console.error("❌ Error estimating PostNL cost:", error);
    return errorHelper(res, error, "PostNL kosten schatten mislukt", 500);
  }
};

const estimateOnDeliveryCost = async (req, res) => {
  try {
    const { warehouseLat, warehouseLon, deliveryLat, deliveryLon, orderType } = req.body;

    if (
      warehouseLat === undefined ||
      warehouseLon === undefined ||
      deliveryLat === undefined ||
      deliveryLon === undefined
    ) {
      return errorHelper(
        res,
        null,
        "Magazijn- en bezorgcoördinaten vereist",
        400
      );
    }

    const cost = await calculateOnDeliveryCost(
      warehouseLat,
      warehouseLon,
      deliveryLat,
      deliveryLon,
      orderType || null
    );

    return successHelper(res, cost, "OnDelivery kosten geschat", 200);
  } catch (error) {
    console.error("❌ Error estimating OnDelivery cost:", error);
    return errorHelper(res, error, "OnDelivery kosten schatten mislukt", 500);
  }
};

const estimateOnDeliveryCostByCoordinates = async (req, res) => {
  try {
    const { lat, long, orderType } = req.body;

    if (!lat || !long) {
      return errorHelper(
        res,
        null,
        "Bezorgcoördinaten (lat, long) zijn vereist",
        400
      );
    }

    const cost = await calculateOnDeliveryCostByCoordinates(lat, long, orderType || null);

    return successHelper(res, cost, "OnDelivery kosten geschat", 200);
  } catch (error) {
    console.error("❌ Error estimating OnDelivery cost:", error);
    return errorHelper(
      res,
      error,
      error.message || "OnDelivery kosten schatten mislukt",
      500
    );
  }
};

const initializeDefaultSettings = async (req, res) => {
  try {
    const existingSettings = await TransportSettings.findOne({ isActive: true });

    if (existingSettings) {
      return errorHelper(res, null, "Instellingen zijn al geïnitialiseerd", 400);
    }

    const defaultSettings = await TransportSettings.create({
      postNL: {
        costPerBox: 30,
        itemsPerBox: 3,
        vat: 21,
        enabled: true,
      },
      onDelivery: {
        costPerKilometer: 1.5,
        staticCost: 20,
        vat: 21,
        googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || "",
        enabled: true,
      },
      warehouseLocation: {
        lat: 52.370216,
        long: 4.895168,
        address: "Amsterdam, Netherlands",
      },
      estimatedDeliveryDays: {
        minDays: 2,
        maxDays: 5,
      },
      deliveryCharges: 0,
      isActive: true,
    });

    return successHelper(
      res,
      defaultSettings,
      "Standaard transportinstellingen geïnitialiseerd",
      201
    );
  } catch (error) {
    console.error("❌ Error initializing default settings:", error);
    return errorHelper(res, error, "Instellingen initialiseren mislukt", 500);
  }
};

module.exports = {
  getTransportSettings,
  updateSaleTransportCharges,
  getAvailableOptions,
  updateSettings,
  estimatePostNLCost,
  estimateOnDeliveryCost,
  estimateOnDeliveryCostByCoordinates,
  initializeDefaultSettings,
};
