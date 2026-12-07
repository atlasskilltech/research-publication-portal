/**
 * Personal access tokens for LYRA's MCP server (/mcp) — ATLAS Agent Standard v1 §5.
 *
 * One person may hold several named tokens (one per AI tool). Only
 * sha256(token) and the last 4 characters are stored; the token itself is
 * shown ONCE when it is created. Revoke stops it on the next call. Every MCP
 * call acts AS the token's owner through the same access rules as the portal.
 */
import crypto from "node:crypto";
import { T } from "../db/tables.mjs";

export const TOKEN_PREFIX = "lyra_mcp_";
export const TOKEN_RE = /^lyra_mcp_[A-Za-z0-9_-]{40,64}$/;
export const TOKENS_PER_USER = 10;

export const generateToken = () => TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
export const hashToken = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
export const looksLikeToken = (t) => typeof t === "string" && TOKEN_RE.test(t);

export function validateTokenName(name) {
  const n = String(name ?? "").trim();
  if (!n) return { ok: false, error: "Give the token a name, e.g. Claude Code on my laptop." };
  if (n.length > 100) return { ok: false, error: "The name is at most 100 characters." };
  return { ok: true, value: n };
}

export async function createToken(db, userId, name) {
  const v = validateTokenName(name);
  if (!v.ok) throw Object.assign(new Error(v.error), { status: 422 });
  const n = await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentMcpTokens}\` WHERE user_id = ? AND revoked_at IS NULL`, [userId]);
  if (Number(n.n) >= TOKENS_PER_USER) throw Object.assign(new Error(`You already have ${TOKENS_PER_USER} active tokens. Revoke one first.`), { status: 422 });
  const token = generateToken();
  const id = crypto.randomUUID();
  await db.exec(
    `INSERT INTO \`${T.agentMcpTokens}\` (id, user_id, name, token_hash, token_last4) VALUES (?, ?, ?, ?, ?)`,
    [id, userId, v.value, hashToken(token), token.slice(-4)],
  );
  return { token, record: { id, name: v.value, last4: token.slice(-4), createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null } };
}

export async function listTokens(db, userId) {
  const rows = await db.query(
    `SELECT id, name, token_last4, created_at, last_used_at, revoked_at FROM \`${T.agentMcpTokens}\` WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
    [userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, last4: r.token_last4, createdAt: r.created_at, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at }));
}

export async function revokeToken(db, userId, id) {
  const r = await db.exec(`UPDATE \`${T.agentMcpTokens}\` SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND user_id = ? AND revoked_at IS NULL`, [id, userId]);
  return r.affectedRows > 0;
}

/** Token → { tokenId, email } of an active token, else null. Touches last_used_at. */
export async function resolveToken(db, token) {
  if (!looksLikeToken(token)) return null;
  const row = await db.one(
    `SELECT t.id, u.email FROM \`${T.agentMcpTokens}\` t JOIN \`${T.users}\` u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
    [hashToken(token)],
  );
  if (!row) return null;
  await db.exec(`UPDATE \`${T.agentMcpTokens}\` SET last_used_at = UTC_TIMESTAMP(3) WHERE id = ?`, [row.id]).catch(() => {});
  return { tokenId: row.id, email: row.email };
}
