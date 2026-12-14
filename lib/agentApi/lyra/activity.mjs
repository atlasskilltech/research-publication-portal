/**
 * LYRA live activity (ATLAS IntelligenceOS docs/AGENT_ACTIVITY.md C2 + C4).
 *
 * No new table: the activity is DERIVED from what the portal already records —
 *   - research_agent_api_log      every IntelligenceOS call (ask_lyra = ask,
 *                                 other reads = intos, writes = action)
 *   - research_paper_activity     AGENT_NOTE_ADDED / AGENT_STATUS_CHANGED
 *                                 (agent writes in the paper audit trail)
 *   - an in-process ring          brain rebuilds and memory scans (started →
 *                                 done | failed), kept for 7 days, max 200 rows
 * plus nothing else. Titles are fixed phrases + counts + the asker's ROLE
 * ("an administrator"), never a person's name, email, question or paper title,
 * and go through scrubTitle() as a second line of defence.
 *
 * Visibility: the key on its own and administrators get the portal-wide view;
 * any other acting user sees only rows made under their own email.
 */
import crypto from "node:crypto";
import { T } from "../../db/tables.mjs";
import { LYRA_ACTION_IDS, personaInfo } from "./persona.mjs";
import { scrubTitle } from "./redact.mjs";

export const WORKING_MAX_MS = 30 * 60_000;
export const RING_MAX = 200;
export const RING_KEEP_MS = 7 * 24 * 3600_000;
export const ACTIVITY_DEFAULT_LIMIT = 30;
export const ACTIVITY_MAX_LIMIT = 100;
/** Calls that are IntelligenceOS polling itself — not shown as activity. */
export const NOISE_ACTIONS = Object.freeze(["manifest", LYRA_ACTION_IDS.activity]);
const WRITE_ACTIONS = new Set(["add_review_note", "update_submission_status"]);

// ---------------------------------------------------------------------------
// In-process ring (brain / memory builds). Best effort, never throws.
// ---------------------------------------------------------------------------
const RING_KEY = Symbol.for("rpp.lyra.activityRing");
const ring = () => (globalThis[RING_KEY] ||= []);

/** record({ kind, state, title, ref, count, durationMs, actorRole }) → the stored row (or null). */
export function recordActivity(a, now = Date.now()) {
  try {
    const r = ring();
    const at = new Date(now).toISOString();
    const id = crypto.randomUUID();
    const row = {
      id,
      kind: a.kind,
      state: a.state,
      title: scrubTitle(a.title),
      // A started row is its own ref; the done / failed row passes it back.
      ref: a.ref || (a.state === "started" ? id : null),
      count: Number.isFinite(a.count) ? a.count : null,
      durationMs: Number.isFinite(a.durationMs) ? a.durationMs : null,
      actorRole: a.actorRole || null,
      startedAt: a.state === "started" ? at : a.startedAt || null,
      endedAt: a.state === "started" ? null : at,
      link: null,
      at,
      scopeEmail: a.scopeEmail || null, // who caused it (for per-user visibility); never returned
    };
    r.unshift(row);
    const cutoff = now - RING_KEEP_MS;
    while (r.length > RING_MAX || (r.length && Date.parse(r[r.length - 1].at) < cutoff)) r.pop();
    return row;
  } catch {
    return null;
  }
}

/** Test helper. */
export const clearActivityRing = () => { ring().length = 0; };
export const ringRows = () => ring().slice();

// ---------------------------------------------------------------------------
// Pure derivation
// ---------------------------------------------------------------------------

/** IST calendar day (YYYY-MM-DD) of a time. */
export const istDay = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(t));

/** UTC instant at which the IST day containing `now` started. */
export function istDayStart(now = Date.now()) {
  const d = istDay(now); // YYYY-MM-DD in IST
  return new Date(`${d}T00:00:00+05:30`);
}

const ts = (a) => Date.parse(a?.at || a?.endedAt || a?.startedAt || "") || 0;

/** `started` rows < 30 min old with no done/failed for the same ref (C4). */
export function workingNow(rows, now = Date.now()) {
  const closed = new Set((rows || []).filter((a) => a.state !== "started" && a.ref).map((a) => a.ref));
  return (rows || []).filter((a) => a.state === "started" && now - ts(a) < WORKING_MAX_MS && !(a.ref && closed.has(a.ref)));
}

/** working if workingNow non-empty, else waiting if confirmations wait, else idle (C4). */
export function deriveStatus({ rows = [], waitingConfirmations = 0, now = Date.now() } = {}) {
  const working = workingNow(rows, now);
  const last = (rows || []).reduce((m, a) => Math.max(m, ts(a)), 0);
  return {
    state: working.length ? "working" : waitingConfirmations > 0 ? "waiting" : "idle",
    workingNow: working.map(publicRow),
    waitingConfirmations,
    lastActivityAt: last ? new Date(last).toISOString() : null,
  };
}

/** The four ring/log kinds → today's counts (C4 keys). */
export function todayCounts(rows, now = Date.now()) {
  const today = istDay(now);
  const c = { asks: 0, proposals: 0, actions: 0, missions: 0, failures: 0 };
  for (const a of rows || []) {
    const t = ts(a);
    if (!t || istDay(t) !== today) continue;
    if (a.state === "failed") c.failures += 1;
    if (a.kind === "ask" || a.kind === "intos") c.asks += Math.max(1, a.count || 1);
    else if (a.kind === "proposal") c.proposals += 1;
    else if (a.kind === "action") c.actions += 1;
    else if (a.kind === "mission") c.missions += 1;
  }
  return c;
}

/** The asker's role word for a title — never their name or email. */
export function actorRoleOf(u) {
  if (!u) return "the connecting key";
  if (u.base_type === "AUTHOR") return "an AIDC author";
  if (u.is_admin) return "an administrator";
  if (u.base_type === "STUDENT") return "a student";
  if (u.base_type === "FACULTY") return "a faculty member";
  return "a portal user";
}

const ACTION_PHRASE = {
  [LYRA_ACTION_IDS.ask]: "Answered a question",
  [LYRA_ACTION_IDS.brain]: "Shared the research brain",
  [LYRA_ACTION_IDS.memory]: "Shared the data memory",
  whoami: "Checked who is asking",
  list_submissions: "Listed submissions",
  get_submission: "Opened a submission",
  submission_stats: "Counted submissions",
  list_review_assignments: "Listed review assignments",
  list_revisions: "Listed revisions",
  list_decisions: "Listed editorial decisions",
  list_approvals: "Listed final approvals",
  list_publications: "Listed publications",
  list_volumes: "Listed volumes and issues",
  list_achievements: "Listed faculty achievements",
  achievement_stats: "Counted faculty achievements",
  list_activity: "Listed paper activity",
  list_users: "Listed portal people",
  registration_stats: "Counted AIDC registrations",
  add_review_note: "Added a review note",
  update_submission_status: "Changed a submission status",
};

/** One research_agent_api_log row (+ the asker's role) → a C4 activity row. Pure. */
export function logRowToActivity(r) {
  const action = r.action || null;
  const kind = action === LYRA_ACTION_IDS.ask ? "ask" : WRITE_ACTIONS.has(action) ? "action" : "intos";
  const status = Number(r.status);
  const state = status >= 500 ? "failed" : "done";
  const phrase = ACTION_PHRASE[action] || (action ? `Handled ${String(action).replace(/[^a-z0-9_]/gi, "").replace(/_/g, " ")}` : "Refused an unknown request");
  const refused = status >= 400 && status < 500;
  const who = r.actor_role || "the connecting key";
  const title = `${refused ? `Refused: ${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}` : phrase} for ${who} via IntelligenceOS${status >= 500 ? " (failed)" : ""}`;
  const at = r.at ? new Date(r.at).toISOString() : null;
  return {
    id: `log-${r.id}`,
    kind,
    state,
    title: scrubTitle(title),
    ref: `log-${r.id}`,
    count: 1,
    durationMs: null,
    actorRole: who,
    startedAt: at,
    endedAt: at,
    link: null,
    at,
  };
}

/** One agent write in the paper audit trail → a C4 row. Pure; no paper title, no note text. */
export function paperActivityToActivity(r) {
  const at = r.created_at ? new Date(r.created_at).toISOString() : null;
  const what = r.action === "AGENT_STATUS_CHANGED" ? "Recorded a status change in a paper's audit trail" : "Recorded a review note in a paper's audit trail";
  return {
    id: `pa-${r.id}`, kind: "action", state: "done", title: scrubTitle(`${what} for ${r.actor_role || "the connecting key"}`),
    ref: `pa-${r.id}`, count: 1, durationMs: null, actorRole: r.actor_role || "the connecting key", startedAt: at, endedAt: at, link: null, at,
  };
}

/** A row as returned to IntelligenceOS (internal fields dropped). */
export function publicRow(a) {
  const { scopeEmail, ...rest } = a;
  return rest;
}

// ---------------------------------------------------------------------------
// The lyra_activity action body
// ---------------------------------------------------------------------------

const userJoin = `LEFT JOIN \`${T.users}\` u ON u.email = l.acting_email`;

export async function buildActivity(db, viewer, { since = null, limit = ACTIVITY_DEFAULT_LIMIT, now = Date.now() } = {}) {
  const orgView = !!viewer?.isAdmin; // nobody named never gets the organisation view
  const n = Math.max(1, Math.min(ACTIVITY_MAX_LIMIT, Number(limit) || ACTIVITY_DEFAULT_LIMIT));
  const sinceDate = since ? new Date(since) : null;
  const dayStart = istDayStart(now);
  const scopeSql = orgView ? "" : " AND l.acting_email = ?";
  const scopeParams = orgView ? [] : [viewer.email];

  const recentWhere = `l.action IS NOT NULL AND l.action NOT IN (?)${scopeSql}${sinceDate ? " AND l.at > ?" : ""}`;
  const [recentRows, todayRows, notes] = await Promise.all([
    db.query(
      `SELECT l.id, l.at, l.action, l.status, u.baseType AS base_type, u.isAdmin AS is_admin, l.acting_email IS NOT NULL AS has_user
         FROM \`${T.agentApiLog}\` l ${userJoin}
        WHERE ${recentWhere}
        ORDER BY l.at DESC, l.id DESC LIMIT ?`,
      [NOISE_ACTIONS, ...scopeParams, ...(sinceDate ? [sinceDate] : []), n]),
    db.query(
      `SELECT l.action, l.status >= 500 AS failed, COUNT(*) AS n
         FROM \`${T.agentApiLog}\` l
        WHERE l.at >= ? AND l.action IS NOT NULL AND l.action NOT IN (?)${scopeSql}
        GROUP BY l.action, l.status >= 500`,
      [dayStart, NOISE_ACTIONS, ...scopeParams]),
    db.query(
      `SELECT pa.id, pa.action, pa.created_at, u.baseType AS base_type, u.isAdmin AS is_admin, pa.actor IS NOT NULL AS has_user
         FROM \`${T.paperActivity}\` pa LEFT JOIN \`${T.users}\` u ON u.id = pa.actor
        WHERE pa.action IN ('AGENT_NOTE_ADDED', 'AGENT_STATUS_CHANGED')${orgView ? "" : " AND pa.actor = ?"}${sinceDate ? " AND pa.created_at > ?" : ""}
        ORDER BY pa.created_at DESC LIMIT ?`,
      [...(orgView ? [] : [viewer.id]), ...(sinceDate ? [sinceDate] : []), n]),
  ]);

  const role = (r) => (Number(r.has_user) ? (r.base_type ? actorRoleOf(r) : "a portal user") : "the connecting key");
  const logActs = recentRows.map((r) => logRowToActivity({ ...r, actor_role: role(r) }));
  const noteActs = notes.map((r) => paperActivityToActivity({ ...r, actor_role: role(r) }));
  const ringAll = ringRows().filter((a) => orgView || a.scopeEmail === viewer.email);
  const ringRecent = ringAll.filter((a) => !sinceDate || Date.parse(a.at) > sinceDate.getTime());

  const recent = [...ringRecent, ...noteActs, ...logActs]
    .sort((a, b) => ts(b) - ts(a))
    .slice(0, n)
    .map(publicRow);

  // Today (IST): log counts from SQL (exact), plus ring + note rows of today.
  const today = { asks: 0, proposals: 0, actions: 0, missions: 0, failures: 0 };
  for (const r of todayRows) {
    const k = Number(r.n);
    if (Number(r.failed)) today.failures += k;
    if (WRITE_ACTIONS.has(r.action)) { if (!Number(r.failed)) today.actions += k; } else today.asks += k;
  }
  const extra = todayCounts(ringAll, now);
  today.failures += extra.failures;

  // Proposals in the in-app agent's ledger still waiting for the person's confirm
  // (research_agent_actions, migration 012; 0 before the migration ran).
  let waiting = 0;
  try {
    const w = await db.one(
      `SELECT COUNT(*) AS n FROM \`${T.agentActions}\` WHERE status = 'PROPOSED' AND expires_at > UTC_TIMESTAMP(3)${orgView ? "" : " AND requested_by = ?"}`,
      orgView ? [] : [viewer.id]);
    waiting = Number(w?.n || 0);
  } catch { waiting = 0; }
  const status = deriveStatus({ rows: ringAll, waitingConfirmations: waiting, now });
  if (!status.lastActivityAt || (recent[0] && ts(recent[0]) > Date.parse(status.lastActivityAt))) status.lastActivityAt = recent[0]?.at || status.lastActivityAt;

  return {
    persona: personaInfo(),
    status,
    today,
    recent,
    scope: orgView ? "organisation" : "mine",
    since: sinceDate ? sinceDate.toISOString() : null,
  };
}
