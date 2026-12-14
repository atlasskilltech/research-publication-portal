/**
 * LYRA (the portal's IntelligenceOS agent persona) — offline checks, no
 * database: redaction rules (Amendment 1 + 2 and the portal's extras), value
 * filter, activity titles + status derivation, greeting bands, question
 * routing, brain observations / pipeline / cache, memory store single-flight
 * and refresh gating, and manifest gating by key scope.
 *
 *   npm run test:lyra-logic
 */
import { fieldTokens, classifySpec, classifyColumn, keepsValues, sampleValueOk, scrubTitle } from "../lib/agentApi/lyra/redact.mjs";
import { describeColumn, topValues, memoryForViewer, likelyRelations, createMemoryStore, ORG_RULES } from "../lib/agentApi/lyra/memory.mjs";
import { workingNow, deriveStatus, todayCounts, logRowToActivity, paperActivityToActivity, actorRoleOf, istDayStart, clearActivityRing, ringRows } from "../lib/agentApi/lyra/activity.mjs";
import { greetingFor, greetLine, resolveTimeZone } from "../lib/agentApi/lyra/etiquette.mjs";
import { topicsOf } from "../lib/agentApi/lyra/ask.mjs";
import { observationsFor, pipelineFrom, createBrainCache } from "../lib/agentApi/lyra/brain.mjs";
import { manifestAgent, LYRA } from "../lib/agentApi/lyra/persona.mjs";
import { buildManifest } from "../lib/agentApi/handler.mjs";
import { readFileSync } from "node:fs";

let failures = 0, total = 0;
const check = (label, ok, detail = "") => { total++; console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? " — " + detail : ""}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

section("Redaction — spec Amendment 1 / 2 test cases:");
check("fieldTokens splits camelCase + separators", JSON.stringify(fieldTokens("fatherMobileNo")) === '["father","mobile","no"]' && JSON.stringify(fieldTokens("api-key.v2")) === '["api","key","v2"]');
for (const n of ["company", "program_name", "school_name", "academic_session_id", "session_name"]) check(`${n} keeps values (not secret / personal)`, classifySpec(n) === null, String(classifySpec(n)));
for (const [n, k] of [["pan_number", "secret"], ["first_name", "personal"], ["fatherMobile", "personal"], ["api_key", "secret"], ["session_token", "secret"], ["passwordHash", "secret"], ["email", "personal"], ["name", "personal"]]) {
  check(`${n} → ${k}`, classifySpec(n) === k, String(classifySpec(n)));
}

section("Redaction — portal extras (reviewer identity, confidential text, files):");
for (const [n, k] of [
  ["confidential_to_editor", "text"], ["comments_to_author", "text"], ["confidential_note", "text"], ["strengths", "text"], ["instructions", "text"], ["title", "text"],
  ["reviewer", "personal"], ["assignee", "personal"], ["submitted_by", "personal"], ["user_id", "personal"], ["acting_email", "personal"], ["ip", "personal"], ["full_name", "personal"], ["orcid", "personal"],
  ["storage_key", "secret"], ["original_filename", "secret"], ["tokenHash", "secret"], ["token_hash", "secret"], ["code_verifier", "secret"], ["nonce", "secret"], ["key_last4", "secret"],
  ["status", null], ["school_code", null], ["recommendation", null],
]) check(`${n} → ${k}`, classifyColumn(n) === k, String(classifyColumn(n)));

section("Values are kept only for vocabulary columns:");
check("enum status keeps values", keepsValues({ name: "status", dataType: "enum" }));
check("varchar school_code keeps values", keepsValues({ name: "school_code", dataType: "varchar", maxLength: 16 }));
check("int current_round keeps values", keepsValues({ name: "current_round", dataType: "int" }));
check("tinyint isAdmin keeps values", keepsValues({ name: "isAdmin", dataType: "tinyint" }));
for (const c of [{ name: "source_key", dataType: "char" }, { name: "ref_id", dataType: "varchar" }, { name: "id", dataType: "char" }, { name: "title", dataType: "varchar" },
  { name: "reviewer", dataType: "varchar" }, { name: "confidential_to_editor", dataType: "text" }, { name: "email", dataType: "varchar" }, { name: "path", dataType: "varchar" }, { name: "long_code", dataType: "varchar", maxLength: 500 }]) {
  check(`${c.name} (${c.dataType}) never keeps values`, !keepsValues(c));
}

section("Value-level filter:");
for (const v of ["someone@example.org", "+91 98765 43210", "9876543210", "ABCDE1234F", "1234 5678 9012", "x".repeat(81), "", null]) check(`drops ${JSON.stringify(v)?.slice(0, 30)}`, !sampleValueOk(v));
for (const v of ["UNDER_REVIEW", "ISDI", "2026-01-15", "true", "3"]) check(`keeps ${v}`, sampleValueOk(v));
check("topValues: counts + order, emails dropped", JSON.stringify(topValues(["A", "B", "A", "x@y.com", null])) === '[{"value":"A","count":2},{"value":"B","count":1}]');
check("topValues: more than 30 distinct values → none (not a vocabulary)", topValues(Array.from({ length: 31 }, (_, i) => `v${i}`)) === null);

section("Memory descriptors and per-viewer view:");
const col = (n, t, extra = {}) => ({ COLUMN_NAME: n, DATA_TYPE: t, CHARACTER_MAXIMUM_LENGTH: null, ...extra });
check("describeColumn kinds", describeColumn(col("passwordHash", "varchar")).kind === "secret" && describeColumn(col("email", "varchar")).kind === "personal"
  && describeColumn(col("status", "enum")).kind === "value" && describeColumn(col("comments_to_author", "text")).kind === "text"
  && describeColumn(col("paper_id", "char")).kind === "id" && describeColumn(col("created_at", "datetime")).kind === "time" && describeColumn(col("decided_by", "varchar")).kind === "personal");
const rel = likelyRelations("research_reviews", [{ name: "paper_id" }, { name: "reviewer" }], [], new Set(["research_papers", "research_users", "research_reviews"]));
check("likely links: paper_id → papers, reviewer → users", rel.some((r) => r.column === "paper_id" && r.to === "research_papers") && rel.some((r) => r.column === "reviewer" && r.to === "research_users"));
const fullMem = { builtAt: "2026-12-01T00:00:00.000Z", tables: [{ table: "research_papers", purpose: "p", rows: 7, newest: "x", oldest: "y", sampled: 7, columns: [{ name: "status", type: "enum", kind: "value", fill: 100, top: [{ value: "SUBMITTED", count: 3 }] }], relations: [] }], gaps: [] };
const struct = memoryForViewer(fullMem, { id: "u1", isAdmin: false });
check("non-admin gets structure only (no rows, fill, values or dates)", struct.scope === "structure" && !JSON.stringify(struct.tables).match(/"rows"|"fill"|"top"|"newest"|SUBMITTED/), JSON.stringify(struct.tables));
check("administrator gets the full memory", memoryForViewer(fullMem, { isAdmin: true }).scope === "full" && memoryForViewer(fullMem, { isAdmin: true }).tables[0].rows === 7);
check("nobody named is never admin-equivalent (structure only)", memoryForViewer(fullMem, null).scope === "structure");
check("org rules carry no personal values", ORG_RULES.every((r) => sampleValueOk("x") && !/@/.test(r.rule)));

section("Memory store: single-flight, lazy build, refresh gating:");
{
  let scans = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const scan = async () => { scans++; await gate; return { builtAt: new Date().toISOString(), tables: [{ table: "research_papers", purpose: "p", rows: 1, columns: [], relations: [] }], gaps: [], complete: true, pending: [] }; };
  const store = createMemoryStore({ scan, firstWaitMs: 20 });
  const db = {}; // no transaction() → no cross-process lock in this offline check
  const [a, b] = await Promise.all([store.read(db, null), store.read(db, null)]);
  check("first read starts ONE background scan and returns building", scans === 1 && a.status.building && a.tables.length === 0 && b.status.building);
  release();
  await store.build(db);
  const ADMIN = { id: "a1", email: "a@x.org", isAdmin: true };
  const c = await store.read(db, ADMIN);
  check("after the scan: full memory with status block", c.scope === "full" && c.tables.length === 1 && c.status.state === "complete" && !!c.builtAt && c.orgRules.length === ORG_RULES.length);
  const d = await store.read(db, { id: "s", email: "s@x.org", isAdmin: false }, { refresh: true });
  check("refresh=1 from a non-admin is refused with a note (no scan)", scans === 1 && /administrator/.test(d.notes?.[0] || "") && d.scope === "structure");
  const e = await store.read(db, ADMIN, { refresh: true });
  check("refresh=1 within 5 minutes is throttled", scans === 1 && /less than/.test(e.notes?.[0] || ""));
  check("memory is in-memory (storage says so)", /in-memory/.test(c.storage));
}

section("Activity titles and status derivation (C2 / C4):");
const t0 = Date.parse("2026-12-01T06:00:00.000Z");
const act = (id, state, ref, msAgo, kind = "brain") => ({ id, kind, state, ref, title: "x", at: new Date(t0 - msAgo).toISOString() });
check("started < 30 min, no done → working", deriveStatus({ rows: [act("1", "started", "r1", 60_000)], now: t0 }).state === "working");
check("started then done (same ref) → idle", deriveStatus({ rows: [act("2", "done", "r1", 1000), act("1", "started", "r1", 60_000)], now: t0 }).state === "idle");
check("started 31 min ago → not working any more", workingNow([act("1", "started", "r1", 31 * 60_000)], t0).length === 0);
check("waiting confirmations → waiting", deriveStatus({ rows: [], waitingConfirmations: 2, now: t0 }).state === "waiting");
check("nothing at all → idle, lastActivityAt null", (() => { const s = deriveStatus({ rows: [], now: t0 }); return s.state === "idle" && s.lastActivityAt === null; })());
const today = todayCounts([{ kind: "ask", state: "done", at: new Date(t0).toISOString() }, { kind: "intos", state: "failed", at: new Date(t0).toISOString() }, { kind: "action", state: "done", at: new Date(t0).toISOString() }, { kind: "ask", state: "done", at: new Date(t0 - 3 * 86400_000).toISOString() }], t0);
check("today counts (IST day): asks 2, actions 1, failures 1", today.asks === 2 && today.actions === 1 && today.failures === 1, JSON.stringify(today));
check("IST day start is 18:30 UTC the day before", istDayStart(t0).toISOString() === "2026-11-30T18:30:00.000Z");
const la = logRowToActivity({ id: 9, at: new Date(t0).toISOString(), action: "ask_lyra", status: 200, actor_role: "an administrator" });
check("ask_lyra log row → kind ask, done, role word in title", la.kind === "ask" && la.state === "done" && la.title === "Answered a question for an administrator via IntelligenceOS", la.title);
check("5xx → failed; 4xx → refused (done)", logRowToActivity({ id: 1, action: "list_users", status: 500 }).state === "failed" && /^Refused/.test(logRowToActivity({ id: 2, action: "list_users", status: 403 }).title));
check("writes → kind action", logRowToActivity({ id: 3, action: "add_review_note", status: 201 }).kind === "action" && paperActivityToActivity({ id: "x", action: "AGENT_STATUS_CHANGED" }).kind === "action");
check("scrubTitle drops emails, phone numbers, 6+ digit runs, PAN", scrubTitle("Asked by a.b@atlas.edu on +91 98765 43210 about 1234567 ABCDE1234F") === "Asked by [email] on [number] about [number] [id]", scrubTitle("Asked by a.b@atlas.edu on +91 98765 43210 about 1234567 ABCDE1234F"));
check("actor role words", actorRoleOf({ is_admin: true, base_type: "FACULTY" }) === "an administrator" && actorRoleOf({ base_type: "AUTHOR", is_admin: true }) === "an AIDC author" && actorRoleOf(null) === "the connecting key");
clearActivityRing();

section("Greeting (etiquette A1):");
const at = (h) => new Date(Date.UTC(2026, 11, 1, h, 0) - 330 * 60_000); // IST hour h
const bands = { 4: "Hello", 5: "Good morning", 11: "Good morning", 12: "Good afternoon", 16: "Good afternoon", 17: "Good evening", 21: "Good evening", 22: "Hello" };
for (const [h, g] of Object.entries(bands)) check(`IST ${h}:00 → ${g}`, greetingFor(at(Number(h)), "Asia/Kolkata") === g);
check("bad zone → IST", resolveTimeZone("Mars/Base") === "Asia/Kolkata" && greetingFor(at(9), "Mars/Base") === "Good morning");
check("unreadable clock → Hello", greetingFor(new Date("nope")) === "Hello");
check("first name only; no name → greeting alone", greetLine("Asha Admin", at(9)) === "Good morning, Asha!" && greetLine("", at(9)) === "Good morning!");

section("ask_lyra routing:");
check("a reference ID wins", JSON.stringify(topicsOf("what is the status of isdi-2026-0001?")) === JSON.stringify({ ref: "ISDI-2026-0001", topics: ["submission"] }));
check("overdue reviews → reviews", topicsOf("which reviews are overdue").topics.includes("reviews"));
check("nothing matched → overview", JSON.stringify(topicsOf("hi there").topics) === '["overview"]');
check("at most 3 topics", topicsOf("reviews revisions decisions publications achievements papers").topics.length <= 3);

section("Brain observations (evidence or nothing):");
const zero = observationsFor({ workflow: { awaitingReviewerAssignment: 0, overdueReviews: 0, awaitingDeskReview: 0, awaitingDecision: 0, decisionsAwaitingApproval: 0, acceptedAwaitingPublication: 0, waitingOver7Days: {} }, revisions: { overdue: 0, submittedAwaitingReReview: 0 } });
check("zero counts → no observations", zero.length === 0);
const obs = observationsFor({ workflow: { awaitingReviewerAssignment: 3, overdueReviews: 2, awaitingDeskReview: 0, awaitingDecision: 1, decisionsAwaitingApproval: 1, acceptedAwaitingPublication: 0, waitingOver7Days: { reviewerAssignment: 1, finalApproval: 0 } }, revisions: { overdue: 0, submittedAwaitingReReview: 0 } });
check("evidence → observations with count, question and fix; high first", obs.length === 4 && obs[0].severity === "high" && obs.every((o) => o.count > 0 && o.question && o.fix && o.title), JSON.stringify(obs.map((o) => [o.id, o.severity])));
const now = new Date("2026-12-01T00:00:00Z");
const pipe = pipelineFrom({
  papers: [{ id: "a", status: "SUBMITTED", current_round: 0, created_at: "2026-11-01T00:00:00Z" }, { id: "b", status: "UNDER_REVIEW", current_round: 0 }, { id: "c", status: "ACCEPTED", current_round: 0 }],
  assignments: [{ paper_id: "b", assignee: "d1", role: "DESK_REVIEWER", due_at: "2026-11-20T00:00:00Z" }],
  reviews: [], decisions: [], approvals: [{ paper_id: "c", status: "PENDING", requested_at: "2026-11-01T00:00:00Z" }],
  revisions: [{ paper_id: "b", round: 1, status: "REVISION_REQUESTED", due_at: "2026-11-15T00:00:00Z" }], publications: [],
}, now);
check("pipeline: waiting for reviewer (old), desk review, overdue review, approval, unpublished, overdue revision",
  pipe.workflow.awaitingReviewerAssignment === 1 && pipe.workflow.waitingOver7Days.reviewerAssignment === 1 && pipe.workflow.awaitingDeskReview === 1
  && pipe.workflow.overdueReviews === 1 && pipe.workflow.decisionsAwaitingApproval === 1 && pipe.workflow.waitingOver7Days.finalApproval === 1
  && pipe.workflow.acceptedAwaitingPublication === 1 && pipe.revisions.overdue === 1, JSON.stringify(pipe));

section("Brain cache: single-flight, 5-minute rebuild, stale flag:");
{
  let builds = 0;
  let clock = Date.parse("2026-12-01T06:00:00Z");
  const nowFn = () => new Date(clock);
  const build = async (_db, _v, n) => { builds++; await new Promise((r) => setTimeout(r, 10)); return { builtAt: n.toISOString(), observations: [], gaps: [] }; };
  const cache = createBrainCache({ build });
  const ADM = { id: "a1", email: "a@x.org", isAdmin: true };
  let refused = null;
  try { await cache.get({}, null, { now: nowFn }); } catch (e) { refused = e; }
  check("a brain for nobody named is refused (USER_REQUIRED), never the organisation view", refused?.status === 403 && refused?.code === "USER_REQUIRED" && builds === 0);
  const [x, y] = await Promise.all([cache.get({}, ADM, { now: nowFn }), cache.get({}, ADM, { now: nowFn })]);
  check("two concurrent reads → one build", builds === 1 && x.builtAt === y.builtAt);
  clock += 4 * 60_000;
  await cache.get({}, ADM, { now: nowFn });
  check("within 5 minutes → cached (no rebuild)", builds === 1);
  clock += 2 * 60_000;
  const z = await cache.get({}, ADM, { now: nowFn });
  check("after 5 minutes → rebuilt", builds === 2 && z.stale === false && z.ageSeconds === 0);
  await cache.get({}, { id: "u1", email: "u@x.org", isAdmin: false }, { now: nowFn });
  check("each person has their own snapshot", builds === 3 && cache.size() === 2);
  const stale = createBrainCache({ build: async () => ({ builtAt: "2026-11-29T00:00:00.000Z", observations: [], gaps: [] }) });
  check("a snapshot older than 26 h reports stale: true", (await stale.get({}, ADM, { now: nowFn })).stale === true);
  check("brain rebuilds are recorded as activity (started → done)", ringRows().some((r) => r.kind === "brain" && r.state === "done") && ringRows().some((r) => r.kind === "brain" && r.state === "started"));
  clearActivityRing();
}

section("Manifest gating and the agent block:");
const ids = (m) => m.actions.map((a) => a.id);
const lyraIds = ["ask_lyra", "lyra_brain", "lyra_memory", "lyra_activity"];
const ro = buildManifest({ name: "k", scopes: ["research.read"] }, null, { siteUrl: "https://research.example.edu/" });
check("research.read key lists the four LYRA actions (GET, read)", lyraIds.every((id) => ids(ro).includes(id)) && ro.actions.filter((a) => lyraIds.includes(a.id)).every((a) => a.method === "GET" && a.risk === "read"));
const wo = buildManifest({ name: "k", scopes: ["research.write"] }, null);
check("a key without research.read lists none of them", !lyraIds.some((id) => ids(wo).includes(id)));
check("agent block { name, meaning, role, avatarUrl (absolute) }", ro.agent.name === "LYRA" && ro.agent.meaning === LYRA.meaning && ro.agent.role === LYRA.role && ro.agent.avatarUrl === "https://research.example.edu/agents/lyra.svg");
check("agent block falls back to the production host", manifestAgent("not a url").avatarUrl === "https://research.atlasskilltech.app/agents/lyra.svg");
check("internal validation hints are not in the manifest", ro.actions.find((a) => a.id === "ask_lyra").params.every((p) => !("maxLength" in p)) && !("default" in ro.actions.find((a) => a.id === "lyra_activity").params.find((p) => p.name === "limit")));
check("no LYRA action has a required param except ask_lyra.question", ro.actions.filter((a) => lyraIds.includes(a.id)).every((a) => a.params.filter((p) => p.required).map((p) => p.name).join() === (a.id === "ask_lyra" ? "question" : "")));

section("Avatar:");
const mine = readFileSync(new URL("../public/agents/lyra.svg", import.meta.url));
let upstream = null;
try { upstream = readFileSync("/home/user/atlas-Intelligence-os/public/agents/lyra.svg"); } catch { /* not checked out here */ }
check("public/agents/lyra.svg is the approved LYRA art", mine.includes('aria-label="LYRA"') && (!upstream || Buffer.compare(mine, upstream) === 0), upstream ? "byte-for-byte equal to IntelligenceOS" : "IntelligenceOS checkout not present — content check only");
const page = readFileSync(new URL("../components/manage/AgentKeysAdmin.jsx", import.meta.url), "utf8");
const avatar = readFileSync(new URL("../components/agents/LyraAvatar.jsx", import.meta.url), "utf8");
check("the IntelligenceOS keys page header shows the LYRA avatar (alt LYRA)", /icon=\{<LyraAvatar/.test(page) && avatar.includes('src="/agents/lyra.svg"') && avatar.includes('alt="LYRA"'));

console.log(`\n${failures === 0 ? "PASS" : "FAIL"} — ${total - failures}/${total} checks`);
process.exit(failures === 0 ? 0 : 1);
