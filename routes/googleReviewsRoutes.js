const express = require("express");
const router = express.Router();
const { getGoogleReviews, searchPlaceId } = require("../controllers/googleReviewsController");

router.get("/google-reviews", getGoogleReviews);
router.get("/search-place-id", searchPlaceId);

module.exports = router;

