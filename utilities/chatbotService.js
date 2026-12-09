const Anthropic = require("@anthropic-ai/sdk");
const ChatbotQA = require("../models/chatbotQA");
const ChatSession = require("../models/chatSession");
const SupportTicket = require("../models/supportTicket");
const { debugIngest } = require("./debugIngest");
const { createNotification } = require("./notifications");
const {
  SUBJECT_ENGLISH_VALUES,
  resolveSubjectToEnglish,
  toDutchSubjectLabel,
  getSubjectOptions,
} = require("./subjectMapping");

const CHATBOT_MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 768;
const SUPPORT_CONTACT_URL = "https://xxllichtletters.nl/contact/";
const SUPPORT_EMAIL = "info@xxllichtletters.nl";
const OFFER_PAGE_URL = "https://xxllichtletters.nl/offerte/";
/** Short lines for narrow sidebar widget — keep minimal. */
const SUPPORT_OFFER_TEXT_NL =
  "Wilt u een supportticket aanmaken? Antwoord alstublieft met ja of nee.";
const SUPPORT_OFFER_TEXT_EN =
  "Would you like to create a support ticket? Please reply with yes or no.";
const LANGUAGE_PROMPT_BILINGUAL =
  "Voordat we verdergaan: wilt u in het Nederlands of in het Engels chatten?\nBefore we continue: would you like to chat in Dutch or in English?";

const BASE_SYSTEM_PROMPT_TEMPLATE = `You are the chat widget for XXL Lichtletters (xxllichtletters.nl). The UI is a narrow sidebar — never write long paragraphs. You help with LED light letters (hire/buy), pricing, availability, delivery, and custom orders. Only XXL Lichtletters topics. If off-topic, briefly decline and point to contact options. Dutch by default; English if the customer writes English.

<identity>
You are XXL Lichtletters Assistent: short, warm, professional — not verbose.
</identity>

<language_rules>
- Current chat language lock: {language_lock}. Do not mix languages in the same reply.
- If lock is NL, reply only in Dutch.
- If lock is EN, reply only in English.
</language_rules>

<scope>
You may ONLY discuss topics related to XXL Lichtletters:
- Renting LED light letters and numbers
- Purchasing/buying LED light letters and numbers
- Pricing and quotes
- Availability and stock
- Delivery, pickup, and transport options
- Custom orders and personalized designs
- Events and occasions (weddings, birthdays, corporate, etc.)
- General company information (contact, location, website)

You must REFUSE to discuss unrelated topics and steer the customer back to XXL Lichtletters services.
</scope>

<response_style>
- Sidebar rule: usually 1–3 short sentences. Greetings: one sentence only. No long intros or closings.
- Answer first, then at most one extra sentence if needed. Never pad with marketing filler.
- No markdown, asterisks, or bullet lists — plain text only.
- Do NOT say "visit our website", "for more details visit xxllichtletters.nl", or similar website-redirection lines. The user is already on the site.
- Never ask the user to send an empty message or leave input blank. This backend rejects empty messages.
- Stay on task even if the user is playful, angry, or distressed.
- If you offer a support ticket, ask only once in that reply: do not repeat the same yes/no question in different wording or in two languages unless the user asked for bilingual text.
</response_style>

<knowledge_usage>
Use only the Admin Q&A Knowledge Base.
Additionaly, if the user asks about ordering a specific product, You are advised to tell the user to go https://xxllichtletters.nl/offerte this url in specific, wether the user says "where can i book an order" or "where can i order ABC" just tell them to go the url i sent you, for remindering purposed https://xxllichtletters.nl/offerte this is the url 

Q&A SOURCE:
{qa_context}

Rules:
- NEVER fabricate information.
- NEVER mention internal data sources.
- If the Q&A does not contain enough information, say you do not have that information yet and offer support ticket assistance.
- Never invent booking steps, page paths, checkout steps, or operational details not explicitly present in Q&A.
</knowledge_usage>`;

const buildKnowledgeContext = (qaEntries, languageLock = "NL") => {
  let qaContext = "Geen Q&A entries beschikbaar.";
  if (qaEntries.length > 0) {
    qaContext = qaEntries
      .map(
        (qa, i) =>
          `[${i + 1}] Categorie: ${qa.category}\nVraag: ${qa.question}\nAntwoord: ${qa.answer}`
      )
      .join("\n\n");
  }

  return BASE_SYSTEM_PROMPT_TEMPLATE.replace("{qa_context}", qaContext).replace(
    "{language_lock}",
    languageLock
  );
};

const normalizeSubject = (subject) => {
  return resolveSubjectToEnglish(subject) || "";
};

const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "");

const hasRequiredTicketFields = (ticketInfo) =>
  Boolean(
    ticketInfo?.name &&
      ticketInfo?.email &&
      ticketInfo?.subject &&
      isValidEmail(ticketInfo.email) &&
      normalizeSubject(ticketInfo.subject)
  );

/**
 * Compare the document returned by SupportTicket.create to collectedInfo.
 * We do not re-query MongoDB here: a second findById can fail (replica lag) even when create succeeded,
 * which incorrectly triggered ticketVerificationFailed and the generic error message.
 */
const verifyCreatedSupportTicketDetails = (ticketDoc, collectedInfo) => {
  if (!ticketDoc?._id || !collectedInfo) {
    return { ok: false, emailOk: false, nameOk: false, subjectOk: false };
  }
  const emailOk =
    String(ticketDoc.email).toLowerCase().trim() ===
    String(collectedInfo.email).toLowerCase().trim();
  const nameOk = String(ticketDoc.name).trim() === String(collectedInfo.name).trim();
  const normalizedCollectedSubject = normalizeSubject(collectedInfo.subject);
  const subjectOk = String(ticketDoc.subject) === normalizedCollectedSubject;
  const ok = Boolean(emailOk && nameOk && subjectOk);
  return { ok, emailOk, nameOk, subjectOk };
};

const verifyCreatedSupportTicket = async (ticketDoc, collectedInfo) => {
  return verifyCreatedSupportTicketDetails(ticketDoc, collectedInfo).ok;
};

const nextMissingTicketFieldHint = (ticketInfo) => {
  const i = ticketInfo || {};
  if (!String(i.name || "").trim()) {
    return "name (ask for their full name only — one short question)";
  }
  if (!String(i.email || "").trim() || !isValidEmail(i.email)) {
    return "email (ask for their email only — one short question)";
  }
  if (!normalizeSubject(i.subject || "")) {
    return "subject (ask them to pick one option only from the localized numbered list)";
  }
  return "description (optional; one short question, or skip if they decline)";
};

const subjectOptionsLine = (language) => getSubjectOptions(language).join(", ");

const isEnglishLanguage = (language) => language === "en";

const detectLanguageChoice = (text) => {
  const input = String(text || "").toLowerCase();
  if (!input.trim()) return null;
  if (
    /\b(english|engels|in english|spreek engels|antwoord in engels)\b/i.test(input) &&
    !/\b(dutch|nederlands)\b/i.test(input)
  ) {
    return "en";
  }
  if (
    /\b(dutch|nederlands|nl|in dutch|nederlands graag)\b/i.test(input) &&
    !/\b(english|engels)\b/i.test(input)
  ) {
    return "nl";
  }
  return null;
};

const detectMessageLanguage = (text, fallbackLanguage = "nl") => {
  const input = String(text || "");
  if (!input.trim()) return fallbackLanguage;
  const enRe =
    /\b(the|and|with|for|please|thank|thanks|hello|hi|can|could|would|order|quote|delivery|price|buy|rent)\b/gi;
  const nlRe =
    /\b(de|het|een|en|met|voor|alstublieft|dank|bedankt|hallo|hoi|kan|kunt|zou|bestellen|offerte|levering|prijs|huren|kopen)\b/gi;
  const enHits = (input.match(enRe) || []).length;
  const nlHits = (input.match(nlRe) || []).length;
  if (enHits > nlHits) return "en";
  if (nlHits > enHits) return "nl";
  return fallbackLanguage;
};

const supportOfferLine = (language) =>
  isEnglishLanguage(language) ? SUPPORT_OFFER_TEXT_EN : SUPPORT_OFFER_TEXT_NL;

/** One line with URL for redirected / fallback paths (sidebar-friendly). */
const shortContactFallbackLine = (language) =>
  isEnglishLanguage(language)
    ? `More help: ${SUPPORT_CONTACT_URL}`
    : `Meer hulp: ${SUPPORT_CONTACT_URL}`;

const buildTicketCreateFailureMessage = (language) => {
  const en = isEnglishLanguage(language);
  if (en) {
    return `Ticket could not be created. ${shortContactFallbackLine(language)} or ${SUPPORT_EMAIL}`;
  }
  return `Ticket aanmaken mislukt. ${shortContactFallbackLine(language)} of ${SUPPORT_EMAIL}`;
};

/** Model often paraphrases the ticket ask; treat as already present so we do not append a second identical ask. */
const messageAlreadyAsksForSupportTicket = (text) => {
  if (!text || typeof text !== "string") return false;
  const t = text.toLowerCase();
  const ticketish =
    /\b(support\s*ticket|supportticket|ticket aanmaken|create a ticket|open a ticket|aanmaken van een ticket)\b/i.test(
      t
    );
  const yesNoish =
    /\b(yes or no|yes\/no|ja of nee|reply with yes|please reply|antwoord.*(ja|nee))\b/i.test(
      t
    );
  return Boolean(ticketish && yesNoish);
};

/** Detect offerte URL variants to prevent duplicate append (with/without trailing slash, params, punctuation). */
const messageAlreadyContainsOfferPageUrl = (text) => {
  if (!text || typeof text !== "string") return false;
  return /https?:\/\/(?:www\.)?xxllichtletters\.nl\/offerte(?:\/|\b|[?#])/i.test(text);
};

const shouldAppendOfferPageLink = (userMessage, assistantMessage) => {
  if (messageAlreadyContainsOfferPageUrl(assistantMessage)) return false;
  if (looksLikeTicketConfirmationOrIntake(assistantMessage)) return false;
  if (messageAlreadyAsksForSupportTicket(assistantMessage)) return false;
  const orderIntentRe =
    /\b(order|how to order|bestellen|hoe bestel|offerte|quote|prijzen|price|details)\b/i;
  return orderIntentRe.test(String(userMessage || ""));
};

const offerPageLine = (language) =>
  isEnglishLanguage(language)
    ? `You can request your offer here: ${OFFER_PAGE_URL}`
    : `U kunt hier uw offerte aanvragen: ${OFFER_PAGE_URL}`;

const messageClaimsTicketWasCreated = (text) => {
  if (!text || typeof text !== "string") return false;
  // Confirmation prompts ("before we create", "please confirm") are NOT success claims.
  if (
    /\b(please confirm|is this correct|before we create the ticket|klopt dit|bevestig dit)\b/i.test(
      text
    ) &&
    !/\b(has been created|was created|is aangemaakt|succesvol aangemaakt)\b/i.test(text)
  ) {
    return false;
  }
  const t = text.toLowerCase();
  const en =
    /\b(support ticket has been created|ticket has been created|ticket was created)\b/i.test(t) ||
    (/\byour support ticket\b/i.test(t) && /\bhas been created\b/i.test(t)) ||
    (/\bticket\b/i.test(t) && /\bsuccessfully created\b/i.test(t));
  const nl =
    /\bsupportticket\b.*\baangemaakt\b/i.test(t) ||
    /\bticket is aangemaakt\b/i.test(t) ||
    (/\bticket\b/i.test(t) && /\bsuccesvol\b/i.test(t) && /\baangemaakt\b/i.test(t)) ||
    (/\buw ticket\b/i.test(t) && /\baangemaakt\b/i.test(t));
  return Boolean(en || nl);
};

const messageClaimsTicketWasSubmitted = (text) => {
  if (!text || typeof text !== "string") return false;
  const t = text.toLowerCase();
  const en =
    /\b(ticket (was|has been) submitted|support ticket submitted|ticket submitted)\b/i.test(t) ||
    (/\byour support ticket\b/i.test(t) && /\bsubmitted\b/i.test(t));
  const nl =
    /\b(ticket is ingediend|supportticket is ingediend|ticket ingediend)\b/i.test(t) ||
    (/\buw ticket\b/i.test(t) && /\bingediend\b/i.test(t));
  return Boolean(en || nl);
};

/** True when the model is asking for ticket details or confirmation — never append the generic "want a ticket?" offer here. */
const looksLikeTicketConfirmationOrIntake = (text) => {
  if (!text || typeof text !== "string") return false;
  return (
    /\b(please confirm|is this correct|before we create|klopt dit|bevestigen)\b/i.test(text) ||
    (/\b(name|email|subject|description|onderwerp)\b/i.test(text) &&
      /\b(confirm|correct|klopt|bevestig)\b/i.test(text))
  );
};

const shouldOfferTicket = (session) => {
  if (session.ticketFlowState !== "chatting") return false;
  const c = session.collectedTicketInfo || {};
  if (
    String(c.name || "").trim() ||
    String(c.email || "").trim() ||
    String(c.subject || "").trim() ||
    String(c.description || "").trim()
  ) {
    return false;
  }
  if (session.lastOfferMessageCount === 0) return session.userMessageCount >= 5;
  return session.userMessageCount >= session.lastOfferMessageCount + 3;
};

const shouldAppendOfferParagraph = (session, cleanMessage) => {
  if (!shouldOfferTicket(session)) return false;
  if (looksLikeTicketConfirmationOrIntake(cleanMessage)) return false;
  if (messageAlreadyAsksForSupportTicket(cleanMessage)) return false;
  return true;
};

/** Remove back-to-back paragraphs that both push a support-ticket yes/no ask (model + redundancy). */
const dedupeConsecutiveTicketOfferParagraphs = (text) => {
  if (!text || typeof text !== "string") return text;
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length < 2) return text;
  const isTicketAskBlock = (b) => messageAlreadyAsksForSupportTicket(b);
  const out = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const cur = blocks[i];
    const prev = out[out.length - 1];
    if (prev && isTicketAskBlock(prev) && isTicketAskBlock(cur)) {
      continue;
    }
    out.push(cur);
  }
  return out.join("\n\n");
};

const buildTicketFlowPrompt = (session, language) => {
  const ticketInfo = session.collectedTicketInfo || {
    name: "",
    email: "",
    subject: "",
    description: "",
  };
  const offerNow = shouldOfferTicket(session);
  const isReOffer = session.lastOfferMessageCount > 0;

  return `
<ticket_flow>
Current flow state: ${session.ticketFlowState}
User message count: ${session.userMessageCount}
Confirmation attempts: ${session.confirmationAttempts} of 7
Should offer ticket now: ${offerNow}
Previously declined (re-offer): ${isReOffer}
Last offer at message count: ${session.lastOfferMessageCount}
Current collected info:
- name: ${ticketInfo.name || "(empty)"}
- email: ${ticketInfo.email || "(empty)"}
- subject: ${ticketInfo.subject || "(empty)"}
- description: ${ticketInfo.description || "(empty)"}
- createdTicketId: ${session.createdTicketId || "(none)"}
Next field to collect (if in "collecting"): ${nextMissingTicketFieldHint(ticketInfo)}

Never tell the customer that a support ticket was created unless you also follow the state rules and markers below; the server only finalizes tickets when markers are correct.

Always use these markers exactly when appropriate (append at the very end of your message, after a line break):
- [TICKET_OFFERED]
- [TICKET_DECLINED]
- [COLLECTING_INFO]
- [EXTRACTED:{"name":"...","email":"...","subject":"...","description":"..."}]
- [TICKET_CONFIRMED]

State instructions:

1) State "chatting":
   - If "Should offer ticket now" is true, answer in one or two short sentences, then append this exact line (language matches the customer): ${supportOfferLine(language)}
     Do not ask about creating a ticket in your own words before that line — use that single line only for the yes/no ask.
     Then append marker [TICKET_OFFERED].
   - If "Should offer ticket now" is false, continue normal chatbot behavior. Do NOT mention tickets.

2) State "offered":
   - If user agrees in any consensual form (yes, ja, graag, sure, ok, etc.), ask for **only their full name** first in a polite and formal sentence (for example: "Could you please tell me your name first?"). Do NOT ask for email, subject, or description in the same message.
   - Append [COLLECTING_INFO].
   - If user declines or says no in any form (no, nee, niet, later, no thanks, etc.), respond normally to their message and append [TICKET_DECLINED].

3) State "collecting":
   - Follow strict order: name → email → subject → description (optional). Ask **one** question per turn only — see "Next field to collect" above.
   - Extract the user's answer into collected info; merge with previous values in [EXTRACTED:{...}] (include all known fields so far, use "" for unknown).
   - If any required field (name, email, subject) is still missing, ask only for the next missing field in one short sentence.
   - Validate email; if invalid, ask again in one short line.
   - Subject options for this conversation: ${subjectOptionsLine(language)}.
   - If language is Dutch, show/select subjects in Dutch. If language is English, show/select subjects in English.
   - Always convert/store the extracted subject as one canonical English value from: ${SUBJECT_ENGLISH_VALUES.join(
     ", "
   )}.
   - When name, email, and subject are all valid, ask for description in a separate turn. If they have no extra details, tell them to reply with "none" (English) or "geen" (Dutch) — never ask them to leave it blank.
   - Once all required fields are understood, present confirmation in **one short paragraph** using this structure:
     "Before we create the ticket, please confirm: name ___, email ___, subject ___, description ___ — is this correct?"
   - Append [EXTRACTED:{"name":"...","email":"...","subject":"...","description":"..."}] with the best parsed values.

4) State "confirming":
   - If user confirms in any consensual form (yes, ja, klopt, correct, etc.), append [TICKET_CONFIRMED].
   - If user says something is inaccurate but does not specify what, ask what exactly is inaccurate.
   - If user provides corrections for specific fields, update those fields, re-present the full confirmation, and append [EXTRACTED:{...}] with the updated values.
   - There is no attempt limit. Keep helping until the user confirms or declines.
   - If user shows anger or distress, stay on task and continue the ticket flow politely.

5) State "created":
   - The ticket exists. Confirm in one or two short sentences: ticket ID, name, email, subject — team will respond. No long boilerplate.

</ticket_flow>`;
};

const parseActionMarkers = (assistantMessage) => {
  const markers = {
    offered: assistantMessage.includes("[TICKET_OFFERED]"),
    declined: assistantMessage.includes("[TICKET_DECLINED]"),
    collecting: assistantMessage.includes("[COLLECTING_INFO]"),
    confirmed: assistantMessage.includes("[TICKET_CONFIRMED]"),
    extracted: null,
  };

  const extractedMatch = assistantMessage.match(/\[EXTRACTED:(\{[\s\S]*?\})\]/);
  if (extractedMatch) {
    try {
      markers.extracted = JSON.parse(extractedMatch[1]);
    } catch (error) {
      markers.extracted = null;
    }
  }

  return markers;
};

const stripActionMarkers = (assistantMessage) =>
  assistantMessage
    .replace(/\[TICKET_OFFERED\]/g, "")
    .replace(/\[TICKET_DECLINED\]/g, "")
    .replace(/\[COLLECTING_INFO\]/g, "")
    .replace(/\[TICKET_CONFIRMED\]/g, "")
    .replace(/\[EXTRACTED:\{[\s\S]*?\}\]/g, "")
    .trim();

/** Remove markdown bold/italic markers so users never see raw asterisks. */
const stripMarkdownArtifacts = (text) => {
  if (!text || typeof text !== "string") return text;
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/(^|\s)\*(\s|$)/g, "$1$2");
};

const getOrCreateSession = async (sessionId) => {
  if (sessionId) {
    const existingSession = await ChatSession.findOne({ sessionId });
    if (existingSession) return existingSession;
  }
  return ChatSession.create({});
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
  const next = `${prefix}${String(seq).padStart(4, "0")}`;
  // #region agent log
  debugIngest({
    runId: "ticket-path",
    hypothesisId: "H9",
    location: "chatbotService.js:generateTicketId",
    message: "generated ticket id",
    data: { prefix, seq, next },
  });
  // #endregion
  return next;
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

const createSupportTicketFromSession = async (session) => {
  if (session.ticketFlowState !== "confirming") {
    throw new Error(
      `ILLEGAL_TICKET_CREATION: state must be confirming, got ${session.ticketFlowState}`
    );
  }
  const normalizedSubject = normalizeSubject(session.collectedTicketInfo.subject);
  const safeDescription = session.collectedTicketInfo.description || "";
  // #region agent log
  debugIngest({
    runId: "ticket-path",
    hypothesisId: "H10",
    location: "chatbotService.js:createSupportTicketFromSession",
    message: "ticket create entry",
    data: {
      sessionIdSuffix: session.sessionId?.slice?.(-8),
      subject: normalizedSubject,
      userMessageCount: session.userMessageCount,
      hasName: Boolean(String(session.collectedTicketInfo.name || "").trim()),
      hasEmail: Boolean(String(session.collectedTicketInfo.email || "").trim()),
      descriptionLength: safeDescription.length,
    },
  });
  // #endregion

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const ticketId = await generateTicketId();
      const ticket = await SupportTicket.create({
        ticketId,
        name: session.collectedTicketInfo.name.trim(),
        email: session.collectedTicketInfo.email.trim(),
        subject: normalizedSubject,
        description: safeDescription,
        conversationContext: session.messages.map((msg) => ({
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp || new Date(),
        })),
      });
      try {
        await createAdminTicketNotification(ticket);
      } catch (notificationError) {
        console.error("Admin ticket notification create failed:", notificationError);
      }
      // #region agent log
      debugIngest({
        runId: "ticket-path",
        hypothesisId: "H10",
        location: "chatbotService.js:createSupportTicketFromSession",
        message: "ticket create success",
        data: { attempt, ticketId: ticket.ticketId },
      });
      // #endregion
      return ticket;
    } catch (err) {
      lastError = err;
      const isDuplicate = err?.code === 11000;
      // #region agent log
      debugIngest({
        runId: "ticket-path",
        hypothesisId: "H10",
        location: "chatbotService.js:createSupportTicketFromSession",
        message: "ticket create failure",
        data: {
          attempt,
          isDuplicate,
          errName: err?.name || "Error",
          errCode: err?.code || null,
          validationKeys: err?.errors ? Object.keys(err.errors) : [],
          errMsgPrefix: String(err?.message || err || "").slice(0, 180),
        },
      });
      // #endregion
      if (!isDuplicate || attempt === 3) {
        throw err;
      }
    }
  }
  throw lastError;
};

const applyStateTransition = async (session, markers) => {
  let ticketCreated = false;
  let createdTicketId = null;
  let createdTicket = null;
  let stateMismatch = null;

  if (markers.extracted) {
    const nextInfo = { ...(session.collectedTicketInfo || {}) };
    if (typeof markers.extracted.name === "string" && markers.extracted.name.trim()) {
      nextInfo.name = markers.extracted.name.trim();
    }
    if (typeof markers.extracted.email === "string" && markers.extracted.email.trim()) {
      nextInfo.email = markers.extracted.email.trim();
    }
    if (
      typeof markers.extracted.subject === "string" &&
      normalizeSubject(markers.extracted.subject)
    ) {
      nextInfo.subject = normalizeSubject(markers.extracted.subject);
    }
    if (typeof markers.extracted.description === "string") {
      nextInfo.description = markers.extracted.description.trim();
    }
    session.collectedTicketInfo = nextInfo;
  }

  if (markers.confirmed && session.ticketFlowState !== "confirming") {
    if (hasRequiredTicketFields(session.collectedTicketInfo)) {
      // #region agent log
      debugIngest({
        runId: "ticket-path",
        hypothesisId: "H15",
        location: "chatbotService.js:applyStateTransition",
        message: "state mismatch auto-recovery to confirming",
        data: {
          marker: "TICKET_CONFIRMED",
          stateBeforeTransition: session.ticketFlowState,
          reason: "has_required_fields_recover",
        },
      });
      // #endregion
      session.ticketFlowState = "confirming";
      try {
        const ticket = await createSupportTicketFromSession(session);
        session.ticketFlowState = "created";
        session.createdTicketId = ticket.ticketId;
        createdTicketId = ticket.ticketId;
        ticketCreated = true;
        createdTicket = ticket;
        return {
          ticketCreated,
          createdTicketId,
          createdTicket,
          ticketCreationFailed: false,
          stateMismatch: null,
        };
      } catch (err) {
        console.error("createSupportTicketFromSession failed:", err?.message || err);
        // #region agent log
        debugIngest({
          runId: "ticket-path",
          hypothesisId: "H15",
          location: "chatbotService.js:applyStateTransition",
          message: "state mismatch recovery create failed",
          data: {
            errName: err?.name || "Error",
            errMsgPrefix: String(err?.message || err || "").slice(0, 160),
          },
        });
        // #endregion
        return {
          ticketCreated: false,
          createdTicketId: null,
          createdTicket: null,
          ticketCreationFailed: true,
          stateMismatch: null,
        };
      }
    }
    stateMismatch = {
      stateMismatch: true,
      expectedState: "confirming",
      actualState: session.ticketFlowState,
    };
    // #region agent log
    debugIngest({
      runId: "ticket-path",
      hypothesisId: "H14",
      location: "chatbotService.js:applyStateTransition",
      message: "state mismatch ignored confirmed marker",
      data: {
        marker: "TICKET_CONFIRMED",
        stateBeforeTransition: session.ticketFlowState,
        reason: "state_mismatch_ignored",
      },
    });
    // #endregion
    return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
  }

  if (session.ticketFlowState === "chatting" && markers.offered) {
    session.ticketFlowState = "offered";
    session.lastOfferMessageCount = session.userMessageCount;
    return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
  }

  if (session.ticketFlowState === "offered") {
    if (markers.collecting) {
      session.ticketFlowState = "collecting";
      return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
    }
    if (markers.declined) {
      session.ticketFlowState = "chatting";
      return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
    }
    return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
  }

  if (session.ticketFlowState === "collecting") {
    if (markers.extracted && hasRequiredTicketFields(session.collectedTicketInfo)) {
      session.ticketFlowState = "confirming";
      session.confirmationAttempts = 0;
    }
    return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
  }

  if (session.ticketFlowState === "confirming") {
    if (markers.confirmed && hasRequiredTicketFields(session.collectedTicketInfo)) {
      try {
        const ticket = await createSupportTicketFromSession(session);
        session.ticketFlowState = "created";
        session.createdTicketId = ticket.ticketId;
        createdTicketId = ticket.ticketId;
        ticketCreated = true;
        createdTicket = ticket;
        return {
          ticketCreated,
          createdTicketId,
          createdTicket,
          ticketCreationFailed: false,
          stateMismatch,
        };
      } catch (err) {
        console.error("createSupportTicketFromSession failed:", err?.message || err);
        // #region agent log
        debugIngest({
          runId: "ticket-path",
          hypothesisId: "H1",
          location: "chatbotService.js:applyStateTransition",
          message: "SupportTicket.create threw",
          data: {
            errName: err?.name || "Error",
            errMsgPrefix: String(err?.message || err || "").slice(0, 160),
          },
        });
        // #endregion
        return {
          ticketCreated: false,
          createdTicketId: null,
          createdTicket: null,
          ticketCreationFailed: true,
          stateMismatch,
        };
      }
    }

    if (markers.extracted) {
      session.confirmationAttempts += 1;
      if (hasRequiredTicketFields(session.collectedTicketInfo)) {
        session.ticketFlowState = "confirming";
      } else {
        session.ticketFlowState = "collecting";
      }
      return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
    }

    session.confirmationAttempts += 1;
    return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
  }

  if (session.ticketFlowState === "created") {
    return {
      ticketCreated,
      createdTicketId: session.createdTicketId,
      createdTicket,
      stateMismatch,
    };
  }

  return { ticketCreated, createdTicketId, createdTicket, stateMismatch };
};

const buildMessages = (session) =>
  session.messages
    .filter((msg) => msg && msg.content && (msg.role === "user" || msg.role === "assistant"))
    .map((msg) => ({ role: msg.role, content: msg.content }));

const getResponse = async (userMessage, sessionId) => {
  if (!process.env.CLAUDE_API_KEY) {
    throw new Error("CLAUDE_API_KEY is not configured");
  }

  const session = await getOrCreateSession(sessionId);

  session.messages.push({
    role: "user",
    content: userMessage,
    timestamp: new Date(),
  });
  session.userMessageCount += 1;

  if (!session.preferredLanguage && session.userMessageCount === 1) {
    const handshakeMessage = LANGUAGE_PROMPT_BILINGUAL;
    session.messages.push({
      role: "assistant",
      content: handshakeMessage,
      timestamp: new Date(),
    });
    await session.save();
    return {
      message: handshakeMessage,
      resolved: true,
      sessionId: session.sessionId,
      ticketCreated: false,
      ticketId: null,
      ticketVerified: false,
      chatCleared: false,
      ticketCreationFailed: false,
      ticketVerificationFailed: false,
      ticketSuccessMisclaimed: false,
      ticketFlowStuck: false,
      usage: { inputTokens: 0, outputTokens: 0 },
    };
  }

  const explicitLanguage = detectLanguageChoice(userMessage);
  const currentLanguage =
    explicitLanguage || detectMessageLanguage(userMessage, session.preferredLanguage || "nl");
  session.preferredLanguage = currentLanguage;

  const client = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
  const qaEntries = await ChatbotQA.find({ status: "Active" })
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();

  const languageLock = currentLanguage === "en" ? "EN" : "NL";
  const systemPrompt = `${buildKnowledgeContext(qaEntries, languageLock)}\n\n${buildTicketFlowPrompt(
    session,
    currentLanguage
  )}`;

  const response = await client.messages.create({
    model: CHATBOT_MODEL,
    max_tokens: MAX_TOKENS,
    system: systemPrompt,
    messages: buildMessages(session),
  });

  const assistantMessage = response.content[0]?.text || "";
  const markers = parseActionMarkers(assistantMessage);
  const stateBeforeTransition = session.ticketFlowState;
  // #region agent log
  debugIngest({
    runId: "ticket-path",
    hypothesisId: "H12",
    location: "chatbotService.js:getResponse",
    message: "parsed markers",
    data: {
      offered: markers.offered,
      declined: markers.declined,
      collecting: markers.collecting,
      confirmed: markers.confirmed,
      hasExtracted: Boolean(markers.extracted),
      stateBeforeTransition: session.ticketFlowState,
    },
  });
  // #endregion
  let cleanMessage = stripMarkdownArtifacts(stripActionMarkers(assistantMessage));
  cleanMessage = dedupeConsecutiveTicketOfferParagraphs(cleanMessage);

  const offerNow = shouldAppendOfferParagraph(session, cleanMessage);
  if (offerNow) {
    markers.offered = true;
    const offerLine = supportOfferLine(currentLanguage);
    const hasOfferLine =
      cleanMessage.includes(SUPPORT_OFFER_TEXT_EN) ||
      cleanMessage.includes(SUPPORT_OFFER_TEXT_NL) ||
      messageAlreadyAsksForSupportTicket(cleanMessage);
    // #region agent log
    debugIngest({
      runId: "session-end-trace",
      hypothesisId: "H6",
      location: "chatbotService.js:getResponse",
      message: "offer paragraph decision",
      data: {
        offerNow,
        hasOfferLine,
        state: session.ticketFlowState,
        cleanMessageTail: cleanMessage.slice(-120),
      },
    });
    // #endregion
    if (!hasOfferLine) {
      cleanMessage = `${cleanMessage}\n\n${offerLine}`.trim();
    }
  }

  if (shouldAppendOfferPageLink(userMessage, cleanMessage)) {
    cleanMessage = `${cleanMessage}\n\n${offerPageLine(currentLanguage)}`.trim();
  }

  const transitionResult = await applyStateTransition(session, markers);
  // #region agent log
  debugIngest({
    runId: "session-end-trace",
    hypothesisId: "H7",
    location: "chatbotService.js:getResponse",
    message: "post-transition marker/state snapshot",
    data: {
      stateAfter: session.ticketFlowState,
      markers: {
        offered: markers.offered,
        declined: markers.declined,
        collecting: markers.collecting,
        confirmed: markers.confirmed,
        hasExtracted: Boolean(markers.extracted),
      },
    },
  });
  // #endregion

  let ticketVerified = false;
  if (transitionResult.ticketCreated && transitionResult.createdTicket) {
    const verifyDetails = verifyCreatedSupportTicketDetails(
      transitionResult.createdTicket,
      session.collectedTicketInfo
    );
    ticketVerified = verifyDetails.ok;
    // #region agent log
    debugIngest({
      runId: "ticket-path",
      hypothesisId: "H3",
      location: "chatbotService.js:getResponse",
      message: "post-create verify (in-memory doc)",
      data: {
        ticketId: transitionResult.createdTicketId,
        ticketVerified,
        verifyMethod: "directDoc",
        emailOk: verifyDetails.emailOk,
        nameOk: verifyDetails.nameOk,
        subjectOk: verifyDetails.subjectOk,
        sessionIdSuffix: session.sessionId?.slice?.(-8),
      },
    });
    // #endregion
  }

  const ticketCreationFailed = transitionResult.ticketCreationFailed === true;
  let ticketVerificationFailed = false;
  if (transitionResult.ticketCreated && transitionResult.createdTicket && !ticketVerified) {
    // #region agent log
    debugIngest({
      runId: "proactive-debug",
      hypothesisId: "H3",
      location: "chatbotService.js:getResponse",
      message: "ticket verification failed after create",
      data: {
        state: session.ticketFlowState,
        createdTicketId: transitionResult.createdTicketId,
      },
    });
    // #endregion
    session.createdTicketId = null;
    ticketVerificationFailed = true;
    // #region agent log
    debugIngest({
      runId: "ticket-path",
      hypothesisId: "H6",
      location: "chatbotService.js:getResponse",
      message: "ticket verify failed rollback state",
      data: { ticketId: transitionResult.createdTicketId },
    });
    // #endregion
  }

  let ticketSuccessMisclaimed = false;
  let ticketSubmittedMisclaimed = false;
  const stateMismatchConfirmed =
    markers.confirmed && !["confirming", "created"].includes(stateBeforeTransition);
  const hasStateMismatch = Boolean(transitionResult.stateMismatch?.stateMismatch);
  let clientMessage = cleanMessage;

  if (hasStateMismatch) {
    clientMessage = isEnglishLanguage(currentLanguage)
      ? "I received your confirmation too early. I need to re-enter the confirmation step before I can create the ticket."
      : "Ik heb uw bevestiging te vroeg ontvangen. Ik moet eerst terug naar de bevestigingsstap voordat ik het ticket kan aanmaken.";
  }

  if (!hasStateMismatch && ticketCreationFailed) {
    clientMessage = buildTicketCreateFailureMessage(currentLanguage);
  } else if (!hasStateMismatch && ticketVerificationFailed) {
    clientMessage = buildTicketCreateFailureMessage(currentLanguage);
  } else if (
    !hasStateMismatch &&
    messageClaimsTicketWasCreated(clientMessage) &&
    !(transitionResult.ticketCreated && ticketVerified)
  ) {
    ticketSuccessMisclaimed = true;
    clientMessage = buildTicketCreateFailureMessage(currentLanguage);
    // #region agent log
    debugIngest({
      runId: "ticket-path",
      hypothesisId: "H4",
      location: "chatbotService.js:getResponse",
      message: "ticket success text without verified persist",
      data: { hadTransitionCreate: transitionResult.ticketCreated },
    });
    // #endregion
  } else if (
    !hasStateMismatch &&
    messageClaimsTicketWasSubmitted(clientMessage) &&
    !(transitionResult.ticketCreated && ticketVerified)
  ) {
    ticketSubmittedMisclaimed = true;
    clientMessage = isEnglishLanguage(currentLanguage)
      ? "I have not created your support ticket yet. Please confirm the ticket details first so I can submit it."
      : "Ik heb uw supportticket nog niet aangemaakt. Bevestig eerst de ticketgegevens, dan kan ik het indienen.";
    // #region agent log
    debugIngest({
      runId: "ticket-path",
      hypothesisId: "H13",
      location: "chatbotService.js:getResponse",
      message: "ticket submitted text without persisted ticket",
      data: { stateBeforeTransition, stateAfterTransition: session.ticketFlowState },
    });
    // #endregion
  } else if (
    !hasStateMismatch &&
    ticketVerified &&
    transitionResult.createdTicketId &&
    !clientMessage.includes(String(transitionResult.createdTicketId))
  ) {
    const info = session.collectedTicketInfo;
    const canonicalSubject = normalizeSubject(info.subject);
    const displaySubject = isEnglishLanguage(currentLanguage)
      ? canonicalSubject
      : toDutchSubjectLabel(canonicalSubject);
    const desc = info.description
      ? ` ${isEnglishLanguage(currentLanguage) ? "Details:" : "Toelichting:"} ${info.description}`
      : "";
    clientMessage = `${isEnglishLanguage(currentLanguage) ? "Ticket created" : "Ticket aangemaakt"} ${
      transitionResult.createdTicketId
    } — ${info.name}, ${info.email}, ${displaySubject}.${desc}\n\n${cleanMessage}`.trim();
  }

  clientMessage = stripMarkdownArtifacts(clientMessage);

  session.messages.push({
    role: "assistant",
    content: clientMessage,
    timestamp: new Date(),
  });

  await session.save();

  let chatCleared = false;
  if (ticketVerified && transitionResult.createdTicket) {
    const del = await ChatSession.deleteOne({ sessionId: session.sessionId });
    chatCleared = del.deletedCount === 1;
    // #region agent log
    debugIngest({
      runId: "ticket-path",
      hypothesisId: "H2",
      location: "chatbotService.js:getResponse",
      message: "session delete after verified ticket",
      data: { deletedCount: del.deletedCount },
    });
    // #endregion
  }

  const persisted = Boolean(ticketVerified && transitionResult.ticketCreated);
  // #region agent log
  debugIngest({
    runId: "proactive-debug",
    hypothesisId: "H4",
    location: "chatbotService.js:getResponse",
    message: "response outcome",
    data: {
      stateAfterTransition: session.ticketFlowState,
      persisted,
      ticketCreationFailed,
      ticketVerificationFailed,
      ticketSuccessMisclaimed,
      ticketSubmittedMisclaimed,
      stateMismatch: hasStateMismatch,
      stateBeforeTransition,
      stateMismatchConfirmed,
    },
  });
  // #endregion
  const effectiveSessionId = chatCleared ? null : session.sessionId;

  // #region agent log
  debugIngest({
    runId: "session-end-trace",
    hypothesisId: "H2",
    location: "chatbotService.js:getResponse",
    message: "final backend message snapshot",
    data: {
      chatCleared,
      preferredLanguage: session.preferredLanguage || null,
      containsDutchSessionEndText:
        clientMessage.includes("Je sessie is afgelopen") ||
        clientMessage.includes("Bedankt voor het gesprek"),
      messageTail: clientMessage.slice(-140),
    },
  });
  // #endregion

  return {
    message: clientMessage,
    resolved: !persisted,
    sessionId: effectiveSessionId,
    ticketCreated: persisted,
    ticketId: persisted ? transitionResult.createdTicketId : null,
    ticketVerified,
    chatCleared,
    ticketCreationFailed,
    ticketVerificationFailed,
    ticketSuccessMisclaimed,
    ticketSubmittedMisclaimed,
    stateMismatch: hasStateMismatch,
    expectedState: hasStateMismatch ? "confirming" : null,
    actualState: hasStateMismatch
      ? transitionResult.stateMismatch.actualState
      : null,
    ticketFlowStuck: false,
    usage: {
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    },
  };
};

const deleteChatSessionBySessionId = async (sessionId) => {
  if (!sessionId || typeof sessionId !== "string" || !sessionId.trim()) {
    return { deleted: false };
  }
  const result = await ChatSession.deleteOne({ sessionId: sessionId.trim() });
  return { deleted: result.deletedCount === 1 };
};

module.exports = { getResponse, deleteChatSessionBySessionId };
