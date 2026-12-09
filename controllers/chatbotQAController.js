const ChatbotQA = require("../models/chatbotQA");
const { successHelper, errorHelper } = require("../utilities/helpers");

const createQA = async (req, res) => {
  try {
    const { question, answer, category, keywords, status, language } = req.body;

    if (!question || !answer || !category) {
      return errorHelper(
        res,
        null,
        "Vraag, antwoord en categorie zijn verplicht",
        400
      );
    }

    const qa = new ChatbotQA({
      question,
      answer,
      category,
      keywords: Array.isArray(keywords) ? keywords : [],
      status: status || "Active",
      language: language || "NL",
    });

    const savedQA = await qa.save();
    return successHelper(res, savedQA, "Q&A entry succesvol aangemaakt", 201);
  } catch (error) {
    console.error("Create QA Error:", error);
    return errorHelper(res, error, "Q&A entry aanmaken mislukt", 500);
  }
};

const getAllQA = async (req, res) => {
  try {
    const { search, category, status, page = 1, limit = 20 } = req.query;

    const filter = {};

    if (category) {
      filter.category = category;
    }

    if (status) {
      filter.status = status;
    }

    if (search) {
      filter.$or = [
        { question: { $regex: search, $options: "i" } },
        { answer: { $regex: search, $options: "i" } },
        { keywords: { $regex: search, $options: "i" } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [entries, total] = await Promise.all([
      ChatbotQA.find(filter)
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(Number(limit)),
      ChatbotQA.countDocuments(filter),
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
      "Q&A entries succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get All QA Error:", error);
    return errorHelper(res, error, "Q&A entries ophalen mislukt", 500);
  }
};

const getQAById = async (req, res) => {
  try {
    const { id } = req.params;
    const qa = await ChatbotQA.findById(id);

    if (!qa) {
      return errorHelper(res, null, "Q&A entry niet gevonden", 404);
    }

    return successHelper(res, qa, "Q&A entry succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get QA By ID Error:", error);
    return errorHelper(res, error, "Q&A entry ophalen mislukt", 500);
  }
};

const updateQA = async (req, res) => {
  try {
    const { id } = req.params;
    const { question, answer, category, keywords, status, language } = req.body;

    const qa = await ChatbotQA.findById(id);

    if (!qa) {
      return errorHelper(res, null, "Q&A entry niet gevonden", 404);
    }

    if (question !== undefined) qa.question = question;
    if (answer !== undefined) qa.answer = answer;
    if (category !== undefined) qa.category = category;
    if (keywords !== undefined) qa.keywords = Array.isArray(keywords) ? keywords : [];
    if (status !== undefined) qa.status = status;
    if (language !== undefined) qa.language = language;

    const updatedQA = await qa.save();
    return successHelper(res, updatedQA, "Q&A entry succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Update QA Error:", error);
    return errorHelper(res, error, "Q&A entry bijwerken mislukt", 500);
  }
};

const deleteQA = async (req, res) => {
  try {
    const { id } = req.params;

    const qa = await ChatbotQA.findByIdAndDelete(id);

    if (!qa) {
      return errorHelper(res, null, "Q&A entry niet gevonden", 404);
    }

    return successHelper(res, null, "Q&A entry succesvol verwijderd", 200);
  } catch (error) {
    console.error("Delete QA Error:", error);
    return errorHelper(res, error, "Q&A entry verwijderen mislukt", 500);
  }
};

const getCategories = async (req, res) => {
  try {
    const categories = ChatbotQA.schema.path("category").enumValues;
    return successHelper(res, categories, "Categorieën succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get Categories Error:", error);
    return errorHelper(res, error, "Categorieën ophalen mislukt", 500);
  }
};

module.exports = {
  createQA,
  getAllQA,
  getQAById,
  updateQA,
  deleteQA,
  getCategories,
};
