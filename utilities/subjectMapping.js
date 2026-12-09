const SUBJECT_ENGLISH_VALUES = [
  "Pricing",
  "Availability",
  "Delivery",
  "Rental Order",
  "Sale Order",
  "Custom Sale order",
  "General",
];

const SUBJECT_DUTCH_LABELS = {
  Pricing: "Prijzen",
  Availability: "Beschikbaarheid",
  Delivery: "Levering",
  "Rental Order": "Huurorder",
  "Sale Order": "Verkooporder",
  "Custom Sale order": "Maatwerk verkooporder",
  General: "Algemeen",
};

const SUBJECT_ALIAS_MAP = {
  Pricing: [
    "pricing",
    "price",
    "prijzen",
    "prijs",
    "kosten",
    "tarief",
    "tarieven",
    "1",
  ],
  Availability: [
    "availability",
    "available",
    "beschikbaarheid",
    "beschikbaar",
    "voorraad",
    "stock",
    "2",
  ],
  Delivery: ["delivery", "levering", "bezorging", "transport", "3"],
  "Rental Order": [
    "rental order",
    "rental",
    "rent",
    "huurorder",
    "huren",
    "verhuur",
    "4",
  ],
  "Sale Order": [
    "sale order",
    "sale",
    "buy",
    "purchase",
    "verkooporder",
    "kopen",
    "koop",
    "5",
  ],
  "Custom Sale order": [
    "custom sale order",
    "custom sale order",
    "custom sale",
    "custom",
    "maatwerk verkooporder",
    "maatwerk",
    "gepersonaliseerd",
    "6",
  ],
  General: ["general", "algemeen", "anders", "overig", "other", "7"],
};

const normalizeSubjectToken = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

const resolveSubjectToEnglish = (input) => {
  const normalized = normalizeSubjectToken(input);
  if (!normalized) return null;

  for (const subject of SUBJECT_ENGLISH_VALUES) {
    if (normalizeSubjectToken(subject) === normalized) return subject;
    if (normalizeSubjectToken(SUBJECT_DUTCH_LABELS[subject]) === normalized) return subject;
    const aliases = SUBJECT_ALIAS_MAP[subject] || [];
    if (aliases.some((alias) => normalizeSubjectToken(alias) === normalized)) return subject;
  }
  return null;
};

const toDutchSubjectLabel = (englishSubject) => SUBJECT_DUTCH_LABELS[englishSubject] || "Algemeen";

const getSubjectOptions = (language = "nl") => {
  const isEnglish = language === "en";
  return SUBJECT_ENGLISH_VALUES.map((subject, index) =>
    isEnglish
      ? `${index + 1}. ${subject}`
      : `${index + 1}. ${SUBJECT_DUTCH_LABELS[subject]}`
  );
};

module.exports = {
  SUBJECT_ENGLISH_VALUES,
  SUBJECT_DUTCH_LABELS,
  resolveSubjectToEnglish,
  toDutchSubjectLabel,
  getSubjectOptions,
};
