/**
 * LYRA brain (ATLAS IntelligenceOS docs/AGENT_BRAIN_ARCHITECTURE.md, layer 2):
 * a snapshot of the portal — submissions by status, the editorial pipeline
 * (waiting for reviewer assignment / desk review / overdue reviews / decisions
 * / final approvals), revisions, publications and volumes — plus
 * OBSERVATIONS (what needs attention, the question to ask, the fix).
 *
 * Counts only: no titles, no names, no ids. The figures come from the same
 * rules the portal dashboard uses (lib/dashboardLogic.js summarizeAuthor /
 * summarizeReviewer / summarizeEditorial, lib/revisionLogic.js displayStatus,
 * lib/reviewLogic.js deadlineState) so LYRA and the dashboard agree.
 *
 * Scope follows the person (AGENT_BRAIN_ARCHITECTURE safety rule 5):
 *   - key on its own, Administrator → the whole portal ("organisation")
 *     (an administrator's own papers are counted as submissions but never as
 *     papers they manage, as in the app);
 *   - anyone else → "personal": their own papers as their author, their own
 *     review assignments, and — for an editor / the Program Chair — the papers
 *     they manage. An author never sees reviewer-side numbers of their paper.
 *
 * Cache: in memory per scope, rebuilt at most once per 5 minutes, single-flight
 * (concurrent readers share one build). No table is added; the portal has no
 * settings table to persist it in, and a rebuild costs a handful of COUNTs.
 */
import { T } from "../../db/tables.mjs";
import { PAPER_STATUSES } from "../../repos/paperStats.mjs";
import { summarizeAuthor, summarizeReviewer, summarizeEditorial } from "../../dashboardLogic.js";
import { REVIEWER_ROLES, deadlineState } from "../../reviewLogic.js";
import { displayStatus, RS } from "../../revisionLogic.js";
import { DEPARTMENTS } from "../common.mjs";
import { seesAll, isEditorAnywhere, requireViewer } from "../access.mjs";
import { personaInfo } from "./persona.mjs";
import { recordActivity, actorRoleOf } from "./activity.mjs";
import { plural } from "./etiquette.mjs";

export const BRAIN_VERSION = 1;
export const BRAIN_TTL_MS = 5 * 60_000;
export const STALE_HOURS = 26;
export const SCAN_CAP = 5000;
const WEEK_MS = 7 * 86_400_000;
const none = Promise.resolve([]);

const count = (list, pred) => (list || []).filter(pred).length;
const ageOver = (v, ms, now) => !!v && now.getTime() - new Date(v).getTime() > ms;

// ---------------------------------------------------------------------------
// Sections (each one can fail on its own → a gap, never a zero)
// ---------------------------------------------------------------------------

/** Submissions by status / department over a SQL scope. */
async function submissionCounts(db, where, params) {
  const [byStatus, byDept] = await Promise.all([
    db.query(`SELECT p.status AS k, COUNT(*) AS n FROM \`${T.papers}\` p WHERE ${where} GROUP BY p.status`, params),
    db.query(`SELECT p.school_code AS k, COUNT(*) AS n FROM \`${T.papers}\` p WHERE ${where} GROUP BY p.school_code`, params),
  ]);
  const status = Object.fromEntries(PAPER_STATUSES.map((s) => [s, 0]));
  for (const r of byStatus) status[r.k] = Number(r.n);
  const department = {};
  for (const r of byDept) {
    const k = r.k ? DEPARTMENTS.find((d) => d.toLowerCase() === String(r.k).toLowerCase()) || "OTHER" : "UNSPECIFIED";
    department[k] = (department[k] || 0) + Number(r.n);
  }
  return { total: byStatus.reduce((s, r) => s + Number(r.n), 0), byStatus: status, byDepartment: department };
}

/**
 * The editorial pipeline over a set of MANAGED papers (rows: id, status,
 * current_round, created_at). Pure over the loaded rows; reuses the
 * dashboard's summarizeEditorial.
 */
export function pipelineFrom({ papers, reviews, decisions, assignments, approvals, revisions, publications }, now = new Date()) {
  const s = summarizeEditorial({ papers, reviews, decisions, assignments }, now);
  const reviewerOn = new Set((assignments || []).filter((a) => REVIEWER_ROLES.includes(a.role)).map((a) => a.paper_id));
  const awaitingAssignment = (papers || []).filter((p) => p.status === "SUBMITTED" && !reviewerOn.has(p.id));
  let awaitingDesk = 0;
  for (const p of papers || []) {
    if (p.status !== "UNDER_REVIEW") continue;
    const round = p.current_round ?? 0;
    const desk = (assignments || []).filter((a) => a.paper_id === p.id && a.role === "DESK_REVIEWER");
    if (desk.some((a) => (reviews || []).find((r) => r.paper_id === p.id && r.reviewer === a.assignee && r.round === round)?.status !== "SUBMITTED")) awaitingDesk++;
  }
  const pendingApprovals = (approvals || []).filter((a) => a.status === "PENDING");
  const pubPapers = new Set((publications || []).map((p) => p.paper_id));
  const revs = (revisions || []).map((r) => ({ ...r, shown: displayStatus(r, now) }));
  return {
    workflow: {
      awaitingReviewerAssignment: awaitingAssignment.length,
      awaitingDeskReview: awaitingDesk,
      awaitingReviews: s.AWAITING_REVIEWS,
      pendingReviewReports: s.pendingReports,
      overdueReviews: s.overdueReviews,
      awaitingDecision: s.AWAITING_DECISION,
      decisionDraftsUnreleased: count(decisions, (d) => !d.released_at),
      decisionsAwaitingApproval: pendingApprovals.length,
      acceptedAwaitingPublication: count(papers, (p) => p.status === "ACCEPTED" && !pubPapers.has(p.id)),
      waitingOver7Days: {
        reviewerAssignment: count(awaitingAssignment, (p) => ageOver(p.created_at, WEEK_MS, now)),
        finalApproval: count(pendingApprovals, (a) => ageOver(a.requested_at, WEEK_MS, now)),
      },
    },
    revisions: {
      open: count(revs, (r) => [RS.REQUESTED, RS.IN_PROGRESS, RS.SUBMITTED].includes(r.status)),
      requested: count(revs, (r) => r.status === RS.REQUESTED),
      inProgress: count(revs, (r) => r.status === RS.IN_PROGRESS),
      submittedAwaitingReReview: count(revs, (r) => r.status === RS.SUBMITTED),
      underReReview: count(revs, (r) => r.status === RS.UNDER_REVIEW),
      overdue: count(revs, (r) => r.shown === RS.OVERDUE),
    },
    papersManaged: (papers || []).length,
  };
}

async function loadPipeline(db, where, params, now) {
  const papers = await db.query(
    `SELECT p.id, p.status, p.current_round, p.created_at FROM \`${T.papers}\` p WHERE ${where} ORDER BY p.created_at DESC LIMIT ?`, [...params, SCAN_CAP]);
  const ids = papers.map((p) => p.id);
  const q = (sql) => (ids.length ? db.query(sql, [ids]) : none);
  const [reviews, decisions, assignments, approvals, revisions, publications] = await Promise.all([
    q(`SELECT paper_id, reviewer, round, status FROM \`${T.reviews}\` WHERE paper_id IN (?)`),
    q(`SELECT paper_id, round, decision, released_at FROM \`${T.editorialDecisions}\` WHERE paper_id IN (?)`),
    q(`SELECT paper_id, assignee, role, due_at FROM \`${T.paperAssignments}\` WHERE paper_id IN (?)`),
    q(`SELECT paper_id, status, requested_at FROM \`${T.decisionApprovals}\` WHERE paper_id IN (?)`),
    q(`SELECT paper_id, round, status, due_at FROM \`${T.paperRevisions}\` WHERE paper_id IN (?)`),
    q(`SELECT paper_id, status FROM \`${T.publications}\` WHERE paper_id IN (?)`),
  ]);
  return { ...pipelineFrom({ papers, reviews, decisions, assignments, approvals, revisions, publications }, now), truncated: papers.length >= SCAN_CAP };
}

/** The author's and reviewer's own work (dashboard sections, counts only). */
async function myWork(db, viewer, now) {
  const myPapers = await db.query(`SELECT id, title, status, current_round, created_at FROM \`${T.papers}\` WHERE submitted_by = ?`, [viewer.id]);
  const myIds = myPapers.map((p) => p.id);
  const [myRevs, myDecs, myAssigns] = await Promise.all([
    myIds.length ? db.query(`SELECT paper_id, round, revision_type, status, due_at FROM \`${T.paperRevisions}\` WHERE paper_id IN (?)`, [myIds]) : none,
    myIds.length ? db.query(`SELECT paper_id, decision, released_at FROM \`${T.editorialDecisions}\` WHERE paper_id IN (?) AND released_at IS NOT NULL`, [myIds]) : none,
    viewer.isAuthorAccount ? none : db.query(`SELECT paper_id, assignee, role, due_at FROM \`${T.paperAssignments}\` WHERE assignee = ?`, [viewer.id]),
  ]);
  const a = summarizeAuthor({ papers: myPapers, revisions: myRevs, decisions: myDecs }, now);
  const out = {
    asAuthor: {
      ...a.counts,
      revisionsToDo: a.actionNeeded.length,
      revisionsOverdue: count(a.actionNeeded, (r) => r.status === RS.OVERDUE),
      decisionsReceived: myDecs.length,
    },
  };
  const reviewerAssigns = myAssigns.filter((x) => REVIEWER_ROLES.includes(x.role));
  if (reviewerAssigns.length) {
    const ids = [...new Set(reviewerAssigns.map((x) => x.paper_id))];
    const [rp, rr] = await Promise.all([
      db.query(`SELECT id, title, status, current_round FROM \`${T.papers}\` WHERE id IN (?)`, [ids]),
      db.query(`SELECT paper_id, reviewer, round, status FROM \`${T.reviews}\` WHERE reviewer = ? AND paper_id IN (?)`, [viewer.id, ids]),
    ]);
    out.asReviewer = summarizeReviewer({ assignments: reviewerAssigns, papers: rp, reviews: rr, viewerId: viewer.id }, now).counts;
  }
  return out;
}

async function volumeCounts(db, all) {
  const [vols, issues] = await Promise.all([
    db.query(`SELECT status AS k, COUNT(*) AS n FROM \`${T.volumes}\`${all ? "" : " WHERE status = 'PUBLISHED'"} GROUP BY status`),
    db.query(`SELECT status AS k, COUNT(*) AS n FROM \`${T.issues}\`${all ? "" : " WHERE status = 'PUBLISHED'"} GROUP BY status`),
  ]);
  const by = (rows) => Object.fromEntries(["DRAFT", "SCHEDULED", "PUBLISHED"].map((s) => [s, Number(rows.find((r) => r.k === s)?.n || 0)]));
  return { total: vols.reduce((s, r) => s + Number(r.n), 0), byStatus: by(vols), issuesByStatus: by(issues), scope: all ? "all" : "published" };
}

async function publicationCounts(db, viewer, all) {
  const publicCond = "(pb.status = 'PUBLISHED' AND i.status = 'PUBLISHED' AND v.status = 'PUBLISHED')";
  const cond = all ? "1=1" : `(${publicCond} OR p.submitted_by = ? OR p.id IN (SELECT paper_id FROM \`${T.paperAssignments}\` WHERE assignee = ? AND role = 'EDITOR'))`;
  const rows = await db.query(
    `SELECT pb.status AS k, COUNT(*) AS n FROM \`${T.publications}\` pb
       JOIN \`${T.papers}\` p ON p.id = pb.paper_id JOIN \`${T.volumes}\` v ON v.id = pb.volume_id JOIN \`${T.issues}\` i ON i.id = pb.issue_id
      WHERE ${cond} GROUP BY pb.status`, all ? [] : [viewer.id, viewer.id]);
  return { scheduled: Number(rows.find((r) => r.k === "SCHEDULED")?.n || 0), published: Number(rows.find((r) => r.k === "PUBLISHED")?.n || 0) };
}

async function achievementCounts(db) {
  const rows = await db.query(`SELECT status AS k, COUNT(*) AS n FROM \`${T.achievements}\` GROUP BY status`);
  const byStatus = Object.fromEntries(rows.map((r) => [r.k, Number(r.n)]));
  return { total: rows.reduce((s, r) => s + Number(r.n), 0), awaitingVerification: byStatus.SUBMITTED || 0, byStatus };
}

// ---------------------------------------------------------------------------
// Observations (pure): evidence or nothing — every one carries its count.
// ---------------------------------------------------------------------------

export function observationsFor(b) {
  const out = [];
  const add = (id, severity, area, count, title, question, fix) => { if (count > 0) out.push({ id, severity, area, count, title, question, fix }); };
  const w = b.workflow;
  if (w) {
    add("awaiting_reviewer_assignment", w.waitingOver7Days?.reviewerAssignment > 0 ? "high" : "medium", "workflow", w.awaitingReviewerAssignment,
      `${plural(w.awaitingReviewerAssignment, "new submission")} waiting for a reviewer${w.waitingOver7Days?.reviewerAssignment ? ` (${w.waitingOver7Days.reviewerAssignment} for more than 7 days)` : ""}`,
      "Who should desk-review or peer-review these submissions?", "Open Editorial → Submissions and assign a desk or peer reviewer.");
    add("overdue_reviews", "high", "reviews", w.overdueReviews, `${plural(w.overdueReviews, "review")} past the due date`,
      "Should the reviewers be reminded, or the papers reassigned?", "Open Review monitoring, remind the reviewers or assign another reviewer.");
    add("awaiting_desk_review", "medium", "reviews", w.awaitingDeskReview, `${plural(w.awaitingDeskReview, "paper")} waiting on a desk review`,
      "Are the desk reviews on track?", "Check the desk reviewer's due date in Review monitoring.");
    add("awaiting_decision", "medium", "decisions", w.awaitingDecision, `${plural(w.awaitingDecision, "paper")} with reviews in but no decision communicated`,
      "Is the editor ready to decide?", "Open the paper's Decision tab and draft the editorial decision.");
    add("approvals_pending", w.waitingOver7Days?.finalApproval > 0 ? "high" : "medium", "decisions", w.decisionsAwaitingApproval,
      `${plural(w.decisionsAwaitingApproval, "decision")} waiting for the Program Chair's final approval${w.waitingOver7Days?.finalApproval ? ` (${w.waitingOver7Days.finalApproval} for more than 7 days)` : ""}`,
      "Has the Program Chair seen these decisions?", "The Program Chair approves or returns them under Final approvals.");
    add("accepted_unpublished", "low", "publication", w.acceptedAwaitingPublication, `${plural(w.acceptedAwaitingPublication, "accepted paper")} not yet scheduled for publication`,
      "Which volume and issue should these go into?", "Open Publication and schedule them into an issue.");
  }
  const r = b.revisions;
  if (r) {
    add("revisions_overdue", "medium", "revisions", r.overdue, `${plural(r.overdue, "revision")} past the author's due date`,
      "Should the authors be reminded or given more time?", "Open the paper's Revisions tab and contact the author through the portal.");
    add("revisions_to_rereview", "medium", "revisions", r.submittedAwaitingReReview, `${plural(r.submittedAwaitingReReview, "revised manuscript")} waiting to be sent for re-review`,
      "Who should re-review the revised manuscripts?", "Open the paper's Revisions tab and start the re-review.");
  }
  const me = b.myWork;
  if (me?.asAuthor) {
    add("my_revisions", me.asAuthor.revisionsOverdue > 0 ? "high" : "medium", "my papers", me.asAuthor.revisionsToDo,
      `${plural(me.asAuthor.revisionsToDo, "revision")} of your own papers to submit${me.asAuthor.revisionsOverdue ? ` (${me.asAuthor.revisionsOverdue} overdue)` : ""}`,
      "Which revision should be finished first?", "Open My submissions → the paper → Revision and submit the revised manuscript.");
  }
  if (me?.asReviewer) {
    add("my_overdue_reviews", "high", "my reviews", me.asReviewer.overdue, `${plural(me.asReviewer.overdue, "of your reviews", "of your reviews")} past the due date`,
      "Can these reviews be finished today?", "Open My reviews and submit the review.");
    add("my_reviews_to_do", "medium", "my reviews", me.asReviewer.toDo - (me.asReviewer.overdue || 0), `${plural(me.asReviewer.toDo - (me.asReviewer.overdue || 0), "review")} assigned to you still to submit`,
      "Which review is due first?", "Open My reviews.");
  }
  if (b.achievements) {
    add("achievements_unverified", "low", "achievements", b.achievements.awaitingVerification, `${plural(b.achievements.awaitingVerification, "faculty achievement")} waiting to be verified`,
      "Who should verify these records?", "Open Achievements and verify or reject the submitted records.");
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b2) => rank[a.severity] - rank[b2.severity] || b2.count - a.count);
}

// ---------------------------------------------------------------------------
// Build + cache
// ---------------------------------------------------------------------------

/** Build one snapshot for `viewer` (null = the key on its own). Never throws for a section. */
export async function computeBrain(db, viewer, now = new Date()) {
  const org = seesAll(viewer);
  const gaps = [];
  const sec = async (name, fn) => {
    try { return await fn(); } catch (e) { gaps.push({ section: name, error: "could not be read" + (e?.code ? ` (${e.code})` : "") }); return undefined; }
  };
  const body = {};
  if (org) {
    body.submissions = await sec("submissions", () => submissionCounts(db, "1=1", []));
    // Managed papers: every paper for the key; an administrator never manages their own.
    const where = viewer ? "(p.submitted_by IS NULL OR p.submitted_by <> ?)" : "1=1";
    const pipe = await sec("workflow", () => loadPipeline(db, where, viewer ? [viewer.id] : [], now));
    if (pipe) { body.workflow = pipe.workflow; body.revisions = pipe.revisions; if (pipe.truncated) gaps.push({ section: "workflow", error: `only the newest ${SCAN_CAP} papers were counted` }); }
    body.publications = await sec("publications", () => publicationCounts(db, viewer, true));
    body.volumes = await sec("volumes", () => volumeCounts(db, true));
    body.achievements = await sec("achievements", () => achievementCounts(db));
    if (viewer) body.myWork = await sec("my work", () => myWork(db, viewer, now));
  } else {
    // Own papers only (as their author) — never reviewer-side numbers of them.
    body.submissions = await sec("submissions", () => submissionCounts(db, "p.submitted_by = ?", [viewer.id]));
    body.myWork = await sec("my work", () => myWork(db, viewer, now));
    const managesSome = isEditorAnywhere(viewer) || viewer.isChair;
    if (managesSome) {
      const parts = [`p.id IN (SELECT paper_id FROM \`${T.paperAssignments}\` WHERE assignee = ? AND role = 'EDITOR')`];
      const params = [viewer.id];
      if (viewer.isChair) parts.push(`p.id IN (SELECT paper_id FROM \`${T.decisionApprovals}\`)`);
      const where = `(p.submitted_by IS NULL OR p.submitted_by <> ?) AND (${parts.join(" OR ")})`;
      const pipe = await sec("workflow", () => loadPipeline(db, where, [viewer.id, ...params], now));
      if (pipe) { body.workflow = pipe.workflow; body.revisions = pipe.revisions; body.papersManaged = pipe.papersManaged; }
    }
    body.publications = await sec("publications", () => publicationCounts(db, viewer, false));
    body.volumes = await sec("volumes", () => volumeCounts(db, isEditorAnywhere(viewer)));
  }
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
  return {
    persona: personaInfo(),
    agent: "LYRA",
    version: BRAIN_VERSION,
    builtAt: now.toISOString(),
    scope: org ? "organisation" : "personal",
    gaps,
    ...body,
    observations: observationsFor(body),
    note: org
      ? "Counts only, for the whole portal. Quote live figures from the list / stats actions; this snapshot is at most 5 minutes old."
      : "Counts only, limited to your own papers, your own review assignments and the papers you manage. Other people's papers are not included.",
  };
}

/**
 * Per-scope in-memory cache: { get(db, viewer, { now }) } → snapshot with
 * builtAt / stale / building / ageSeconds. Rebuilt at most once per ttlMs;
 * concurrent callers share one build (single-flight per scope).
 */
export function createBrainCache({ ttlMs = BRAIN_TTL_MS, maxEntries = 500, build = computeBrain } = {}) {
  const entries = new Map(); // scopeKey → { snap, at, promise }
  const keyOf = (viewer) => (seesAll(viewer) ? `admin:${viewer.id}` : `user:${viewer.id}`);
  async function get(db, viewer, { now = () => new Date() } = {}) {
    requireViewer(viewer); // never an organisation brain for a call that names nobody
    const k = keyOf(viewer);
    let e = entries.get(k);
    const t = now().getTime();
    if (!e) { e = { snap: null, at: 0, promise: null }; entries.set(k, e); }
    if (!e.promise && (!e.snap || t - e.at >= ttlMs)) {
      const started = recordActivity({ kind: "brain", state: "started", title: `Rebuilding the research brain for ${actorRoleOf(viewer && { base_type: viewer.baseType, is_admin: viewer.isAdmin })}`, scopeEmail: viewer?.email || null });
      const t0 = Date.now();
      e.promise = build(db, viewer, now())
        .then((snap) => {
          e.snap = snap; e.at = now().getTime();
          recordActivity({ kind: "brain", state: "done", ref: started?.id, startedAt: started?.at, durationMs: Date.now() - t0, count: snap.observations.length, title: `Research brain rebuilt with ${plural(snap.observations.length, "observation")}`, scopeEmail: viewer?.email || null });
          return snap;
        })
        .catch((err) => {
          recordActivity({ kind: "brain", state: "failed", ref: started?.id, startedAt: started?.at, durationMs: Date.now() - t0, title: "Research brain rebuild failed", scopeEmail: viewer?.email || null });
          throw err;
        })
        .finally(() => { e.promise = null; });
      if (entries.size > maxEntries) {
        const oldest = [...entries.entries()].filter(([, v]) => !v.promise).sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) entries.delete(oldest[0]);
      }
    }
    if (e.promise) {
      if (!e.snap) await e.promise;
      else await e.promise.catch(() => {}); // a failed rebuild keeps serving the last good snapshot
    }
    const snap = e.snap;
    const ageMs = Math.max(0, now().getTime() - Date.parse(snap.builtAt));
    return { ...snap, stale: ageMs > STALE_HOURS * 3600_000, building: !!e.promise, ageSeconds: Math.round(ageMs / 1000), refreshEverySeconds: Math.round(ttlMs / 1000) };
  }
  return { get, clear: () => entries.clear(), size: () => entries.size };
}
