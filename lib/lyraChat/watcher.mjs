/**
 * LYRA watcher (ATLAS Agent Standard v1 §8) — an unattended, READ-ONLY daily
 * check that only speaks when something needs attention.
 *
 * Opt-in: LYRA_WATCHER=on. Once a day at LYRA_WATCHER_HOUR (IST, default 9),
 * for every active administrator, LYRA builds the organisation brain and — only
 * when there are observations at or above LYRA_WATCHER_MIN_SEVERITY (default
 * medium) — emails a short digest (titles + suggested fixes + a link to LYRA).
 * Nothing in the portal is changed. Each digest is recorded on the action
 * ledger (kind "watcher_digest", status DONE), which also makes the send
 * idempotent per person per IST day across app processes (+ MySQL GET_LOCK).
 *
 * Scheduled from instrumentation.js (Node runtime only).
 */
import { randomUUID } from "node:crypto";
import { T } from "../db/tables.mjs";
import { istDay } from "./store.mjs";

export const LOCK = "research_lyra_watcher";
const RANK = { high: 0, medium: 1, low: 2 };

export function watcherConfig(env = process.env) {
  const hour = Number(env.LYRA_WATCHER_HOUR);
  return {
    enabled: String(env.LYRA_WATCHER || "").toLowerCase() === "on",
    hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9,
    minSeverity: ["high", "medium", "low"].includes(env.LYRA_WATCHER_MIN_SEVERITY) ? env.LYRA_WATCHER_MIN_SEVERITY : "medium",
  };
}

/** IST hour of `now`. Pure. */
export const istHour = (now = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(now));

/** Observations worth an alert. Pure. */
export const alertable = (observations, minSeverity = "medium") => (observations || []).filter((o) => (RANK[o.severity] ?? 9) <= RANK[minSeverity]);

/** Digest email for one person. Pure. */
export function digest(observations, siteUrl) {
  const lines = observations.map((o) => `• ${o.title}\n  → ${o.fix}`);
  const text = `LYRA noticed ${observations.length} thing${observations.length === 1 ? "" : "s"} in the Research Publication portal that need attention:\n\n${lines.join("\n\n")}\n\nAsk LYRA for details: ${siteUrl}/lyra\n\n(LYRA's daily watcher is read-only: nothing was changed.)`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = `<p>LYRA noticed <b>${observations.length}</b> thing${observations.length === 1 ? "" : "s"} in the Research Publication portal that need attention:</p><ul>${observations.map((o) => `<li><b>${esc(o.title)}</b><br>${esc(o.fix)}</li>`).join("")}</ul><p><a href="${esc(siteUrl)}/lyra">Ask LYRA for details</a></p><p style="color:#5b6176;font-size:12px">LYRA's daily watcher is read-only: nothing was changed.</p>`;
  return { subject: `LYRA: ${observations.length} item${observations.length === 1 ? "" : "s"} need attention`, text, html };
}

/**
 * One pass. deps: { db, brainFor(viewer), viewerFor(email), sendEmail(msg), siteUrl, now, env }
 * → { ran, sent, skipped }
 */
export async function runWatcher({ db, brainFor, viewerFor, sendEmail, siteUrl, now = new Date(), env = process.env, force = false }) {
  const cfg = watcherConfig(env);
  if (!cfg.enabled && !force) return { ran: false, reason: "off" };
  if (!force && istHour(now) < cfg.hour) return { ran: false, reason: "not yet" };
  const lock = await db.one("SELECT GET_LOCK(?, 0) AS got", [LOCK]).catch(() => null);
  if (!lock || Number(lock.got) !== 1) return { ran: false, reason: "locked" };
  const day = istDay(now);
  let sent = 0, skipped = 0;
  try {
    const admins = await db.query(`SELECT id, email FROM \`${T.users}\` WHERE isAdmin = 1 AND status = 'ACTIVE' AND (baseType IS NULL OR baseType <> 'AUTHOR')`);
    for (const a of admins) {
      const done = await db.one(`SELECT 1 AS x FROM \`${T.agentActions}\` WHERE requested_by = ? AND kind = 'watcher_digest' AND JSON_UNQUOTE(JSON_EXTRACT(args, '$.day')) = ? LIMIT 1`, [a.id, day]);
      if (done) { skipped++; continue; }
      const viewer = await viewerFor(a.email).catch(() => null);
      if (!viewer) { skipped++; continue; }
      const brain = await brainFor(viewer);
      const obs = alertable(brain?.observations, cfg.minSeverity);
      const r = obs.length ? await sendEmail({ to: a.email, ...digest(obs, siteUrl), purpose: "lyra-watcher", key: `lyra-watcher-${day}-${a.id}` }) : { ok: true, quiet: true };
      await db.exec(
        `INSERT INTO \`${T.agentActions}\` (id, requested_by, kind, args, summary, source, status, result, expires_at, decided_at)
         VALUES (?, ?, 'watcher_digest', ?, ?, 'watcher', 'DONE', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [randomUUID(), a.id, JSON.stringify({ day }), obs.length ? `Daily watcher: ${obs.length} item(s) emailed` : "Daily watcher: nothing needed attention", JSON.stringify({ emailed: !!obs.length && !!r?.ok, items: obs.length })],
      );
      if (obs.length && r?.ok) sent++;
    }
  } finally {
    await db.one("SELECT RELEASE_LOCK(?) AS r", [LOCK]).catch(() => {});
  }
  return { ran: true, sent, skipped, day };
}
