/**
 * LYRA redaction rules — PURE (no I/O), so every rule is unit-tested
 * (scripts/test-lyra-logic.mjs).
 *
 * Column classification follows ATLAS IntelligenceOS
 * docs/AGENT_ETIQUETTE_AND_MEMORY.md Part B1 + Amendment 1 (match on TOKENS,
 * not raw regexes) + Amendment 2 ("session" alone is an academic term), plus
 * the portal's own extra-sensitive columns (spec: "repo-specific extra
 * sensitive columns stay as added"):
 *   - person references (assignee, reviewer, actor, submitted_by, user_id …)
 *     → personal: type + fill rate only. Reviewer identity and user ids must
 *     never leave the portal.
 *   - free text (comments, confidential notes, summaries, abstracts, titles,
 *     instructions …) → text: type + fill rate only. Confidential reviewer
 *     comments and decision notes must never leave the portal.
 *   - file names / storage keys / nonces / verifiers → secret (never read).
 *
 * Values are kept ONLY for low-cardinality vocabulary columns (enum, or a
 * short column named …status / …type / …role / …code …) and only when each
 * value passes the value-level filter (no email, no ≥ 8-digit number, no
 * Aadhaar / PAN, ≤ 80 characters).
 */

// Amendment 1: SECRET tokens (never selected / read), plus adjacent pairs.
const SECRET_TOKENS = new Set(["password", "passwd", "pwd", "pass", "token", "secret", "apikey", "otp", "hash", "salt", "cookie", "credential", "credentials", "aadhaar", "aadhar", "pan", "bank", "ifsc", "salary", "ctc", "dob", "birth", "birthdate"]);
const SECRET_PAIRS = [["api", "key"], ["access", "key"], ["private", "key"], ["account", "number"]];
// Portal extras: file names / storage keys are never returned by the API; OAuth nonces / PKCE verifiers.
const SECRET_EXTRA = new Set(["filename", "storage", "nonce", "verifier", "sha256", "last4"]);
// Amendment 1: PERSONAL tokens (type + fill only).
const PERSONAL_TOKENS = new Set(["email", "mail", "phone", "mobile", "contact", "address", "pincode", "whatsapp"]);
const PERSON_WORDS = new Set(["first", "last", "middle", "full", "father", "mother", "guardian", "parent", "student", "applicant", "candidate", "employee", "user", "contact", "person", "spouse", "nominee"]);
// Portal extras: who did / owns something (user ids, reviewer identity) and network identifiers.
const PERSON_REF_TOKENS = new Set(["assignee", "reviewer", "actor", "author", "authors", "user", "userid", "by", "subject", "ip", "orcid", "roll", "rollno", "application", "applicationno", "supabase", "location", "organization", "designation", "phone"]);
// Portal extras: free text that may hold confidential or personal content.
const TEXT_TOKENS = new Set(["comment", "comments", "confidential", "note", "notes", "summary", "abstract", "instructions", "strengths", "weaknesses", "responses", "response", "detail", "details", "description", "title", "keywords", "message", "body", "text", "reason", "url", "path", "doi", "agent", "run"]);

/** "fatherMobileNo" → ["father", "mobile", "no"]; splits on _ - . spaces and camelCase. */
export function fieldTokens(name) {
  return String(name ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Spec classification only (Amendment 1 + 2): "secret" | "personal" | null.
 * Exported separately so the spec's own test cases are checked verbatim.
 */
export function classifySpec(name) {
  const t = fieldTokens(name);
  if (t.some((x) => SECRET_TOKENS.has(x))) return "secret";
  for (let i = 0; i + 1 < t.length; i++) if (SECRET_PAIRS.some(([a, b]) => t[i] === a && t[i + 1] === b)) return "secret";
  // Amendment 2: session is secret only together with token / key / cookie / secret / data.
  if (t.some((x) => x === "session" || x === "sess") && t.some((x) => ["token", "key", "cookie", "secret", "data"].includes(x))) return "secret";
  if (t.some((x) => PERSONAL_TOKENS.has(x))) return "personal";
  const joined = t.join("");
  if (["name", "fullname", "username"].includes(joined)) return "personal";
  for (let i = 1; i < t.length; i++) if (t[i] === "name" && PERSON_WORDS.has(t[i - 1])) return "personal";
  return null;
}

/**
 * Full classification used by the memory scan → "secret" | "personal" | "text" | null.
 *   secret   never selected, not even for a fill rate
 *   personal type + fill rate only (person names, contact details, user ids, reviewer identity)
 *   text     type + fill rate only (free text: comments, notes, titles …)
 *   null     ordinary column (values kept only if it is a vocabulary column, see keepsValues)
 */
export function classifyColumn(name) {
  const spec = classifySpec(name);
  if (spec === "secret") return "secret";
  const t = fieldTokens(name);
  if (t.some((x) => SECRET_EXTRA.has(x))) return "secret";
  if (spec === "personal") return "personal";
  if (t.some((x) => TEXT_TOKENS.has(x))) return "text";
  if (t.some((x) => PERSON_REF_TOKENS.has(x))) return "personal";
  // name / full_name on a person row; "name" alone is already personal above.
  if (t.length && t[t.length - 1] === "name" && t.length <= 2 && !["program", "school", "company", "course", "volume", "issue", "conference"].includes(t[0])) return "personal";
  return null;
}

/** Last-token vocabulary words: a short column ending in one of these is a vocabulary. */
const VOCAB_LAST = new Set(["status", "state", "type", "role", "decision", "recommendation", "stage", "kind", "category", "code", "conference", "method", "action", "slot", "provider", "prefix", "source", "purpose", "year", "round", "level", "mode", "affiliation", "public", "corresponding", "admin"]);
const STRINGISH = new Set(["varchar", "char", "enum", "set"]);
const NUMERIC_VOCAB = new Set(["tinyint", "smallint", "int", "year", "boolean", "bit"]);

/**
 * May the scan keep sampled VALUES of this column? Only enums and short
 * vocabulary columns (…status, …type, …role, school_code, year, round …)
 * that are not secret / personal / text. Ids, hashes and keys never qualify.
 */
export function keepsValues({ name, dataType, maxLength = null }) {
  if (classifyColumn(name)) return false;
  const t = fieldTokens(name);
  const last = t[t.length - 1];
  if (["id", "key", "hash", "uuid", "uid"].includes(last)) return false;
  const type = String(dataType || "").toLowerCase();
  if (type === "enum") return true;
  if (!VOCAB_LAST.has(last)) return false;
  if (STRINGISH.has(type)) return maxLength == null || Number(maxLength) <= 64;
  return NUMERIC_VOCAB.has(type);
}

/** A sampled value may be kept: not an email, phone (≥ 8 digits), Aadhaar / PAN, and ≤ 80 chars. */
export function sampleValueOk(v) {
  if (v === null || v === undefined) return false;
  const s = String(v);
  if (!s.trim() || s.length > 80) return false;
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(s)) return false;
  if ((s.match(/\d/g) || []).length >= 8 && !/^\d{4}-\d{2}-\d{2}/.test(s)) return false;
  if (/\b[A-Z]{5}\d{4}[A-Z]\b/i.test(s)) return false;
  if (/(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/.test(s)) return false;
  return true;
}

/**
 * Activity titles (AGENT_ACTIVITY.md C2): one plain line, ≤ 140 chars, with
 * emails, phone-like numbers, 6+ digit runs, Aadhaar / PAN patterns removed.
 * Titles are built from fixed phrases + counts + a role word, never from a
 * person's values; this scrubber is the second line of defence.
 */
export function scrubTitle(s, max = 140) {
  return String(s ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/(?<![\w])(?:\+?\d[\d\s().-]{6,}\d)(?![\w])/g, (m) => (m.replace(/\D/g, "").length >= 8 && !/^\d{4}-\d{2}-\d{2}$/.test(m.trim()) ? "[number]" : m))
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, "[id]")
    .replace(/\d{6,}/g, "[number]")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}
