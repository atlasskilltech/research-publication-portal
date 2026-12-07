/**
 * LYRA memory + daily usage (ATLAS Agent Standard v1 §6, §9).
 *
 *   Taught rules (scope ORG): organisation rules an ADMINISTRATOR teaches
 *   ("remember: …"); injected into every prompt for everyone.
 *   Personal memory (scope USER): a person's preferences ("answer in Hindi",
 *   "I look after ISDI"). Never secrets or contact details — refused by the
 *   value filter below.
 *   Usage: questions / actions per person per IST day, claimed with one atomic
 *   upsert before the model is called; the daily limit comes from the role
 *   policy (lib/lyraChat/config.mjs).
 */
import { randomUUID } from "node:crypto";
import { T } from "../db/tables.mjs";

export const MEMORY_MAX_PER_USER = 50;
export const ORG_MAX = 100;
const SECRETISH = /\b(password|passcode|otp|token|api[ -]?key|secret|pin)\b/i;

/** Is this text safe to remember? (no secrets, emails, phone-like numbers, PAN, Aadhaar — the same rules as lib/agentApi/lyra/redact.mjs sampleValueOk). Pure. */
export function rememberable(text) {
  const s = String(text || "").trim();
  if (!s || s.length > 1000) return false;
  if (SECRETISH.test(s)) return false;
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(s)) return false;
  if (/\d{10,}/.test(s.replace(/\d{4}-\d{2}-\d{2}/g, "D").replace(/[\s-]/g, ""))) return false;
  if (/\b[A-Z]{5}\d{4}[A-Z]\b/i.test(s) || /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/.test(s)) return false;
  return true;
}

/** IST calendar day "YYYY-MM-DD". Pure. */
export function istDay(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export async function listMemory(db, viewer) {
  const [org, mine] = await Promise.all([
    db.query(`SELECT id, topic, rule, created_at FROM \`${T.agentMemory}\` WHERE scope = 'ORG' ORDER BY created_at DESC LIMIT ?`, [ORG_MAX]),
    viewer ? db.query(`SELECT id, topic, rule, created_at FROM \`${T.agentMemory}\` WHERE scope = 'USER' AND user_id = ? ORDER BY created_at DESC LIMIT ?`, [viewer.id, MEMORY_MAX_PER_USER]) : [],
  ]);
  return { org, personal: mine };
}

export async function remember(db, viewer, { scope = "USER", topic, rule }) {
  const sc = String(scope).toUpperCase() === "ORG" ? "ORG" : "USER";
  if (sc === "ORG" && !viewer?.isAdmin) throw Object.assign(new Error("Only an administrator can teach LYRA organisation rules."), { status: 403 });
  const t = String(topic || "").trim().slice(0, 120) || "note";
  const r = String(rule || "").trim();
  if (!rememberable(r)) throw Object.assign(new Error("I don't store passwords, tokens or contact details. Rephrase it without them."), { status: 400 });
  if (sc === "USER") {
    const n = await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentMemory}\` WHERE scope = 'USER' AND user_id = ?`, [viewer.id]);
    if (Number(n.n) >= MEMORY_MAX_PER_USER) throw Object.assign(new Error(`You already have ${MEMORY_MAX_PER_USER} remembered items. Ask me to forget one first.`), { status: 400 });
  }
  // Same topic → replace.
  await db.exec(`DELETE FROM \`${T.agentMemory}\` WHERE scope = ? AND topic = ? AND ${sc === "USER" ? "user_id = ?" : "user_id IS NULL"}`, sc === "USER" ? [sc, t, viewer.id] : [sc, t]);
  const id = randomUUID();
  await db.exec(`INSERT INTO \`${T.agentMemory}\` (id, scope, user_id, topic, rule, created_by) VALUES (?, ?, ?, ?, ?, ?)`, [id, sc, sc === "USER" ? viewer.id : null, t, r.slice(0, 1000), viewer?.id || null]);
  return { id, scope: sc, topic: t, rule: r };
}

export async function forget(db, viewer, { id, topic, scope = "USER" }) {
  const sc = String(scope).toUpperCase() === "ORG" ? "ORG" : "USER";
  if (sc === "ORG" && !viewer?.isAdmin) throw Object.assign(new Error("Only an administrator can remove organisation rules."), { status: 403 });
  const where = id ? "id = ?" : "topic = ?";
  const r = await db.exec(
    `DELETE FROM \`${T.agentMemory}\` WHERE scope = ? AND ${where} AND ${sc === "USER" ? "user_id = ?" : "user_id IS NULL"}`,
    sc === "USER" ? [sc, id || topic, viewer.id] : [sc, id || topic],
  );
  return { removed: r.affectedRows || 0 };
}

/**
 * Claim one question (or action) against today's limit. limit 0 = unlimited.
 * → { ok, used, limit }
 */
export async function claimUsage(db, viewer, { kind = "questions", limit = 0, now = new Date() } = {}) {
  const col = kind === "actions" ? "actions" : "questions";
  const day = istDay(now);
  if (limit > 0) {
    const r = await db.exec(
      `INSERT INTO \`${T.agentUsage}\` (user_id, day, ${col}) VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE ${col} = IF(${col} < ?, ${col} + 1, ${col})`,
      [viewer.id, day, limit],
    );
    const row = await db.one(`SELECT ${col} AS n FROM \`${T.agentUsage}\` WHERE user_id = ? AND day = ?`, [viewer.id, day]);
    // affectedRows: 1 insert, 2 update-changed, 0 update-unchanged (limit reached)
    return { ok: r.affectedRows !== 0, used: Number(row?.n || 0), limit };
  }
  await db.exec(`INSERT INTO \`${T.agentUsage}\` (user_id, day, ${col}) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE ${col} = ${col} + 1`, [viewer.id, day]);
  return { ok: true, used: null, limit: 0 };
}
