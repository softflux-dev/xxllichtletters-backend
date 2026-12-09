const WebsiteContent = require("../models/websiteContent");
const { successHelper, errorHelper } = require("../utilities/helpers");

const createContent = async (req, res) => {
  try {
    const { title, content, sourceUrl, category, status } = req.body;

    if (!title || !content) {
      return errorHelper(
        res,
        null,
        "Titel en inhoud zijn verplicht",
        400
      );
    }

    const entry = new WebsiteContent({
      title,
      content,
      sourceUrl: sourceUrl || "",
      category: category || "General",
      status: status || "Active",
    });

    const saved = await entry.save();
    return successHelper(res, saved, "Website content succesvol aangemaakt", 201);
  } catch (error) {
    console.error("Create Website Content Error:", error);
    return errorHelper(res, error, "Website content aanmaken mislukt", 500);
  }
};

const getAllContent = async (req, res) => {
  try {
    const { search, category, status, page = 1, limit = 20 } = req.query;

    const filter = {};

    if (category) filter.category = category;
    if (status) filter.status = status;

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: "i" } },
        { content: { $regex: search, $options: "i" } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [entries, total] = await Promise.all([
      WebsiteContent.find(filter)
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      WebsiteContent.countDocuments(filter),
    ]);

    return successHelper(
      res,
      {
        entries,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / Number(limit)),
        },
      },
      "Website content succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get All Website Content Error:", error);
    return errorHelper(res, error, "Website content ophalen mislukt", 500);
  }
};

const getContentById = async (req, res) => {
  try {
    const { id } = req.params;
    const entry = await WebsiteContent.findById(id);

    if (!entry) {
      return errorHelper(res, null, "Website content niet gevonden", 404);
    }

    return successHelper(res, entry, "Website content succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get Website Content By ID Error:", error);
    return errorHelper(res, error, "Website content ophalen mislukt", 500);
  }
};

const updateContent = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, content, sourceUrl, category, status } = req.body;

    const entry = await WebsiteContent.findById(id);

    if (!entry) {
      return errorHelper(res, null, "Website content niet gevonden", 404);
    }

    if (title !== undefined) entry.title = title;
    if (content !== undefined) entry.content = content;
    if (sourceUrl !== undefined) entry.sourceUrl = sourceUrl;
    if (category !== undefined) entry.category = category;
    if (status !== undefined) entry.status = status;

    const updated = await entry.save();
    return successHelper(res, updated, "Website content succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Update Website Content Error:", error);
    return errorHelper(res, error, "Website content bijwerken mislukt", 500);
  }
};

const deleteContent = async (req, res) => {
  try {
    const { id } = req.params;

    const entry = await WebsiteContent.findByIdAndDelete(id);

    if (!entry) {
      return errorHelper(res, null, "Website content niet gevonden", 404);
    }

    return successHelper(res, null, "Website content succesvol verwijderd", 200);
  } catch (error) {
    console.error("Delete Website Content Error:", error);
    return errorHelper(res, error, "Website content verwijderen mislukt", 500);
  }
};

module.exports = {
  createContent,
  getAllContent,
  getContentById,
  updateContent,
  deleteContent,
};
