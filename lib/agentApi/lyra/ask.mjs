/**
 * ask_lyra — LYRA answers a plain-language question for IntelligenceOS.
 *
 * The portal has NO language-model integration, so LYRA answers
 * DETERMINISTICALLY: the question is matched to topics (a reference ID,
 * reviews, revisions, decisions, publications, achievements, submissions,
 * "who am I", or a general "what needs attention"), the matching read-only
 * Agent API actions are run AS THE ACTING USER (same `allow` rules and SQL
 * scope as calling them directly), and the answer is composed from their
 * numbers only. It never invents a figure, never writes, never proposes a
 * change, and says plainly when a topic is not available to the person.
 *
 * Etiquette (AGENT_ETIQUETTE_AND_MEMORY.md Part A): the greeting uses the
 * person's zone from X-IntelligenceOS-Timezone (IST otherwise) and is returned
 * separately so IntelligenceOS greets only at the start of a conversation;
 * numbers use Indian grouping; no personal contact details ever.
 */
import { REF_PATTERN } from "../../paperRef.mjs";
import { DECISION_LABEL } from "../../decisionLogic.js";
import { ActionError } from "../common.mjs";
import { personaInfo } from "./persona.mjs";
import { greetLine, localTimeText, resolveTimeZone, fmtNum, plural } from "./etiquette.mjs";

export const QUESTION_MAX = 2000;

const TOPICS = [
  { id: "reviews", re: /\b(review|reviews|reviewer|reviewers|overdue|deadline|desk|peer)\b/i },
  { id: "revisions", re: /\brevis/i },
  { id: "decisions", re: /\b(decision|decisions|decide|accept|accepted|reject|rejected|approv\w*|program chair)\b/i },
  { id: "publications", re: /\b(publish\w*|publication\w*|volume\w*|issue|issues|journal|doi)\b/i },
  { id: "achievements", re: /\b(achievement\w*|grant\w*|award\w*|fellowship\w*|consultanc\w*)\b/i },
  { id: "submissions", re: /\b(submission\w*|papers?|status|statuses|how many|count|department\w*|school\w*)\b/i },
  { id: "me", re: /\b(who am i|my roles?|my access|what can i see)\b/i },
];
const REF_IN_TEXT = /\b(ISDI|ISME|UGDX|LAW|AIDC|GEN)-\d{4}-\d{4,}\b/i;

/** Topics a question is about (pure). A reference ID wins; nothing matched → overview. */
export function topicsOf(question) {
  const s = String(question || "");
  const ref = (REF_IN_TEXT.exec(s) || [])[0];
  if (ref && REF_PATTERN.test(ref.toUpperCase())) return { ref: ref.toUpperCase(), topics: ["submission"] };
  const t = TOPICS.filter((x) => x.re.test(s)).map((x) => x.id);
  if (/\b(attention|summary|overview|today|focus|pending|stuck|brief)\b/i.test(s) || !t.length) t.unshift("overview");
  return { ref: null, topics: [...new Set(t)].slice(0, 3) };
}

const statusLine = (byStatus) => Object.entries(byStatus || {}).filter(([, n]) => n > 0).map(([k, n]) => `${k.replace(/_/g, " ").toLowerCase()} ${fmtNum(n)}`).join(", ");

/**
 * Run the question. `call(id, query)` runs one read action as the acting user
 * → body | null (null = not allowed for this person). `brain()` → snapshot.
 */
export async function answerQuestion({ question, viewer, call, brain, now = new Date(), timeZone = null }) {
  const q = String(question || "").trim();
  if (!q) throw new ActionError(400, "question is required");
  const { ref, topics } = topicsOf(q);
  const lines = [];
  const data = {};
  const sources = [];
  const unavailable = [];
  const read = async (id, query = {}) => {
    const body = await call(id, query);
    if (body === null) { unavailable.push(id); return null; }
    sources.push(id);
    return body;
  };

  for (const topic of topics) {
    if (topic === "submission") {
      let body = null;
      try { body = await read("get_submission", { id: ref }); } catch (e) { if (!(e instanceof ActionError && e.status === 404)) throw e; }
      if (!body) { lines.push(`I can't find ${ref} among the papers you can see.`); continue; }
      const s = body.submission;
      data.submission = { refId: s.refId, status: s.status, currentRound: s.currentRound, department: s.department };
      const parts = [`${s.refId} (“${s.title}”) is ${String(s.status).replace(/_/g, " ").toLowerCase()}, review round ${s.currentRound}.`];
      if (Array.isArray(s.decisions) && s.decisions.length) {
        const d = s.decisions[s.decisions.length - 1];
        parts.push(`Latest decision: ${d.label || DECISION_LABEL[d.decision] || d.decision}${d.finalApproval ? ` (final approval ${String(d.finalApproval.status).toLowerCase()})` : ""}.`);
      }
      if (Array.isArray(s.revisions) && s.revisions.length) parts.push(`Revisions: ${s.revisions.map((r) => `round ${r.round} ${String(r.status).replace(/^REVISION_/, "").replace(/_/g, " ").toLowerCase()}`).join("; ")}.`);
      if (Array.isArray(s.reviewers)) parts.push(`${plural(s.reviewers.length, "reviewer")} assigned, ${fmtNum(s.reviewers.filter((r) => r.review?.status === "SUBMITTED").length)} reviews submitted.`);
      if (Array.isArray(s.myAssignments)) parts.push(`Your assignment: ${s.myAssignments.map((a) => a.role.replace(/_/g, " ").toLowerCase()).join(", ") || "none"}.`);
      lines.push(parts.join(" "));
    } else if (topic === "overview") {
      const b = await brain();
      sources.push("lyra_brain");
      data.overview = { builtAt: b.builtAt, scope: b.scope, observations: b.observations.map((o) => ({ id: o.id, severity: o.severity, count: o.count })) };
      if (!b.observations.length) lines.push(b.scope === "organisation" ? "Nothing needs attention in the portal right now." : "Nothing needs your attention right now.");
      else lines.push(`What needs attention${b.scope === "organisation" ? "" : " for you"}: ${b.observations.slice(0, 5).map((o) => `${o.title} — ${o.fix}`).join("; ")}.`);
    } else if (topic === "submissions") {
      const b = await read("submission_stats");
      if (!b) continue;
      data.submissions = { total: b.total, byStatus: b.byStatus, scope: b.scope };
      lines.push(`${b.scope === "all" ? "The portal has" : "You can see"} ${plural(b.total, "submission")}${b.total ? `: ${statusLine(b.byStatus)}` : ""}.`);
    } else if (topic === "reviews") {
      const b = await read("list_review_assignments", { limit: "1" });
      if (!b) { lines.push("Review assignments are not part of your portal access."); continue; }
      data.reviews = b.totals;
      lines.push(`Review assignments you can see: ${fmtNum(b.totals.assigned)} in total — ${fmtNum(b.totals.submitted)} submitted, ${fmtNum(b.totals.draft)} in draft, ${fmtNum(b.totals.pending)} not started, ${fmtNum(b.totals.overdue)} overdue.`);
    } else if (topic === "revisions") {
      const [all, open] = [await read("list_revisions", { limit: "1" }), await read("list_revisions", { limit: "1", open: "true" })];
      if (!all) continue;
      data.revisions = { total: all.total, open: open?.total ?? null };
      lines.push(`Revision requests you can see: ${fmtNum(all.total)}, of which ${fmtNum(open?.total ?? 0)} are still open.`);
    } else if (topic === "decisions") {
      const all = await read("list_decisions", { limit: "1" });
      if (all) {
        const unreleased = await read("list_decisions", { limit: "1", released: "false" });
        data.decisions = { total: all.total, ...(unreleased ? { notReleased: unreleased.total } : {}) };
        lines.push(`Editorial decisions you can see: ${fmtNum(all.total)}${unreleased ? `, ${fmtNum(unreleased.total)} not yet released to the author` : ""}.`);
      }
      const ap = await call("list_approvals", { limit: "1", status: "PENDING" });
      if (ap) { sources.push("list_approvals"); data.approvalsPending = ap.total; lines.push(`${plural(ap.total, "decision")} waiting for the Program Chair's final approval.`); }
    } else if (topic === "publications") {
      const [pub, sch, vol] = [await read("list_publications", { limit: "1", status: "PUBLISHED" }), await read("list_publications", { limit: "1", status: "SCHEDULED" }), await read("list_volumes")];
      data.publications = { published: pub?.total ?? null, scheduled: sch?.total ?? null, volumes: vol?.total ?? null };
      lines.push(`Publications you can see: ${fmtNum(pub?.total ?? 0)} published, ${fmtNum(sch?.total ?? 0)} scheduled, across ${plural(vol?.total ?? 0, "volume")}.`);
    } else if (topic === "achievements") {
      const b = await read("achievement_stats");
      if (!b) { lines.push("Faculty achievements are not part of your portal access."); continue; }
      data.achievements = { total: b.total, byStatus: b.byStatus, scope: b.scope };
      lines.push(`${b.scope === "all" ? "Faculty achievements in the portal" : "Your achievements"}: ${fmtNum(b.total)}${b.total ? ` (${statusLine(b.byStatus)})` : ""}.`);
    } else if (topic === "me") {
      const b = await read("whoami");
      if (!b) continue;
      data.me = { mySubmissions: b.mySubmissions?.total ?? null, reviewsToSubmit: b.reviewsToSubmit ?? null };
      lines.push(b.access || "This key acts on its own.");
    }
  }

  const tz = resolveTimeZone(timeZone);
  return {
    agent: "LYRA",
    persona: personaInfo(),
    answer: lines.join("\n") || "I could not find anything to answer that with.",
    mode: "deterministic",
    note: "This portal has no AI model connected, so LYRA answers from live portal figures only, through the same read actions and access rules as the rest of the Agent API. It never changes anything; changes are made by editors in the portal.",
    topics,
    sources: [...new Set(sources)],
    ...(unavailable.length ? { notAvailableToYou: [...new Set(unavailable)] } : {}),
    data,
    greeting: greetLine(viewer?.name, now, tz),
    localTime: localTimeText(now, tz),
    timeZone: tz,
    asOf: now.toISOString(),
    scope: !viewer || viewer.isAdmin ? "organisation" : "personal",
    waiting_for_confirmation: [],
  };
}
