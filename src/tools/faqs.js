const { err } = require("../auth");
const { ok, rejectUnknownArgs } = require("./common");

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for",
  "from", "get", "how", "i", "in", "is", "it", "my", "of", "on", "or", "our",
  "the", "there", "to", "we", "what", "when", "where", "which", "who", "will",
  "with", "you", "your",
]);

const SPELLING_NORMALIZATIONS = {
  programme: "program",
  programmes: "program",
  instalment: "installment",
  instalments: "installment",
  cancelled: "cancel",
  canceled: "cancel",
  practised: "practice",
  summarised: "summarize",
  counselling: "counseling",
  enquire: "inquire",
  centre: "center",
};

const SYNONYMS = {
  move: ["reschedule", "change"],
  postpone: ["reschedule"],
  shift: ["reschedule"],
  rebook: ["reschedule"],
  rescheduling: ["reschedule"],
  rescheduled: ["reschedule"],
  holiday: ["winter", "break", "pause"],
  holidays: ["winter", "break", "pause"],
  christmas: ["winter", "break"],
  december: ["winter", "break"],
  january: ["winter", "break"],
  vacation: ["pause", "break"],
  break: ["pause", "winter"],
  exam: ["pause"],
  exams: ["pause"],
  money: ["refund", "payment"],
  fee: ["payment", "refund", "discount"],
  fees: ["payment", "refund", "discount"],
  college: ["university"],
  admissions: ["university"],
  miss: ["missed"],
  absent: ["missed"],
  skip: ["missed"],
  switch: ["change"],
  replace: ["change"],
  brother: ["sibling"],
  sister: ["sibling"],
  family: ["sibling", "parent"],
  privacy: ["protected", "data"],
  private: ["protected", "data"],
  safe: ["protected"],
  sla: ["escalation", "working", "hours"],
  acknowledge: ["escalation", "sla"],
  resolve: ["escalation", "sla"],
  retention: ["discount", "renewal"],
  renew: ["renewal"],
  pay: ["payment"],
  paying: ["payment"],
  upi: ["payment"],
  card: ["payment"],
  cards: ["payment"],
  installment: ["payment", "quarterly"],
  duration: ["long", "minutes"],
  length: ["long", "minutes"],
  time: ["hours", "long", "when"],
  timings: ["hours", "when"],
  support: ["whatsapp", "contact", "coach"],
};

function normalizeToken(raw) {
  let token = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!token) return "";
  if (SPELLING_NORMALIZATIONS[token]) token = SPELLING_NORMALIZATIONS[token];
  if (token.length > 4 && token.endsWith("ing")) token = token.slice(0, -3);
  else if (token.length > 4 && token.endsWith("ies")) token = token.slice(0, -3) + "y";
  else if (token.length > 4 && token.endsWith("ed")) token = token.slice(0, -2);
  else if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) token = token.slice(0, -1);
  return token;
}

function tokenize(text, dropStopwords = false) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/1-on-1|one-on-one/g, "1on1")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const tokens = [];
  for (const w of words) {
    if (dropStopwords && STOPWORDS.has(w)) continue;
    const norm = normalizeToken(w);
    if (norm) tokens.push(norm);
  }
  return tokens;
}

function buildQueryTerms(rawQuery) {
  let queryTokens = tokenize(rawQuery, true);
  if (queryTokens.length === 0) {
    queryTokens = tokenize(rawQuery, false);
  }
  if (queryTokens.length === 0) return null;

  const queryTerms = new Map();
  for (const t of queryTokens) {
    queryTerms.set(t, Math.max(queryTerms.get(t) || 0, 1.0));
  }
  for (const rawWord of rawQuery.split(/[^a-z0-9]+/).filter(Boolean)) {
    const syns = SYNONYMS[rawWord] || SYNONYMS[normalizeToken(rawWord)];
    if (!syns) continue;
    for (const s of syns) {
      const norm = normalizeToken(s);
      if (norm) queryTerms.set(norm, Math.max(queryTerms.get(norm) || 0, 0.75));
    }
  }
  return queryTerms;
}

function scoreFaq(faq, rawQuery, queryTerms) {
  const qLower = faq.question.toLowerCase();
  const aLower = faq.answer.toLowerCase();
  const qTokens = new Set(tokenize(faq.question, false));
  const aTokens = new Set(tokenize(faq.answer, false));
  const cTokens = new Set(tokenize(faq.category, false));

  let score = 0;
  if (qLower.includes(rawQuery)) score += 10;
  else if (aLower.includes(rawQuery)) score += 5;

  for (const [term, weight] of queryTerms.entries()) {
    if (qTokens.has(term)) score += 4 * weight;
    if (aTokens.has(term)) score += 2 * weight;
    if (cTokens.has(term)) score += 1.5 * weight;
  }
  return score;
}

function handleSearchFaqs(state, caller, args) {
  const extraErr = rejectUnknownArgs(args, ["query"]);
  if (extraErr) return extraErr;

  if (typeof args.query !== "string" || !args.query.trim()) {
    return err("invalid_request", "Argument 'query' must be a non-empty string.");
  }

  const rawQuery = args.query.trim().toLowerCase().replace(/\s+/g, " ");
  const queryTerms = buildQueryTerms(rawQuery);
  if (!queryTerms) {
    return err("invalid_request", "Argument 'query' must contain searchable terms.");
  }

  const allowedAudience = caller.role === "coach" ? null : "all";
  const scored = [];
  for (const faq of state.faqs) {
    if (allowedAudience && faq.audience !== allowedAudience) continue;
    const score = scoreFaq(faq, rawQuery, queryTerms);
    if (score >= 2.0) scored.push({ faq, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.faq.updated_at.localeCompare(a.faq.updated_at) ||
      a.faq.faq_id.localeCompare(b.faq.faq_id)
  );

  const results = scored.slice(0, 5).map(({ faq }) => ({
    faq_id: faq.faq_id,
    question: faq.question,
    answer: faq.answer,
    updated_at: faq.updated_at,
  }));

  return ok({ results });
}

module.exports = { handleSearchFaqs };
