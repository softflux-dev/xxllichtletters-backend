const { getResponse, deleteChatSessionBySessionId } = require("../utilities/chatbotService");
const { successHelper, errorHelper } = require("../utilities/helpers");
const { debugIngest } = require("../utilities/debugIngest");

const extractLinksFromText = (text) => {
  if (!text || typeof text !== "string") return [];
  const matches = text.match(/https?:\/\/[^\s)]+/gi) || [];
  return [...new Set(matches)];
};

const sendMessage = async (req, res) => {
  try {
    const { message, sessionId } = req.body;

    if (!message || typeof message !== "string" || !message.trim()) {
      return errorHelper(res, null, "Bericht is verplicht", 400);
    }

    const result = await getResponse(message.trim(), sessionId);

    // #region agent log
    debugIngest({
      runId: "session-end-trace",
      hypothesisId: "H1",
      location: "chatbotController.js:sendMessage",
      message: "payload returned to client",
      data: {
        chatCleared: result.chatCleared,
        responseHasDutchSessionEnd:
          String(result.message || "").includes("Je sessie is afgelopen") ||
          String(result.message || "").includes("Bedankt voor het gesprek"),
        responseTail: String(result.message || "").slice(-140),
      },
    });
    // #endregion

    const links = extractLinksFromText(result.message);

    return successHelper(
      res,
      {
        reply: result.message,
        links,
        resolved: result.resolved,
        sessionId: result.sessionId,
        ticketCreated: result.ticketCreated,
        ticketId: result.ticketId,
        ticketVerified: result.ticketVerified,
        chatCleared: result.chatCleared,
        ticketCreationFailed: result.ticketCreationFailed,
        ticketVerificationFailed: result.ticketVerificationFailed,
        ticketSuccessMisclaimed: result.ticketSuccessMisclaimed,
        ticketSubmittedMisclaimed: result.ticketSubmittedMisclaimed,
        stateMismatch: result.stateMismatch,
        expectedState: result.expectedState,
        actualState: result.actualState,
        ticketFlowStuck: result.ticketFlowStuck,
      },
      "Chatbot reactie succesvol",
      200
    );
  } catch (error) {
    console.error("Chatbot sendMessage Error:", error);

    if (error.message === "CLAUDE_API_KEY is not configured") {
      return errorHelper(res, null, "Chatbot is momenteel niet beschikbaar", 503);
    }

    return errorHelper(
      res,
      null,
      "Er is een fout opgetreden bij het verwerken van uw bericht. Probeer het later opnieuw.",
      500
    );
  }
};

const deleteSession = async (req, res) => {
  try {
    const sessionId = req.body?.sessionId ?? req.params?.sessionId;
    if (!sessionId || typeof sessionId !== "string" || !sessionId.trim()) {
      return errorHelper(res, null, "sessionId is verplicht", 400);
    }

    const { deleted } = await deleteChatSessionBySessionId(sessionId.trim());

    // #region agent log
    debugIngest({
      runId: "delete-session",
      hypothesisId: "H3",
      location: "chatbotController.js:deleteSession",
      message: "manual session delete",
      data: { deleted },
    });
    // #endregion

    return successHelper(
      res,
      { deleted, sessionId: sessionId.trim() },
      deleted ? "Chatsessie verwijderd" : "Geen actieve chatsessie gevonden",
      200
    );
  } catch (error) {
    console.error("Chatbot deleteSession Error:", error);
    return errorHelper(res, null, "Chatsessie verwijderen mislukt", 500);
  }
};

module.exports = {
  sendMessage,
  deleteSession,
};
