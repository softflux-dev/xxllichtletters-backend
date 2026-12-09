const { successHelper, errorHelper } = require("../utilities/helpers");
const { fetchGoogleReviews, findPlaceIdByAddress } = require("../utilities/googleReviews");

const getGoogleReviews = async (req, res) => {
  try {
    const reviewsData = await fetchGoogleReviews();

    if (!reviewsData) {
      return errorHelper(
        res,
        null,
        "Kon Google reviews niet ophalen. Controleer of GOOGLE_PLACE_ID en GOOGLE_MAPS_API_KEY correct zijn ingesteld.",
        500
      );
    }

    return successHelper(
      res,
      reviewsData,
      "Google reviews succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get Google Reviews Error:", error);
    return errorHelper(
      res,
      error,
      "Google reviews ophalen mislukt",
      500
    );
  }
};

const searchPlaceId = async (req, res) => {
  try {
    const { address } = req.query;

    if (!address) {
      return errorHelper(
        res,
        null,
        "Adres is vereist. Gebruik: /api/search-place-id?address=YOUR_ADDRESS",
        400
      );
    }

    const candidates = await findPlaceIdByAddress(address);

    if (!candidates || candidates.length === 0) {
      return errorHelper(
        res,
        null,
        "Geen plaatsen gevonden voor dit adres",
        404
      );
    }

    return successHelper(
      res,
      {
        candidates: candidates,
        message: candidates.length === 1 
          ? "Gebruik de Place ID hierboven in uw .env bestand als GOOGLE_PLACE_ID"
          : "Meerdere resultaten gevonden. Kies de juiste Place ID voor uw bedrijf."
      },
      "Plaatsen gevonden",
      200
    );
  } catch (error) {
    console.error("Search Place ID Error:", error);
    return errorHelper(
      res,
      error,
      "Zoeken naar plaats ID mislukt",
      500
    );
  }
};

module.exports = {
  getGoogleReviews,
  searchPlaceId,
};

