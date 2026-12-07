/**
 * LYRA's four branded Agent API actions (ATLAS IntelligenceOS
 * docs/ATLAS_PORTAL_AGENTS.md): ask_lyra, lyra_brain, lyra_memory,
 * lyra_activity. All GET, risk "read", behind the existing `research.read`
 * scope; with X-IntelligenceOS-User each one answers within that person's
 * normal portal visibility (lib/agentApi/access.mjs).
 *
 * The brain cache and the memory store live on globalThis so a Next dev hot
 * reload keeps them; both are per app process and in memory (no table).
 */
import { ActionError } from "../common.mjs";
import { LYRA, LYRA_ACTION_IDS } from "./persona.mjs";
import { createBrainCache } from "./brain.mjs";
import { createMemoryStore } from "./memory.mjs";
import { buildActivity, ACTIVITY_DEFAULT_LIMIT, ACTIVITY_MAX_LIMIT } from "./activity.mjs";
import { answerQuestion, QUESTION_MAX } from "./ask.mjs";

const STATE_KEY = Symbol.for("rpp.lyra.state");
/** The process-wide brain cache + memory store (tests may reset them). */
export function lyraState() {
  return (globalThis[STATE_KEY] ||= { brain: createBrainCache(), memory: createMemoryStore() });
}
export function resetLyraState(overrides = {}) {
  globalThis[STATE_KEY] = { brain: overrides.brain || createBrainCache(), memory: overrides.memory || createMemoryStore(overrides.memoryOptions) };
  return globalThis[STATE_KEY];
}

/** Run another read action as the same acting user → body, or null when that person may not use it. */
export async function callAs(ctx, id, query = {}) {
  const { ACTIONS, actionAllowed, validateParams } = await import("../actions.mjs"); // lazy: actions.mjs imports this file
  const a = ACTIONS.find((x) => x.id === id);
  if (!a || a.method !== "GET" || a.risk !== "read" || !ctx.key.scopes.includes(a.scope) || !actionAllowed(a, ctx.viewer)) return null;
  const pathParams = Object.fromEntries(a.params.filter((p) => p.in === "path").map((p) => [p.name, query[p.name]]));
  const qs = new URLSearchParams(Object.entries(query).filter(([k]) => !(k in pathParams)));
  const v = validateParams(a, { pathParams, query: qs });
  if (!v.ok) throw new ActionError(400, v.error);
  const r = await a.run({ ...ctx, path: v.path, query: v.query, body: {} });
  return r.body;
}

export const LYRA_ACTIONS = [
  {
    id: LYRA_ACTION_IDS.ask,
    name: `Ask ${LYRA.name}`,
    description: `Ask ${LYRA.name} (${LYRA.meaning}), the Research Publication portal's own agent, a question in plain language: what needs attention, a paper by reference ID (e.g. ISDI-2026-0001), reviews and overdue reviews, revisions, decisions and final approvals, publications and volumes, faculty achievements. ${LYRA.name} answers from live portal figures within the signed-in user's own access and never changes anything.`,
    method: "GET",
    path: "/lyra/ask",
    risk: "read",
    scope: "research.read",
    params: [
      { name: "question", in: "query", type: "string", required: true, maxLength: QUESTION_MAX, description: `The question, in plain language (max ${QUESTION_MAX} characters).` },
    ],
    async run(ctx) {
      const { brain } = lyraState();
      const body = await answerQuestion({
        question: ctx.query.question,
        viewer: ctx.viewer,
        timeZone: ctx.timeZone,
        call: (id, query) => callAs(ctx, id, query),
        brain: () => brain.get(ctx.db, ctx.viewer),
      });
      return { body };
    },
  },
  {
    id: LYRA_ACTION_IDS.brain,
    name: `${LYRA.name} brain`,
    description: `${LYRA.name}'s snapshot of the research portal, counts only: submissions by status and school, papers waiting for a reviewer / desk review, overdue reviews, decisions waiting for a decision or the Program Chair's final approval, revisions pending or overdue, publications scheduled and volumes, plus observations (what needs attention, the question to ask, the fix). Read this first for a broad question. Organisation-wide for administrators; otherwise limited to the user's own papers, own review assignments and the papers they manage. Rebuilt at most every 5 minutes (builtAt, stale, gaps).`,
    method: "GET",
    path: "/lyra/brain",
    risk: "read",
    scope: "research.read",
    params: [],
    async run({ db, viewer }) {
      return { body: await lyraState().brain.get(db, viewer) };
    },
  },
  {
    id: LYRA_ACTION_IDS.memory,
    name: `${LYRA.name} memory`,
    description: `${LYRA.name}'s data memory: a read-only scan of the portal's own database tables — row counts, newest / oldest dates, columns with type and fill rate, status / role / type vocabularies, links between tables and a one-line purpose — plus the portal's fixed vocabulary rules. Never contains personal values, author or reviewer identities, confidential comments or secrets. Administrators (or the key on its own) get the full memory; others get the structure only. refresh=1 asks for a rescan (administrators, at most every 5 minutes).`,
    method: "GET",
    path: "/lyra/memory",
    risk: "read",
    scope: "research.read",
    params: [
      { name: "refresh", in: "query", type: "string", required: false, enum: ["1", "0", "true", "false"], description: "1 = rescan the database in the background (administrators only)." },
    ],
    async run({ db, viewer, query }) {
      const refresh = query.refresh === "1" || query.refresh === "true";
      return { body: await lyraState().memory.read(db, viewer, { refresh }) };
    },
  },
  {
    id: LYRA_ACTION_IDS.activity,
    name: `${LYRA.name} activity`,
    description: `What ${LYRA.name} is doing: status (working / waiting / idle), today's counts (IST) of asks, actions and failures, and recent activity, newest first — IntelligenceOS questions and reads, notes and status changes made through IntelligenceOS, brain rebuilds and database scans. Titles carry no personal values. Administrators see the whole portal; others see only their own requests.`,
    method: "GET",
    path: "/lyra/activity",
    risk: "read",
    scope: "research.read",
    params: [
      { name: "since", in: "query", type: "string", required: false, maxLength: 40, description: "Only activity after this time (ISO 8601)." },
      { name: "limit", in: "query", type: "integer", required: false, min: 1, max: ACTIVITY_MAX_LIMIT, default: ACTIVITY_DEFAULT_LIMIT, description: `How many recent rows (1–${ACTIVITY_MAX_LIMIT}, default ${ACTIVITY_DEFAULT_LIMIT}).` },
    ],
    async run({ db, viewer, query }) {
      if (query.since !== undefined && Number.isNaN(Date.parse(query.since))) throw new ActionError(400, "since must be an ISO 8601 date-time");
      return { body: await buildActivity(db, viewer, { since: query.since || null, limit: query.limit }) };
    },
  },
];
