/**
 * LYRA agent settings an ADMINISTRATOR changes in the portal (ATLAS Agent
 * Standard v1 §4, §9), stored in research_agent_settings:
 *
 *   access_policy  per-role { enabled, dailyQuestions, actions, dataRead, missions }.
 *                  Wins over LYRA_ACCESS_POLICY (env), which stays the fallback
 *                  default for any role / field not saved here.
 *   full_access    { enabled } — default OFF. When ON, a SAFE action LYRA
 *                  prepares in Agent mode runs straight away (it is still on the
 *                  ledger). DESTRUCTIVE actions, voice turns, MCP / IntelligenceOS
 *                  asks and unattended missions ALWAYS wait for a confirm.
 *
 * The values are cached in-process for CACHE_MS (and refreshed after a save),
 * so the synchronous policyFor() keeps working everywhere; a process that
 * cannot read the table keeps the env / code defaults (fail-safe: Full access
 * reads as OFF).
 */
import { T } from "../db/tables.mjs";
import { ActionError } from "../agentApi/common.mjs";
import { setStoredPolicy, normalizeRolePolicy, parsePolicy, POLICY_ROLES } from "./config.mjs";

export const POLICY_KEY = "access_policy";
export const FULL_ACCESS_KEY = "full_access";
export const CACHE_MS = 30_000;

let cache = { at: 0, fullAccess: false, policy: null, loaded: false };

const parse = (v) => {
  if (v == null) return null;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return null; }
};

/** Normalise an admin-submitted policy (every role, every field). Pure. */
export function normalizePolicy(input) {
  const out = {};
  const src = input && typeof input === "object" ? input : {};
  for (const role of POLICY_ROLES) out[role] = normalizeRolePolicy(role, src[role]);
  return out;
}

/** Load (cached) settings and publish the policy to config.mjs. Never throws. */
export async function loadAgentSettings(db, { force = false, now = Date.now() } = {}) {
  if (!force && cache.loaded && now - cache.at < CACHE_MS) return cache;
  try {
    const rows = await db.query(`SELECT setting_key, value FROM \`${T.agentSettings}\` WHERE setting_key IN (?, ?)`, [POLICY_KEY, FULL_ACCESS_KEY]);
    const by = Object.fromEntries((rows || []).map((r) => [r.setting_key, parse(r.value)]));
    const policy = by[POLICY_KEY] && typeof by[POLICY_KEY] === "object" ? by[POLICY_KEY] : null;
    cache = { at: now, loaded: true, policy, fullAccess: by[FULL_ACCESS_KEY]?.enabled === true };
  } catch {
    // Table missing (migration not run yet) or DB hiccup: keep env/code defaults, Full access OFF.
    cache = { at: now, loaded: true, policy: cache.policy, fullAccess: false };
  }
  setStoredPolicy(cache.policy);
  return cache;
}

export const fullAccessOn = () => cache.fullAccess === true;

/** For tests. */
export function resetAgentSettings(next = {}) {
  cache = { at: Date.now(), loaded: true, policy: next.policy || null, fullAccess: next.fullAccess === true };
  setStoredPolicy(cache.policy);
}

/** What the admin page shows: effective policy, what is saved, Full access. */
export async function settingsView(db, env = process.env) {
  const s = await loadAgentSettings(db, { force: true });
  return { policy: parsePolicy(env, s.policy), saved: !!s.policy, fullAccess: s.fullAccess, roles: POLICY_ROLES };
}

async function put(db, key, value, viewer) {
  await db.exec(
    `INSERT INTO \`${T.agentSettings}\` (setting_key, value, updated_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)`,
    [key, JSON.stringify(value), viewer?.id || null],
  );
}

/** Save (administrators only). { policy?, fullAccess?, resetPolicy? } */
export async function saveAgentSettings(db, viewer, body = {}) {
  if (!viewer?.isAdmin) throw new ActionError(403, "Only an administrator can change LYRA's settings.");
  if (body.resetPolicy === true) {
    await db.exec(`DELETE FROM \`${T.agentSettings}\` WHERE setting_key = ?`, [POLICY_KEY]);
  } else if (body.policy && typeof body.policy === "object") {
    await put(db, POLICY_KEY, normalizePolicy(body.policy), viewer);
  }
  if (typeof body.fullAccess === "boolean") await put(db, FULL_ACCESS_KEY, { enabled: body.fullAccess }, viewer);
  return settingsView(db);
}
