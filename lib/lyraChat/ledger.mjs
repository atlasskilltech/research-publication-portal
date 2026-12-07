/**
 * LYRA action ledger (ATLAS Agent Standard v1 §4) — every change LYRA makes is
 * first a PROPOSAL, stored in research_agent_actions with the requester, the
 * validated arguments, a plain-English summary and an expiry. Nothing runs
 * until the SAME person confirms it (a card button, a short "yes", or the MCP
 * confirm tool). Confirm claims the row atomically (PROPOSED → RUNNING) and
 * runs the STORED arguments through the portal's own write action
 * (lib/agentApi/actions.mjs) — the same validation and permission checks as
 * the IntelligenceOS write actions (administrator or the paper's editor, never
 * on one's own paper, only the allowed status changes).
 *
 * The model never confirms: the chat engine only exposes propose_* tools.
 */
import { randomUUID } from "node:crypto";
import { T } from "../db/tables.mjs";
import { ACTIONS, actionAllowed, validateParams, ActionError, assertCanWrite, AGENT_STATUS_TRANSITIONS } from "../agentApi/actions.mjs";
import { findPaper } from "../agentApi/common.mjs";
import { agentLimits } from "./config.mjs";

/** Proposal kinds → the portal write action that carries them out. */
export const ACTION_KINDS = Object.freeze({
  add_review_note: { actionId: "add_review_note", destructive: false },
  update_submission_status: { actionId: "update_submission_status", destructive: true },
});

export const LYRA_KEY = Object.freeze({ id: null, name: "LYRA (in-app agent)", scopes: ["research.read", "research.write"] });

/** Short "yes / go ahead / confirm" message (EN + common HI). Pure. */
export function isConfirmation(text) {
  const s = String(text || "").trim().toLowerCase().replace(/[.!?,]+$/g, "");
  if (!s || s.length > 40) return false;
  return /^(yes|yes please|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|do it|proceed|go|haan|haan ji|ha|ji haan|theek hai|kar do|yes,? go ahead|yes,? do it|yes confirm)$/.test(s);
}

/** Short "no / cancel". Pure. */
export function isRejection(text) {
  const s = String(text || "").trim().toLowerCase().replace(/[.!?,]+$/g, "");
  return !!s && s.length <= 30 && /^(no|nope|cancel|stop|don't|do not|nahi|mat karo|no thanks|cancel it)$/.test(s);
}

/** Plain-English one-liner for a card and for the spoken read-back. Pure. */
export function summarize(kind, args, paper) {
  const ref = paper?.ref_id || args.id;
  if (kind === "add_review_note") return `Add a note to ${ref}: "${String(args.note).slice(0, 200)}"`;
  if (kind === "update_submission_status") return `Change ${ref} from ${paper?.status || "its current status"} to ${args.status}${args.reason ? ` (reason: ${String(args.reason).slice(0, 120)})` : ""}`;
  return `${kind} on ${ref}`;
}

const rowToCard = (r) => ({
  type: "action_card",
  id: r.id,
  kind: r.kind,
  summary: r.summary,
  status: String(r.status || "").toLowerCase(),
  args: typeof r.args === "string" ? JSON.parse(r.args) : r.args,
  result: r.result ? (typeof r.result === "string" ? JSON.parse(r.result) : r.result) : null,
  error: r.error || null,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  destructive: !!ACTION_KINDS[r.kind]?.destructive,
});

/**
 * Validate + store a proposal. → action card. Throws ActionError (400/403/404).
 */
export async function propose(db, viewer, kind, rawArgs = {}, { source = "chat", env = process.env } = {}) {
  const k = ACTION_KINDS[kind];
  if (!k) throw new ActionError(400, `Unknown action kind ${kind}`);
  const action = ACTIONS.find((a) => a.id === k.actionId);
  if (!actionAllowed(action, viewer)) throw new ActionError(403, "Your portal account can't make this change.");
  const id = String(rawArgs.id || rawArgs.submission || "").trim();
  const v = validateParams(action, { pathParams: { id }, body: rawArgs });
  if (!v.ok) throw new ActionError(400, v.error);
  const paper = await findPaper(db, v.path.id);
  await assertCanWrite(db, viewer, paper);
  if (kind === "update_submission_status") {
    const allowed = AGENT_STATUS_TRANSITIONS[paper.status] || [];
    if (paper.status === v.body.status) throw new ActionError(400, `${paper.ref_id || paper.id} is already ${paper.status}`);
    if (!allowed.includes(v.body.status)) throw new ActionError(400, `${paper.ref_id || paper.id} can't move from ${paper.status} to ${v.body.status}. Accept, reject, revision and publish decisions are made in the editorial workflow.`);
  }
  if (kind === "add_review_note" && !String(v.body.note || "").trim()) throw new ActionError(400, "The note is empty.");
  const args = { id: paper.ref_id || paper.id, ...v.body };
  const summary = summarize(kind, args, paper).slice(0, 500);
  const rowId = randomUUID();
  const ttl = agentLimits(env).proposalTtlMin;
  await db.exec(
    `INSERT INTO \`${T.agentActions}\` (id, requested_by, kind, args, summary, source, status, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, 'PROPOSED', DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MINUTE))`,
    [rowId, viewer.id, kind, JSON.stringify(args), summary, String(source).slice(0, 16), ttl],
  );
  return rowToCard(await db.one(`SELECT * FROM \`${T.agentActions}\` WHERE id = ?`, [rowId]));
}

/** The requester's most recent still-open proposal(s) (for "yes"). */
export async function latestOpen(db, viewer, { withinSec = 600, before = null } = {}) {
  const rows = await db.query(
    `SELECT * FROM \`${T.agentActions}\` WHERE requested_by = ? AND status = 'PROPOSED' AND expires_at > UTC_TIMESTAMP(3)
       AND created_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? SECOND) ${before ? "AND created_at < ?" : ""}
     ORDER BY created_at DESC LIMIT 5`,
    before ? [viewer.id, withinSec, before] : [viewer.id, withinSec],
  );
  return rows.map(rowToCard);
}

export async function listActions(db, viewer, { limit = 30 } = {}) {
  const rows = await db.query(
    `SELECT * FROM \`${T.agentActions}\` WHERE requested_by = ? ORDER BY created_at DESC LIMIT ?`,
    [viewer.id, Math.min(100, Math.max(1, Number(limit) || 30))],
  );
  return rows.map(rowToCard);
}

async function why(db, viewer, id) {
  const r = await db.one(`SELECT status, requested_by, expires_at FROM \`${T.agentActions}\` WHERE id = ?`, [id]);
  if (!r || r.requested_by !== viewer.id) return new ActionError(404, "That proposal was not found.");
  if (r.status === "PROPOSED") return new ActionError(410, "That proposal has expired. Ask me again and I'll prepare it afresh.");
  return new ActionError(409, `That proposal is already ${String(r.status).toLowerCase()}.`);
}

/**
 * Confirm: claim the row (only the requester, only while PROPOSED and not
 * expired), then run the stored arguments through the portal write action.
 */
export async function confirm(db, viewer, id) {
  const claimed = await db.exec(
    `UPDATE \`${T.agentActions}\` SET status = 'RUNNING', decided_at = UTC_TIMESTAMP(3)
      WHERE id = ? AND requested_by = ? AND status = 'PROPOSED' AND expires_at > UTC_TIMESTAMP(3)`,
    [id, viewer.id],
  );
  if (!claimed.affectedRows) throw await why(db, viewer, id);
  const row = await db.one(`SELECT * FROM \`${T.agentActions}\` WHERE id = ?`, [id]);
  const card = rowToCard(row);
  const action = ACTIONS.find((a) => a.id === ACTION_KINDS[card.kind].actionId);
  try {
    if (!actionAllowed(action, viewer)) throw new ActionError(403, "Your portal account can no longer make this change.");
    const v = validateParams(action, { pathParams: { id: card.args.id }, body: card.args });
    if (!v.ok) throw new ActionError(400, v.error);
    const r = await action.run({ db, path: v.path, query: {}, body: v.body, key: LYRA_KEY, agent: "LYRA", runId: id, viewer });
    await db.exec(`UPDATE \`${T.agentActions}\` SET status = 'DONE', result = ? WHERE id = ?`, [JSON.stringify(r.body || {}), id]);
    return { ...card, status: "done", result: r.body || {} };
  } catch (e) {
    const msg = e instanceof ActionError ? e.message : "The change could not be made.";
    await db.exec(`UPDATE \`${T.agentActions}\` SET status = 'FAILED', error = ? WHERE id = ?`, [msg.slice(0, 500), id]);
    return { ...card, status: "failed", error: msg };
  }
}

export async function cancel(db, viewer, id) {
  const r = await db.exec(
    `UPDATE \`${T.agentActions}\` SET status = 'CANCELLED', decided_at = UTC_TIMESTAMP(3) WHERE id = ? AND requested_by = ? AND status = 'PROPOSED'`,
    [id, viewer.id],
  );
  if (!r.affectedRows) throw await why(db, viewer, id);
  return { id, status: "cancelled" };
}

/** Proposals still waiting for a confirm (for activity.waitingConfirmations). */
export async function waitingCount(db, viewer = null) {
  const r = await db.one(
    `SELECT COUNT(*) AS n FROM \`${T.agentActions}\` WHERE status = 'PROPOSED' AND expires_at > UTC_TIMESTAMP(3) ${viewer ? "AND requested_by = ?" : ""}`,
    viewer ? [viewer.id] : [],
  );
  return Number(r?.n || 0);
}
