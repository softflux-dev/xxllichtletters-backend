const axios = require("axios");

const sortReviewsNewest = (reviews, limit = 5) =>
  [...reviews]
    .sort((a, b) => (b.time || 0) - (a.time || 0))
    .slice(0, limit);

const fetchGoogleReviews = async () => {
  const url = "https://maps.googleapis.com/maps/api/place/details/json";

  if (!process.env.GOOGLE_PLACE_ID || !process.env.GOOGLE_MAPS_API_KEY) {
    console.error("❌ Missing GOOGLE_PLACE_ID or GOOGLE_MAPS_API_KEY in environment variables");
    return null;
  }

  try {
    console.log("\n" + "=".repeat(80));
    console.log("🔍 STARTING GOOGLE PLACES API REQUEST");
    console.log("=".repeat(80));
    console.log("📍 Place ID:", process.env.GOOGLE_PLACE_ID);
    console.log("🔑 API Key:", process.env.GOOGLE_MAPS_API_KEY ? `${process.env.GOOGLE_MAPS_API_KEY.substring(0, 15)}...` : "NOT SET");
    console.log("🌐 API Endpoint:", url);
    
    const requestedFields = "name,rating,reviews,formatted_address,place_id,user_ratings_total,business_status,types";
    console.log("📋 Requested Fields:", requestedFields);
    
    const requestParams = {
      place_id: process.env.GOOGLE_PLACE_ID,
      fields: requestedFields,
      key: process.env.GOOGLE_MAPS_API_KEY,
      reviews_no_translations: true,
      reviews_sort: "newest",
    };
    
    console.log("📤 Request Parameters:", JSON.stringify(requestParams, null, 2));
    console.log("📤 Full Request URL:", `${url}?place_id=${requestParams.place_id}&fields=${requestParams.fields}&key=${requestParams.key.substring(0, 15)}...`);
    
    const response = await axios.get(url, { params: requestParams });

    console.log("\n" + "-".repeat(80));
    console.log("📥 API RESPONSE RECEIVED");
    console.log("-".repeat(80));
    console.log("✅ Response Status:", response.data?.status);
    console.log("📊 Response Status Code:", response.status);
    console.log("📦 Response Headers:", JSON.stringify(response.headers, null, 2));
    
    if (response.data?.status !== "OK") {
      console.error("\n❌ API ERROR DETECTED:");
      console.error("   Status:", response.data?.status);
      console.error("   Error Message:", response.data?.error_message);
      console.error("   Full Response:", JSON.stringify(response.data, null, 2));
      return null;
    }

    const data = response.data?.result;
    const reviews = sortReviewsNewest(data.reviews || []);
    
    console.log("\n" + "-".repeat(80));
    console.log("📊 RESPONSE DATA ANALYSIS");
    console.log("-".repeat(80));
    console.log("🏢 Name:", data.name);
    console.log("📍 Address:", data.formatted_address || "N/A");
    console.log("🆔 Place ID:", data.place_id || "N/A");
    console.log("⭐ Rating:", data.rating !== undefined ? data.rating : "NOT RETURNED");
    console.log("📈 User Ratings Total:", data.user_ratings_total !== undefined ? data.user_ratings_total : "NOT RETURNED");
    console.log("💬 Reviews Count:", reviews.length);
    console.log("📝 Business Status:", data.business_status || "NOT RETURNED");
    console.log("🏷️  Types:", data.types ? data.types.join(", ") : "NOT RETURNED");
    
    console.log("\n" + "-".repeat(80));
    console.log("🔍 FIELD AVAILABILITY CHECK");
    console.log("-".repeat(80));
    const allFields = Object.keys(data);
    console.log("✅ Fields Returned by API:", allFields);
    console.log("❌ Fields Requested but NOT Returned:");
    const requestedFieldsList = requestedFields.split(",").map(f => f.trim());
    requestedFieldsList.forEach(field => {
      if (!allFields.includes(field)) {
        console.log(`   - ${field} (requested but not returned)`);
      }
    });
    
    console.log("\n" + "-".repeat(80));
    console.log("🔬 DETAILED FIELD ANALYSIS");
    console.log("-".repeat(80));
    allFields.forEach(field => {
      const value = data[field];
      const type = Array.isArray(value) ? "array" : typeof value;
      const preview = type === "array" 
        ? `[${value.length} items]` 
        : type === "object" 
        ? JSON.stringify(value).substring(0, 100) + "..."
        : String(value).substring(0, 100);
      console.log(`   ${field}: ${type} = ${preview}`);
    });
    
    if (reviews.length > 0) {
      console.log("\n" + "-".repeat(80));
      console.log("💬 REVIEWS DATA (newest first, first 2)");
      console.log("-".repeat(80));
      console.log("   Newest review time (unix):", reviews[0].time);
      console.log(JSON.stringify(reviews.slice(0, 2), null, 2));
    }
    
    console.log("\n" + "-".repeat(80));
    console.log("⚠️  DIAGNOSIS");
    console.log("-".repeat(80));
    
    if (!data.rating && !data.user_ratings_total && !data.reviews) {
      console.error("❌ CRITICAL ISSUE: No business data fields returned!");
      console.error("   This Place ID appears to be a RESIDENTIAL ADDRESS, not a BUSINESS.");
      console.error("   Residential addresses don't have ratings, reviews, or business_status.");
      console.error("\n   SOLUTION:");
      console.error("   1. The Place ID 'ChIJ-6eST_FXxkcRma5eYPH_JAg' points to the address, not the business.");
      console.error("   2. You need to find the Place ID for 'XXL Lichtletters' business listing.");
      console.error("   3. Use the search endpoint: GET /api/search-place-id?address=XXL Lichtletters, Tiel");
      console.error("   4. Or search Google Maps for 'XXL Lichtletters' and get the Place ID from the URL.");
    } else if (data.user_ratings_total && data.user_ratings_total > 0 && reviews.length === 0) {
      console.error("⚠️  ISSUE: Business has", data.user_ratings_total, "reviews but API returned 0!");
      console.error("   This usually means API key restrictions.");
    } else if (data.types && !data.types.some(t => t.includes("establishment") || t.includes("point_of_interest"))) {
      console.warn("⚠️  WARNING: Place types don't include 'establishment' or 'point_of_interest'");
      console.warn("   Types found:", data.types.join(", "));
      console.warn("   This might not be a business listing.");
    } else {
      console.log("✅ All requested fields are available.");
    }
    
    console.log("=".repeat(80) + "\n");

    return {
      name: data.name,
      rating: data.rating || null,
      reviews: reviews,
      reviewsSort: "newest",
      reviewsLimit: 5,
      address: data.formatted_address || null,
      placeId: data.place_id || null,
      userRatingsTotal: data.user_ratings_total || null,
      businessStatus: data.business_status || null,
      types: data.types || null,
    };
  } catch (error) {
    console.error("\n" + "=".repeat(80));
    console.error("❌ REQUEST FAILED");
    console.error("=".repeat(80));
    console.error("Error Message:", error.message);
    console.error("Error Stack:", error.stack);
    
    if (error.response) {
      console.error("\n📥 Response Details:");
      console.error("   Status:", error.response.status);
      console.error("   Status Text:", error.response.statusText);
      console.error("   Headers:", JSON.stringify(error.response.headers, null, 2));
      console.error("   Data:", JSON.stringify(error.response.data, null, 2));
    }
    
    if (error.request) {
      console.error("\n📤 Request Details:");
      console.error("   Request made but no response received");
      console.error("   Request Config:", JSON.stringify({
        url: error.config?.url,
        method: error.config?.method,
        params: error.config?.params,
      }, null, 2));
    }
    
    console.error("=".repeat(80) + "\n");
    return null;
  }
};


const findPlaceIdByAddress = async (address) => {
  const url = "https://maps.googleapis.com/maps/api/place/findplacefromtext/json";

  if (!process.env.GOOGLE_MAPS_API_KEY) {
    console.error("❌ Missing GOOGLE_MAPS_API_KEY in environment variables");
    return null;
  }

  try {
    console.log("🔍 Searching for Place ID with address:", address);
    
    const response = await axios.get(url, {
      params: {
        input: address,
        inputtype: "textquery",
        fields: "place_id,name,formatted_address,rating,user_ratings_total",
        key: process.env.GOOGLE_MAPS_API_KEY,
      },
    });

    if (response.data?.status !== "OK" && response.data?.status !== "ZERO_RESULTS") {
      console.error("❌ Google Places API error:", response.data?.status, response.data?.error_message);
      return null;
    }

    const candidates = response.data?.candidates || [];
    
    if (candidates.length === 0) {
      console.warn("⚠️ No places found for address:", address);
      return null;
    }

    console.log(`✅ Found ${candidates.length} candidate(s):`);
    candidates.forEach((candidate, index) => {
      console.log(`   ${index + 1}. ${candidate.name}`);
      console.log(`      Address: ${candidate.formatted_address || "N/A"}`);
      console.log(`      Place ID: ${candidate.place_id}`);
      console.log(`      Rating: ${candidate.rating || "N/A"}`);
      console.log(`      Total Ratings: ${candidate.user_ratings_total || 0}`);
    });

    return candidates;
  } catch (error) {
    console.error("❌ Failed to find Place ID:", error.message);
    if (error.response) {
      console.error("   Response status:", error.response.status);
      console.error("   Response data:", error.response.data);
    }
    return null;
  }
};

module.exports = {
  fetchGoogleReviews,
  findPlaceIdByAddress,
};
