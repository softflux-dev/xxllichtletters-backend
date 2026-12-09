const SupportTicket = require("../models/supportTicket");
const Anthropic = require("@anthropic-ai/sdk");
const { successHelper, errorHelper } = require("../utilities/helpers");
const { sendEmail } = require("../utilities/email");
const { renderEmailTemplate } = require("../utilities/renderEmailTemplate");
const { createNotification } = require("../utilities/notifications");
const {
  SUBJECT_ENGLISH_VALUES,
  resolveSubjectToEnglish,
  toDutchSubjectLabel,
  getSubjectOptions,
} = require("../utilities/subjectMapping");

const isLikelyDutch = (text) => {
  const input = String(text || "").toLowerCase();
  if (!input.trim()) return true;
  const dutchMarkers = [
    " de ",
    " het ",
    " een ",
    " en ",
    " van ",
    " met ",
    " voor ",
    " u ",
    " uw ",
    " vriendelijke groet",
  ];
  const englishMarkers = [
    " the ",
    " and ",
    " with ",
    " your ",
    " please ",
    " thank you",
    " i will",
    " i can",
  ];
  const dutchHits = dutchMarkers.reduce((acc, token) => acc + (input.includes(token) ? 1 : 0), 0);
  const englishHits = englishMarkers.reduce(
    (acc, token) => acc + (input.includes(token) ? 1 : 0),
    0
  );
  return dutchHits >= englishHits;
};

const translateToDutch = async (message) => {
  if (isLikelyDutch(message)) {
    // #region agent log
    if (typeof fetch === "function") {
      fetch("http://127.0.0.1:7710/ingest/0a8cef53-e0b1-4d15-aabd-8e84d25e6095", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "a845c5" },
        body: JSON.stringify({
          sessionId: "a845c5",
          runId: "proactive-debug",
          hypothesisId: "H5",
          location: "supportTicketController.js:translateToDutch",
          message: "message already Dutch; translation skipped",
          data: { length: String(message || "").length },
          timestamp: Date.now(),
        }),
      }).catch(() => {});
    }
    // #endregion
    return message;
  }
  if (!process.env.CLAUDE_API_KEY) {
    throw new Error("CLAUDE_API_KEY is required for Dutch translation");
  }
  const client = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
  const response = await client.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 700,
    system:
      "Vertaal de tekst naar professioneel, natuurlijk Nederlands. Geef uitsluitend de vertaalde Nederlandse tekst terug, zonder uitleg, zonder extra notities.",
    messages: [{ role: "user", content: message }],
  });
  const translated = String(response.content?.[0]?.text || "").trim();
  if (!translated) {
    throw new Error("Dutch translation returned empty output");
  }
  // #region agent log
  if (typeof fetch === "function") {
    fetch("http://127.0.0.1:7710/ingest/0a8cef53-e0b1-4d15-aabd-8e84d25e6095", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "a845c5" },
      body: JSON.stringify({
        sessionId: "a845c5",
        runId: "proactive-debug",
        hypothesisId: "H5",
        location: "supportTicketController.js:translateToDutch",
        message: "message translated to Dutch",
        data: { inputLength: String(message || "").length, outputLength: translated.length },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
  }
  // #endregion
  return translated;
};

const generateTicketId = async () => {
  const year = new Date().getFullYear();
  const prefix = `TKT-${year}`;

  const lastTicket = await SupportTicket.findOne(
    { ticketId: { $regex: `^${prefix}` } },
    { ticketId: 1 },
    { sort: { ticketId: -1 } }
  ).lean();

  let seq = 1;
  if (lastTicket) {
    const lastSeq = parseInt(lastTicket.ticketId.replace(prefix, ""), 10);
    if (!isNaN(lastSeq)) seq = lastSeq + 1;
  }

  return `${prefix}${String(seq).padStart(4, "0")}`;
};

const createAdminTicketNotification = async (ticket) =>
  createNotification(
    `Nieuw supportticket ontvangen - ${ticket.ticketId}`,
    `Klant: ${ticket.name} (${ticket.email})\nOnderwerp: ${toDutchSubjectLabel(
      ticket.subject
    )}\nBeschrijving: ${ticket.description || "Geen aanvullende beschrijving opgegeven."}`,
    `Supportticket ${ticket.ticketId}`,
    null,
    "other"
  );

const createTicket = async (req, res) => {
  try {
    const { name, email, subject, description, conversationContext } = req.body;

    if (!name || !email || !subject) {
      return errorHelper(
        res,
        null,
        "Naam, e-mail en onderwerp zijn verplicht",
        400
      );
    }
    const normalizedSubject = resolveSubjectToEnglish(subject);
    if (!normalizedSubject) {
      return errorHelper(
        res,
        null,
        `Ongeldig onderwerp. Kies een geldig onderwerp: ${getSubjectOptions("nl").join(
          ", "
        )}. Geldige interne waarden: ${SUBJECT_ENGLISH_VALUES.join(", ")}.`,
        400
      );
    }

    const ticketId = await generateTicketId();

    const ticket = new SupportTicket({
      ticketId,
      name,
      email,
      subject: normalizedSubject,
      description: description || "",
      conversationContext: Array.isArray(conversationContext) ? conversationContext : [],
    });

    const savedTicket = await ticket.save();
    try {
      await createAdminTicketNotification(savedTicket);
    } catch (notificationError) {
      console.error("Admin ticket notification create failed:", notificationError);
    }
    return successHelper(res, savedTicket, "Supportticket succesvol aangemaakt", 201);
  } catch (error) {
    console.error("Create Ticket Error:", error);
    return errorHelper(res, error, "Supportticket aanmaken mislukt", 500);
  }
};

const getAllTickets = async (req, res) => {
  try {
    const {
      search,
      status,
      subject,
      dateFrom,
      dateTo,
      page = 1,
      limit = 20,
    } = req.query;

    const filter = {};

    if (status && status !== "All") {
      filter.status = status;
    }

    if (subject) {
      filter.subject = subject;
    }

    if (search) {
      filter.$or = [
        { ticketId: { $regex: search, $options: "i" } },
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) {
        const from = new Date(dateFrom);
        if (!isNaN(from.getTime())) {
          from.setHours(0, 0, 0, 0);
          filter.createdAt.$gte = from;
        }
      }
      if (dateTo) {
        const to = new Date(dateTo);
        if (!isNaN(to.getTime())) {
          to.setHours(23, 59, 59, 999);
          filter.createdAt.$lte = to;
        }
      }
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [tickets, total, statusCounts] = await Promise.all([
      SupportTicket.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .populate("responses.sentBy", "username email"),
      SupportTicket.countDocuments(filter),
      SupportTicket.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const stats = { total: 0, New: 0, Open: 0, Closed: 0 };
    statusCounts.forEach((s) => {
      stats[s._id] = s.count;
      stats.total += s.count;
    });

    return successHelper(
      res,
      {
        tickets,
        stats,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / Number(limit)),
        },
      },
      "Supporttickets succesvol opgehaald",
      200
    );
  } catch (error) {
    console.error("Get All Tickets Error:", error);
    return errorHelper(res, error, "Supporttickets ophalen mislukt", 500);
  }
};

const getTicketById = async (req, res) => {
  try {
    const { id } = req.params;
    const ticket = await SupportTicket.findById(id).populate(
      "responses.sentBy",
      "username email"
    );

    if (!ticket) {
      return errorHelper(res, null, "Supportticket niet gevonden", 404);
    }

    return successHelper(res, ticket, "Supportticket succesvol opgehaald", 200);
  } catch (error) {
    console.error("Get Ticket By ID Error:", error);
    return errorHelper(res, error, "Supportticket ophalen mislukt", 500);
  }
};

const updateTicketStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status || !["New", "Open", "Closed"].includes(status)) {
      return errorHelper(res, null, "Ongeldige status", 400);
    }

    const ticket = await SupportTicket.findById(id);

    if (!ticket) {
      return errorHelper(res, null, "Supportticket niet gevonden", 404);
    }

    ticket.status = status;
    const updatedTicket = await ticket.save();

    return successHelper(res, updatedTicket, "Ticketstatus succesvol bijgewerkt", 200);
  } catch (error) {
    console.error("Update Ticket Status Error:", error);
    return errorHelper(res, error, "Ticketstatus bijwerken mislukt", 500);
  }
};

const respondToTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const { message } = req.body;

    if (!message) {
      return errorHelper(res, null, "Reactiebericht is verplicht", 400);
    }

    const ticket = await SupportTicket.findById(id);

    if (!ticket) {
      return errorHelper(res, null, "Supportticket niet gevonden", 404);
    }

    const dutchMessage = await translateToDutch(message);

    ticket.responses.push({
      message: dutchMessage,
      sentBy: req.user._id,
      sentAt: new Date(),
    });

    if (ticket.status === "New") {
      ticket.status = "Open";
    }

    await ticket.save();

    try {
      const emailHtml = await renderEmailTemplate("ticketResponse.ejs", {
        ticketId: ticket.ticketId,
        customerName: ticket.name,
        subject: toDutchSubjectLabel(ticket.subject),
        responseMessage: dutchMessage,
        year: new Date().getFullYear(),
      });

      await sendEmail(
        ticket.email,
        `Reactie op uw ticket ${ticket.ticketId} — XXL Lichtletters`,
        "",
        emailHtml,
        null,
        [],
        { bypassPastOrderCheck: true }
      );
    } catch (emailError) {
      console.error("Ticket response email failed:", emailError);
    }

    const populatedTicket = await SupportTicket.findById(id).populate(
      "responses.sentBy",
      "username email"
    );

    return successHelper(res, populatedTicket, "Reactie succesvol verzonden", 200);
  } catch (error) {
    console.error("Respond To Ticket Error:", error);
    return errorHelper(res, error, "Reactie verzenden mislukt", 500);
  }
};

const deleteTicket = async (req, res) => {
  try {
    const { id } = req.params;

    const ticket = await SupportTicket.findByIdAndDelete(id);

    if (!ticket) {
      return errorHelper(res, null, "Supportticket niet gevonden", 404);
    }

    return successHelper(res, null, "Supportticket succesvol verwijderd", 200);
  } catch (error) {
    console.error("Delete Ticket Error:", error);
    return errorHelper(res, error, "Supportticket verwijderen mislukt", 500);
  }
};

module.exports = {
  createTicket,
  getAllTickets,
  getTicketById,
  updateTicketStatus,
  respondToTicket,
  deleteTicket,
};
