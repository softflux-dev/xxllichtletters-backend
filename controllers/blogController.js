const mongoose = require("mongoose");
const Blog = require("../models/blog");
const { successHelper, errorHelper } = require("../utilities/helpers");

const createBlog = async (req, res) => {
  try {
    const {
      slug,
      image,
      title,
      description,
      metaTitle,
      metaDescription,
      keywords,
    } = req.body;

    // Add slug to required fields validation
    if (!slug || !image || !title || !description) {
      return errorHelper(
        res,
        null,
        "Alle velden (slug, image, title, description) zijn verplicht",
        400
      );
    }

    const blog = new Blog({
      slug,
      image,
      title,
      description,
      metaTitle: metaTitle || "",
      metaDescription: metaDescription || "",
      keywords: keywords || "",
    });

    const savedBlog = await blog.save();
    return successHelper(res, savedBlog, "Blog succesvol aangemaakt", 201);
  } catch (error) {
    console.error("Create Blog Error:", error);
    
   if (error.code === 11000) {
      const field = Object.keys(error.keyPattern)[0];
      const value = error.keyValue[field];
      return errorHelper(
        res,
        null,
        `De ${field} '${value}' is al in gebruik. Kies alstublieft een unieke ${field}.`,
        409
      );
    }
    
    return errorHelper(res, error, "Blog aanmaken mislukt", 500);
  }
};

const getAllBlogs = async (req, res) => {
  console.log("\n🔍 ===== GET ALL BLOGS DEBUG START =====");
  console.log("📥 Request Query Params:", JSON.stringify(req.query, null, 2));
  
  try {
    const { search, createdAt, dateFrom, dateTo, page = 1, limit = 10 } = req.query;
    
    console.log("📊 Extracted Parameters:");
    console.log("  - search:", search);
    console.log("  - createdAt:", createdAt);
    console.log("  - dateFrom:", dateFrom);
    console.log("  - dateTo:", dateTo);
    console.log("  - page:", page);
    console.log("  - limit:", limit);

    const filter = {};
    console.log("\n🔧 Building Filter...");

    if (search) {
      console.log("🔍 Processing search term:", search);
      const searchDate = new Date(search);
      const isDate = !isNaN(searchDate.getTime());
      console.log("  - Is valid date?", isDate);

      const searchConditions = [
        { title: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { metaTitle: { $regex: search, $options: "i" } },
        { metaDescription: { $regex: search, $options: "i" } },
        { keywords: { $regex: search, $options: "i" } },
      ];

      if (isDate) {
        const startOfDay = new Date(searchDate);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(searchDate);
        endOfDay.setHours(23, 59, 59, 999);

        console.log("  - Date range:", {
          start: startOfDay.toISOString(),
          end: endOfDay.toISOString()
        });

        searchConditions.push({
          createdAt: {
            $gte: startOfDay,
            $lte: endOfDay,
          },
        });
      }

      filter.$or = searchConditions;
      console.log("  - Search conditions count:", searchConditions.length);
    }

    if (createdAt) {
      console.log("📅 Processing createdAt filter:", createdAt);
      const createdAtDate = new Date(createdAt);
      if (!isNaN(createdAtDate.getTime())) {
        const startOfDay = new Date(createdAtDate);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(createdAtDate);
        endOfDay.setHours(23, 59, 59, 999);

        filter.createdAt = {
          $gte: startOfDay,
          $lte: endOfDay,
        };
        console.log("  - CreatedAt range:", {
          start: startOfDay.toISOString(),
          end: endOfDay.toISOString()
        });
      } else {
        console.log("  ⚠️ Invalid createdAt date format");
      }
    }

    if (!createdAt && (dateFrom || dateTo)) {
      console.log("📅 Processing date range filter");
      filter.createdAt = {};
      
      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        if (!isNaN(fromDate.getTime())) {
          fromDate.setHours(0, 0, 0, 0);
          filter.createdAt.$gte = fromDate;
          console.log("  - From date:", fromDate.toISOString());
        } else {
          console.log("  ⚠️ Invalid dateFrom format");
        }
      }
      
      if (dateTo) {
        const endDate = new Date(dateTo);
        if (!isNaN(endDate.getTime())) {
          endDate.setHours(23, 59, 59, 999);
          filter.createdAt.$lte = endDate;
          console.log("  - To date:", endDate.toISOString());
        } else {
          console.log("  ⚠️ Invalid dateTo format");
        }
      }
    }

    console.log("\n📋 Final Filter Object:", JSON.stringify(filter, null, 2));

    const skip = (Number(page) - 1) * Number(limit);
    console.log("\n📄 Pagination:");
    console.log("  - Page:", Number(page));
    console.log("  - Limit:", Number(limit));
    console.log("  - Skip:", skip);

    console.log("\n🗄️ Executing Database Query...");
    const queryStartTime = Date.now();

    const [blogs, total] = await Promise.all([
      Blog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Blog.countDocuments(filter),
    ]);

    const queryDuration = Date.now() - queryStartTime;
    console.log(`✅ Query completed in ${queryDuration}ms`);
    console.log("  - Blogs found:", blogs.length);
    console.log("  - Total count:", total);

    const response = {
      blogs,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit)),
      },
    };

    console.log("\n📊 Response Summary:");
    console.log("  - Total blogs:", total);
    console.log("  - Current page:", Number(page));
    console.log("  - Total pages:", Math.ceil(total / Number(limit)));
    console.log("  - Blogs in response:", blogs.length);

    console.log("🔍 ===== GET ALL BLOGS DEBUG END =====\n");

    return successHelper(
      res,
      response,
      "Blogs succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("\n❌ ===== GET ALL BLOGS ERROR =====");
    console.error("Error Name:", error.name);
    console.error("Error Message:", error.message);
    console.error("Error Stack:", error.stack);
    
    if (error.name === 'CastError') {
      console.error("🔴 CastError Details:");
      console.error("  - Kind:", error.kind);
      console.error("  - Value:", error.value);
      console.error("  - Path:", error.path);
    }
    
    console.error("===== ERROR END =====\n");
    return errorHelper(res, error, "Blogs ophalen mislukt", 500);
  }
};

/**
 * Get all blogs without pagination.
 * Use when the client needs the full list (e.g. sitemap, admin dropdown, static export).
 * Response: { data: blogs[], status, message }.
 */
const getAllBlogsUnpaginated = async (req, res) => {
  try {
    const blogs = await Blog.find({}).sort({ createdAt: -1 }).lean();
    return successHelper(res, blogs, "Blogs succesvol opgehaald (zonder paginatie)", 200);
  } catch (error) {
    console.error("Get All Blogs Unpaginated Error:", error);
    return errorHelper(res, error, "Blogs ophalen mislukt", 500);
  }
};

const getBlogBySlug = async (req, res) => {
  console.log("\n🔍 GET BLOG BY SLUG - Slug:", req.params.slug);
  try {
    const { slug } = req.params;

    if (!slug) {
      return errorHelper(res, null, "Slug parameter is vereist", 400);
    }

    const blog = await Blog.findOne({ slug });

    if (!blog) {
      console.log("❌ Blog not found for slug:", slug);
      return errorHelper(res, null, "Blog niet gevonden", 404);
    }

    console.log("✅ Blog found:", blog._id);
    return successHelper(res, blog, "Blog succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get Blog By Slug Error:", error);
    return errorHelper(res, error, "Blog ophalen mislukt", 500);
  }
};

const getBlogById = async (req, res) => {
  console.log("\n🔍 GET BLOG BY ID - ID:", req.params.id);
  try {
    const { id } = req.params;

    let blog;

    if (mongoose.Types.ObjectId.isValid(id) && id.length === 24) {
      blog = await Blog.findById(id);
    } else {
      blog = await Blog.findOne({ slug: id });
    }

    if (!blog) {
      console.log("❌ Blog not found for ID:", id);
      return errorHelper(res, null, "Blog niet gevonden", 404);
    }

    console.log("✅ Blog found:", blog._id);
    return successHelper(res, blog, "Blog succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get Blog By ID Error:", error);
    return errorHelper(res, error, "Blog ophalen mislukt", 500);
  }
};

const updateBlog = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      slug,
      image,
      title,
      description,
      metaTitle,
      metaDescription,
      keywords,
    } = req.body;

    const blog = await Blog.findById(id);

    if (!blog) {
      return errorHelper(res, null, "Blog niet gevonden", 404);
    }

    if (slug !== undefined) blog.slug = slug;
    if (image !== undefined) blog.image = image;
    if (title !== undefined) blog.title = title;
    if (description !== undefined) blog.description = description;
    if (metaTitle !== undefined) blog.metaTitle = metaTitle;
    if (metaDescription !== undefined) blog.metaDescription = metaDescription;
    if (keywords !== undefined) blog.keywords = keywords;

    const updatedBlog = await blog.save();
    return successHelper(res, updatedBlog, "Blog succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Update Blog Error:", error);
    
    // Handle duplicate slug error
    if (error.code === 11000 && error.keyPattern?.slug) {
      return errorHelper(res, error, "Deze slug bestaat al. Kies een andere slug.", 400);
    }
    
    return errorHelper(res, error, "Blog bijwerken mislukt", 500);
  }
};

const deleteBlog = async (req, res) => {
  try {
    const { id } = req.params;

    const blog = await Blog.findByIdAndDelete(id);

    if (!blog) {
      return errorHelper(res, null, "Blog niet gevonden", 404);
    }

    return successHelper(res, null, "Blog succesvol verwijderd", 200);
  } catch (error) {
    console.error("Delete Blog Error:", error);
    return errorHelper(res, error, "Blog verwijderen mislukt", 500);
  }
};

module.exports = {
  createBlog,
  getAllBlogs,
  getAllBlogsUnpaginated,
  getBlogBySlug,
  getBlogById,
  updateBlog,
  deleteBlog,
};