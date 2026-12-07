/**
 * LYRA MISSIONS / WATCHERS (ATLAS Agent Standard v1 §8) — a person's standing
 * instructions: a prompt + a schedule (schedule.mjs, IST) + a delivery.
 * Modelled on the reference implementation (AILA, ATLAS CRM
 * services/AgentMissionService.js).
 *
 *   1. CLAIM   the sweep (instrumentation.js, every minute) picks due missions
 *              and runs one only after ONE conditional UPDATE moved its
 *              `next_run_at` forward from NOW (`WHERE next_run_at <= now`).
 *              The due date is the lock: several app processes never run a
 *              mission twice, and a missed run is skipped, never replayed.
 *   2. RUN     the prompt goes through the same agent as the chat
 *              (engine.ask) with `mission: true` — READ-ONLY (no proposals,
 *              no memory writes), AS THE MISSION'S OWNER (their access scope,
 *              their role policy at run time).
 *   3. DELIVER a WATCHER (`only_when_alert`) delivers nothing on a quiet run.
 *              Otherwise: an email to the owner and / or the in-app inbox
 *              (research_agent_mission_runs.seen_at, shown on /lyra).
 *   4. RECORD  every run (status, alert, summary, answer); the last RUNS_KEPT
 *              per mission are kept.
 *
 * Nothing here throws into the sweep.
 */
import { randomUUID } from "node:crypto";
import { T } from "../db/tables.mjs";
import { ActionError } from "../agentApi/common.mjs";
import { normalizeSchedule, nextRun, describeSchedule } from "./schedule.mjs";
import { recordActivity } from "../agentApi/lyra/activity.mjs";

export const RUNS_KEPT = 30;
export const MAX_PER_SWEEP = 5;
export const PROMPT_MAX = 1500;
export const NAME_MAX = 120;
export const ANSWER_MAX = 60_000;

const bool = (v, d) => (typeof v === "boolean" ? v : v === 1 || v === "1" ? true : v === 0 || v === "0" ? false : d);

/** Validate a create / edit body. → normalized mission fields. Throws ActionError(400). Pure. */
export function validateMission(input = {}, { partial = false } = {}) {
  const out = {};
  if (!partial || input.name !== undefined) {
    out.name = String(input.name || "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
    if (!out.name) out.name = String(input.prompt || "Mission").replace(/\s+/g, " ").trim().slice(0, 60) || "Mission";
  }
  if (!partial || input.prompt !== undefined) {
    const p = String(input.prompt || "").trim();
    if (!p) throw new ActionError(400, "Tell LYRA what the mission should check or report.");
    if (p.length > PROMPT_MAX) throw new ActionError(400, `A mission prompt is at most ${PROMPT_MAX} characters.`);
    out.prompt = p;
  }
  if (!partial || input.schedule !== undefined) out.schedule = normalizeSchedule(input.schedule);
  if (!partial || input.deliverEmail !== undefined) out.deliverEmail = bool(input.deliverEmail, true);
  if (!partial || input.deliverInApp !== undefined) out.deliverInApp = bool(input.deliverInApp, true);
  if (!partial || input.onlyWhenAlert !== undefined) out.onlyWhenAlert = bool(input.onlyWhenAlert, false);
  if (!partial || input.enabled !== undefined) out.enabled = bool(input.enabled, true);
  return out;
}

const iso = (v) => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const parseJson = (v) => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return {}; } })() : v || {});

/** DB row → API shape. Pure. */
export function rowToMission(r) {
  const schedule = normalizeSchedule(parseJson(r.schedule));
  return {
    id: r.id,
    name: r.name,
    prompt: r.prompt,
    schedule,
    scheduleText: describeSchedule(schedule),
    deliverEmail: !!Number(r.deliver_email),
    deliverInApp: !!Number(r.deliver_inapp),
    onlyWhenAlert: !!Number(r.only_when_alert),
    enabled: !!Number(r.enabled),
    nextRunAt: iso(r.next_run_at),
    lastRunAt: iso(r.last_run_at),
    lastStatus: r.last_status || null,
    lastSummary: r.last_summary || null,
    createdAt: iso(r.created_at),
  };
}

const rowToRun = (r, name = null) => ({
  id: r.id,
  missionId: r.mission_id,
  missionName: name ?? r.mission_name ?? null,
  startedAt: iso(r.started_at),
  finishedAt: iso(r.finished_at),
  status: r.status,
  alert: !!Number(r.alert),
  delivered: !!Number(r.delivered),
  summary: r.summary || "",
  answer: r.answer || "",
  error: r.error || null,
  seen: !!r.seen_at,
});

async function ownMission(db, viewer, id) {
  const r = await db.one(`SELECT * FROM \`${T.agentMissions}\` WHERE id = ? AND user_id = ?`, [String(id || ""), viewer.id]);
  if (!r) throw new ActionError(404, "That mission was not found.");
  return r;
}

export async function listMissions(db, viewer) {
  const rows = await db.query(`SELECT * FROM \`${T.agentMissions}\` WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`, [viewer.id]);
  return rows.map(rowToMission);
}

export async function createMission(db, viewer, policy, input, { now = new Date() } = {}) {
  const max = Number(policy?.missions || 0);
  if (max <= 0) throw new ActionError(403, "Missions are switched off for your role. Ask a portal administrator.");
  const m = validateMission(input);
  const n = await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentMissions}\` WHERE user_id = ?`, [viewer.id]);
  if (Number(n?.n || 0) >= max) throw new ActionError(400, `You already have ${max} missions — the most your role allows. Delete one first.`);
  const id = randomUUID();
  await db.exec(
    `INSERT INTO \`${T.agentMissions}\` (id, user_id, name, prompt, schedule, deliver_email, deliver_inapp, only_when_alert, enabled, next_run_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, viewer.id, m.name, m.prompt, JSON.stringify(m.schedule), m.deliverEmail ? 1 : 0, m.deliverInApp ? 1 : 0, m.onlyWhenAlert ? 1 : 0, m.enabled ? 1 : 0, nextRun(m.schedule, now)],
  );
  return rowToMission(await db.one(`SELECT * FROM \`${T.agentMissions}\` WHERE id = ?`, [id]));
}

/** Edit / pause / resume (owner only). A schedule change or a resume recomputes the next run from now. */
export async function updateMission(db, viewer, id, input, { now = new Date() } = {}) {
  const cur = await ownMission(db, viewer, id);
  const m = validateMission(input, { partial: true });
  const sets = [];
  const params = [];
  const col = { name: "name", prompt: "prompt", deliverEmail: "deliver_email", deliverInApp: "deliver_inapp", onlyWhenAlert: "only_when_alert", enabled: "enabled" };
  for (const [k, c] of Object.entries(col)) {
    if (m[k] === undefined) continue;
    sets.push(`${c} = ?`);
    params.push(typeof m[k] === "boolean" ? (m[k] ? 1 : 0) : m[k]);
  }
  const schedule = m.schedule || normalizeSchedule(parseJson(cur.schedule));
  if (m.schedule) { sets.push("schedule = ?"); params.push(JSON.stringify(m.schedule)); }
  if (m.schedule || (m.enabled === true && !Number(cur.enabled))) { sets.push("next_run_at = ?"); params.push(nextRun(schedule, now)); }
  if (sets.length) await db.exec(`UPDATE \`${T.agentMissions}\` SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`, [...params, cur.id, viewer.id]);
  return rowToMission(await db.one(`SELECT * FROM \`${T.agentMissions}\` WHERE id = ?`, [cur.id]));
}

export async function deleteMission(db, viewer, id) {
  const r = await db.exec(`DELETE FROM \`${T.agentMissions}\` WHERE id = ? AND user_id = ?`, [String(id || ""), viewer.id]);
  if (!r.affectedRows) throw new ActionError(404, "That mission was not found.");
  return { removed: true };
}

/** The person's mission results (the in-app inbox). */
export async function listRuns(db, viewer, { missionId = null, limit = 30 } = {}) {
  const lim = Math.min(100, Math.max(1, Number(limit) || 30));
  const rows = await db.query(
    `SELECT r.*, m.name AS mission_name FROM \`${T.agentMissionRuns}\` r JOIN \`${T.agentMissions}\` m ON m.id = r.mission_id
      WHERE r.user_id = ? ${missionId ? "AND r.mission_id = ?" : ""} ORDER BY r.started_at DESC LIMIT ?`,
    missionId ? [viewer.id, missionId, lim] : [viewer.id, lim],
  );
  return rows.map((r) => rowToRun(r));
}

export async function unseenCount(db, viewer) {
  const r = await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentMissionRuns}\` WHERE user_id = ? AND seen_at IS NULL AND delivered = 1`, [viewer.id]);
  return Number(r?.n || 0);
}

export async function markSeen(db, viewer, ids = null) {
  const list = Array.isArray(ids) ? ids.map(String).slice(0, 200) : null;
  if (list && !list.length) return { marked: 0 };
  const r = await db.exec(
    `UPDATE \`${T.agentMissionRuns}\` SET seen_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND seen_at IS NULL ${list ? "AND id IN (?)" : ""}`,
    list ? [viewer.id, list] : [viewer.id],
  );
  return { marked: r.affectedRows || 0 };
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** One-line summary of an answer. Pure. */
export function summaryOf(text, max = 300) {
  const s = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/^\s*\|.*\|\s*$/gm, " ").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > 80 ? cut.slice(0, end + 1) : `${cut}…`;
}

/** The mission email. Pure. Tables in the answer become plain lines; the person opens LYRA for the rest. */
export function missionEmail(mission, run, siteUrl) {
  const link = `${String(siteUrl || "").replace(/\/+$/, "")}/lyra?panel=missions`;
  const body = String(run.answer || "").trim();
  const subject = `LYRA mission: ${mission.name}${run.alert ? " — needs attention" : ""}`.slice(0, 180);
  const text = `${mission.name}\n${describeSchedule(mission.schedule)}\n\n${body}\n\nOpen in LYRA: ${link}\n\n(LYRA missions are read-only: nothing in the portal was changed.)`;
  const html = `<p style="font-size:12px;color:#5b6176">${esc(describeSchedule(mission.schedule))}</p><h2 style="font-size:16px;margin:4px 0 12px">${esc(mission.name)}</h2>` +
    `<div style="white-space:pre-wrap;font-size:14px;line-height:1.5">${esc(body)}</div>` +
    `<p><a href="${esc(link)}">Open in LYRA</a></p><p style="color:#5b6176;font-size:12px">LYRA missions are read-only: nothing in the portal was changed.</p>`;
  return { subject, text, html };
}

/**
 * Run one mission row (already claimed, or a "Run now"). deps:
 *   { db, ask, viewerFor(email), sendEmail(msg), policyFor(viewer), siteUrl, now }
 * → the run (API shape).
 */
export async function runMission(row, deps) {
  const { db, ask, viewerFor, sendEmail, policyFor, siteUrl, now = new Date() } = deps;
  const mission = rowToMission(row);
  const runId = randomUUID();
  await db.exec(`INSERT INTO \`${T.agentMissionRuns}\` (id, mission_id, user_id, status) VALUES (?, ?, ?, 'running')`, [runId, mission.id, row.user_id]);
  let ownerEmail = null;
  const run = { id: runId, missionId: mission.id, status: "running", alert: false, delivered: false, summary: "", answer: "", error: null };
  try {
    const owner = await db.one(`SELECT email, status FROM \`${T.users}\` WHERE id = ?`, [row.user_id]);
    ownerEmail = owner?.email || null;
    const viewer = owner && owner.status === "ACTIVE" ? await viewerFor(owner.email).catch(() => null) : null;
    if (!viewer) throw Object.assign(new Error("The mission's owner can no longer use the portal."), { skip: true });
    const policy = policyFor(viewer);
    if (!policy.enabled || !(policy.missions > 0)) throw Object.assign(new Error("Missions are switched off for the owner's role."), { skip: true });
    const r = await ask({ db, viewer, question: mission.prompt, mission: true, source: "mission", now });
    run.answer = String(r.answer || "").slice(0, ANSWER_MAX);
    run.summary = summaryOf(run.answer);
    run.alert = !!r.alert;
    if (mission.onlyWhenAlert && !run.alert) {
      run.status = "quiet";
    } else {
      let emailed = false;
      if (mission.deliverEmail && owner.email) {
        const e = await sendEmail({ to: owner.email, ...missionEmail(mission, run, siteUrl), purpose: "lyra-mission", key: `lyra-mission-${runId}` }).catch(() => ({ ok: false }));
        emailed = !!e?.ok;
      }
      run.delivered = !!(mission.deliverInApp || emailed);
      run.status = mission.deliverEmail && !emailed && !mission.deliverInApp ? "failed" : "done";
      if (run.status === "failed") run.error = "The email could not be sent.";
    }
  } catch (e) {
    run.status = e?.skip ? "skipped" : "failed";
    run.error = String(e?.message || "The mission could not run.").slice(0, 500);
  }
  await db.exec(
    `UPDATE \`${T.agentMissionRuns}\` SET status = ?, alert = ?, delivered = ?, summary = ?, answer = ?, error = ?, finished_at = UTC_TIMESTAMP(3),
            seen_at = ${run.delivered && mission.deliverInApp ? "NULL" : "UTC_TIMESTAMP(3)"} WHERE id = ?`,
    [run.status, run.alert ? 1 : 0, run.delivered ? 1 : 0, run.summary.slice(0, 500), run.answer, run.error, runId],
  ).catch(() => {});
  await db.exec(
    `UPDATE \`${T.agentMissions}\` SET last_run_at = UTC_TIMESTAMP(3), last_status = ?, last_summary = ? WHERE id = ?`,
    [run.status, (run.error || run.summary || "").slice(0, 500), mission.id],
  ).catch(() => {});
  recordActivity({ kind: "mission", state: run.status === "failed" ? "failed" : "done", title: `A scheduled mission ran (${run.status}${run.alert && run.status === "done" ? ", needs attention" : ""})`, scopeEmail: ownerEmail });
  // Keep the last RUNS_KEPT runs per mission.
  await db.exec(
    `DELETE FROM \`${T.agentMissionRuns}\` WHERE mission_id = ? AND id NOT IN (SELECT id FROM (SELECT id FROM \`${T.agentMissionRuns}\` WHERE mission_id = ? ORDER BY started_at DESC LIMIT ?) keep)`,
    [mission.id, mission.id, RUNS_KEPT],
  ).catch(() => {});
  return { ...run, missionName: mission.name };
}

/** "Run now" (owner only) — counts as one of the owner's questions for today (the route claims it). */
export async function runNow(db, viewer, id, deps) {
  const row = await ownMission(db, viewer, id);
  return runMission(row, { ...deps, db });
}

let sweeping = false;

/**
 * One sweep: due missions, each CLAIMED by moving next_run_at forward from now
 * in one conditional UPDATE (the lock), then run. → { claimed, ran: [...] }
 */
export async function sweepMissions(deps) {
  const { db, now = new Date(), limit = MAX_PER_SWEEP } = deps;
  if (sweeping) return { claimed: 0, ran: [], reason: "busy" };
  sweeping = true;
  const ran = [];
  try {
    const due = await db.query(
      `SELECT * FROM \`${T.agentMissions}\` WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT ?`,
      [now, Math.max(1, limit)],
    );
    for (const row of due) {
      const schedule = normalizeSchedule(parseJson(row.schedule));
      const next = nextRun(schedule, now);
      const claim = await db.exec(
        `UPDATE \`${T.agentMissions}\` SET next_run_at = ? WHERE id = ? AND enabled = 1 AND next_run_at <= ?`,
        [next, row.id, now],
      );
      if (!claim?.affectedRows) continue; // another process has it
      ran.push(await runMission(row, deps).catch((e) => ({ missionId: row.id, status: "failed", error: e?.message })));
    }
  } catch (e) {
    return { claimed: ran.length, ran, error: e?.code || e?.message };
  } finally {
    sweeping = false;
  }
  return { claimed: ran.length, ran };
}
