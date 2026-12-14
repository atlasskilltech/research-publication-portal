/**
 * LYRA (ask_lyra, lyra_brain, lyra_memory, lyra_activity) — MySQL/MariaDB
 * integration suite. Calls the SAME handler the /agent-api route uses and
 * checks manifest gating, role scoping (administrator, editor, reviewer,
 * student author, AIDC author), the memory scan's redaction against a real
 * schema (secret / personal / free-text columns, other apps' tables, budget +
 * resume), the activity derived from the request log, and that nothing LYRA
 * returns leaks author identity, reviewer identity, confidential text, file
 * names, emails or user ids — and that ask_lyra never writes.
 *
 * Safety: creates its OWN throwaway database `rpp_it_lyra_<random>`, runs the
 * real migrations, seeds data and drops ONLY that database at the end.
 * Refuses non-local servers unless RPP_IT_ALLOW_REMOTE=yes.
 *
 *   npm run test:agent-api-lyra   (DB_HOST/DB_PORT/DB_USER/DB_PASSWORD of a LOCAL server)
 */
import mysql from "mysql2/promise";
import { createDb, createPool } from "../lib/db/core.mjs";
import { T } from "../lib/db/tables.mjs";
import { migrate } from "./db-migrate.mjs";
import { uuid } from "../lib/auth/crypto.mjs";
import { createRegisteredUser } from "../lib/repos/users.mjs";
import { createApiKey } from "../lib/agentApi/keys.mjs";
import { createAgentApi, createKeyRateLimiter } from "../lib/agentApi/handler.mjs";
import { resetLyraState } from "../lib/agentApi/lyra/actions.mjs";
import { scanSchema, createMemoryStore } from "../lib/agentApi/lyra/memory.mjs";
import { clearActivityRing } from "../lib/agentApi/lyra/activity.mjs";

let failures = 0, total = 0;
const check = (label, ok, detail = "") => { total++; console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? " — " + detail : ""}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

const env = process.env;
const conn = {
  host: env.IT_DB_HOST || env.DB_HOST || "localhost",
  port: Number(env.IT_DB_PORT || env.DB_PORT || 3306),
  user: env.IT_DB_USER || env.DB_USER || "root",
  password: env.IT_DB_PASSWORD ?? env.DB_PASSWORD ?? "",
};
if (!/^(localhost|127\.0\.0\.1|::1)$/.test(conn.host) && env.RPP_IT_ALLOW_REMOTE !== "yes") {
  console.error(`Refusing to create a test database on non-local host ${conn.host}.`);
  process.exit(2);
}
const DB_NAME = `rpp_it_lyra_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const server = await mysql.createConnection({ ...conn });
await server.query(`CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
const db = createDb(createPool({ ...conn, database: DB_NAME, connectionLimit: 6 }));
console.log(`LYRA suite — ${(await db.one("SELECT VERSION() AS v")).v} — throwaway database ${DB_NAME}`);

const LYRA_IDS = ["ask_lyra", "lyra_brain", "lyra_memory", "lyra_activity"];

try {
  await migrate(db, { log: () => {} });
  resetLyraState({ memoryOptions: { firstWaitMs: 30_000 } });
  clearActivityRing();

  // ---- People ---------------------------------------------------------------------------
  const tag = uuid().slice(0, 6);
  const mk = async (key, name, baseType = "FACULTY") => {
    const email = `it.${key}.${tag}@atlasuniversity.edu.in`;
    const id = await createRegisteredUser(db, { name, email, baseType: baseType === "STUDENT" ? "STUDENT" : "FACULTY", schoolCode: "ISDI" });
    if (baseType === "AUTHOR") await db.exec(`UPDATE \`${T.users}\` SET baseType = 'AUTHOR' WHERE id = ?`, [id]);
    return { id, email, name };
  };
  const U = {
    admin: await mk("admin", "Asha Admin"),
    chair: await mk("chair", "Chitra Chair"),
    editor: await mk("editor", "Eshan Editor"),
    rev1: await mk("rev1", "Ravi Reviewer"),
    desk: await mk("desk", "Dev Desk"),
    student: await mk("student", "Sam Student", "STUDENT"),
    aidc: await mk("aidc", "Aidc Author", "AUTHOR"),
  };
  await db.exec(`UPDATE \`${T.users}\` SET isAdmin = 1, passwordHash = '$2b$10$abcdefghijklmnopqrstuvSECRETHASHxxxxxxxxxxxxxxxxxxxxx' WHERE id = ?`, [U.admin.id]);
  for (const [u, r] of [[U.admin, "ADMINISTRATOR"], [U.chair, "PROGRAM_CHAIR"], [U.editor, "EDITOR"], [U.rev1, "PEER_REVIEWER"], [U.desk, "DESK_REVIEWER"]]) {
    await db.exec(`INSERT INTO \`${T.userRoles}\` (user_id, role) VALUES (?, ?)`, [u.id, r]);
  }
  const chairEmails = [U.chair.email];

  // ---- Papers ---------------------------------------------------------------------------
  const P = {};
  const paper = async (k, ref, owner, status, at, round = 0) => {
    const id = uuid();
    await db.exec(
      `INSERT INTO \`${T.papers}\` (id, ref_id, title, abstract, keywords, school_code, status, submitted_by, current_round, created_at)
       VALUES (?, ?, ?, 'Abstract text', '["ai"]', 'ISDI', ?, ?, ?, ?)`, [id, ref, `Paper ${k}`, status, owner.id, round, at]);
    await db.exec(`INSERT INTO \`${T.paperAuthors}\` (id, paper_id, full_name, email, is_corresponding, author_order) VALUES (?, ?, 'Secret Author', 'secret.author@example.org', 1, 0)`, [uuid(), id]);
    await db.exec(`INSERT INTO \`${T.paperManuscripts}\` (id, paper_id, version, storage_key, original_filename, mime_type, byte_size, sha256) VALUES (?, ?, 0, ?, 'manuscript-secret.pdf', 'application/pdf', 10, ?)`, [uuid(), id, `storage-key-${k}`, "a".repeat(64)]);
    await db.exec(`INSERT INTO \`${T.paperActivity}\` (id, paper_id, actor, action, detail, created_at) VALUES (?, ?, ?, 'SUBMITTED', '{}', ?)`, [uuid(), id, owner.id, at]);
    P[k] = { id, ref };
  };
  const assign = (k, u, r, dueMs = -86400000) => db.exec(`INSERT INTO \`${T.paperAssignments}\` (id, paper_id, assignee, role, assigned_by, due_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [uuid(), P[k].id, u.id, r, U.admin.id, new Date(Date.now() + dueMs)]);

  const longAgo = new Date(Date.now() - 30 * 86400000);
  await paper("P1", "ISDI-2026-0001", U.student, "SUBMITTED", longAgo); // waiting for a reviewer > 7 days
  await paper("P2", "ISDI-2026-0002", U.student, "UNDER_REVIEW", "2026-02-10 10:00:00");
  await paper("P3", "ISDI-2026-0003", U.aidc, "UNDER_REVIEW", "2026-03-10 10:00:00");
  await paper("P4", "ISDI-2026-0004", U.admin, "SUBMITTED", "2026-04-10 10:00:00");
  await paper("P5", "ISDI-2026-0005", U.student, "ACCEPTED", "2026-05-10 10:00:00");
  await assign("P2", U.editor, "EDITOR", 30 * 86400000);
  await assign("P2", U.rev1, "PEER_REVIEWER"); // overdue, no review
  await assign("P3", U.desk, "DESK_REVIEWER"); // desk review overdue
  await assign("P5", U.editor, "EDITOR", 30 * 86400000);
  await db.exec(
    `INSERT INTO \`${T.reviews}\` (id, paper_id, reviewer, round, status, confidential_to_editor, comments_to_author) VALUES (?, ?, ?, 0, 'DRAFT', 'CONF-draft-secret', 'C2A-secret')`,
    [uuid(), P.P3.id, U.desk.id]);
  const d5 = uuid();
  await db.exec(
    `INSERT INTO \`${T.editorialDecisions}\` (id, paper_id, round, decision, summary, confidential_note, review_ids, decided_by)
     VALUES (?, ?, 0, 'ACCEPT', 'MSG accepted', 'CONF-decision-secret', '[]', ?)`, [d5, P.P5.id, U.editor.id]);
  await db.exec(`INSERT INTO \`${T.decisionApprovals}\` (id, paper_id, decision_id, round, decision, decision_version, status, requested_by, requested_at)
     VALUES (?, ?, ?, 0, 'ACCEPT', 1, 'PENDING', ?, ?)`, [uuid(), P.P5.id, d5, U.editor.id, longAgo]);
  await db.exec(
    `INSERT INTO \`${T.paperRevisions}\` (id, paper_id, round, revision_type, instructions, due_at, status, review_ids, responses, requested_by)
     VALUES (?, ?, 1, 'MINOR', 'Fix section 2 secretly', ?, 'REVISION_REQUESTED', '[]', '[]', ?)`, [uuid(), P.P2.id, new Date(Date.now() - 86400000), U.editor.id]);
  await db.exec(`INSERT INTO \`${T.achievements}\` (id, user_id, type, school_code, title, achievement_date, details, status) VALUES (?, ?, 'AWARD', 'ISDI', 'Award X', '2026-01-05', '{}', 'SUBMITTED')`, [uuid(), U.rev1.id]);
  // Another application's table in the SAME (shared) database — must never be read.
  await db.query("CREATE TABLE other_app_people (id INT PRIMARY KEY, email VARCHAR(100), status VARCHAR(20))");
  await db.query("INSERT INTO other_app_people VALUES (1, 'other.app.person@example.org', 'ACTIVE')");

  // ---- Keys + API -------------------------------------------------------------------------
  const ro = await createApiKey(db, { name: "IOS read", scopes: ["research.read"], createdBy: U.admin.id });
  const wo = await createApiKey(db, { name: "IOS write only", scopes: ["research.write"], createdBy: U.admin.id });
  const api = createAgentApi({ db, limiter: createKeyRateLimiter({ limit: 10_000 }), chairEmails: () => chairEmails, siteUrl: "https://research.example.edu" });
  const bodies = [];
  const as = async (who, path, { query = {}, key = ro.key, headers = {} } = {}) => {
    const h = new Headers({ Authorization: `Bearer ${key}`, "X-IntelligenceOS-Agent": "NEXUS", "X-IntelligenceOS-Run": "run-lyra", ...headers });
    if (who) h.set("X-IntelligenceOS-User", who.email);
    const r = await api({ method: "GET", path, query: new URLSearchParams(query), headers: h, body: "", ip: "127.0.0.1" });
    if (r.status === 200 && path !== "/manifest") bodies.push(r.body);
    return r;
  };

  section("Manifest:");
  let r = await as(null, "/manifest");
  const ids = (m) => m.actions.map((a) => a.id);
  check("read key lists ask_lyra, lyra_brain, lyra_memory, lyra_activity (GET, read)", LYRA_IDS.every((id) => ids(r.body).includes(id)) && r.body.actions.filter((a) => LYRA_IDS.includes(a.id)).every((a) => a.method === "GET" && a.risk === "read"));
  check("manifest agent block", r.body.agent?.name === "LYRA" && r.body.agent.avatarUrl === "https://research.example.edu/agents/lyra.svg" && r.body.agent.role === "Research Guide · Research Publication");
  r = await as(null, "/manifest", { key: wo.key });
  check("a key without research.read lists none of them", !LYRA_IDS.some((id) => ids(r.body).includes(id)));
  check("…and calling lyra_brain with it → 403", (await as(U.admin, "/lyra/brain", { key: wo.key })).status === 403);
  for (const p of ["/lyra/brain", "/lyra/memory", "/lyra/activity"]) {
    r = await as(null, p);
    check(`${p} without X-IntelligenceOS-User → 403 USER_REQUIRED (never the organisation view)`, r.status === 403 && r.body.code === "USER_REQUIRED");
  }
  r = await as(null, "/lyra/ask", { query: { question: "how many submissions by status?" } });
  check("ask_lyra without a user → 403 USER_REQUIRED", r.status === 403 && r.body.code === "USER_REQUIRED");
  for (const who of ["student", "aidc", "editor"]) {
    r = await as(U[who], "/manifest");
    check(`${who}: per-user manifest still lists the four LYRA actions`, LYRA_IDS.every((id) => ids(r.body).includes(id)));
  }

  section("lyra_brain — organisation (administrator):");
  r = await as(U.admin, "/lyra/brain");
  let b = r.body;
  check("200 with builtAt / stale / building / gaps", r.status === 200 && !!b.builtAt && b.stale === false && b.building === false && Array.isArray(b.gaps) && b.gaps.length === 0, JSON.stringify(b.gaps));
  check("submissions by status (all 5)", b.scope === "organisation" && b.submissions.total === 5 && b.submissions.byStatus.SUBMITTED === 2 && b.submissions.byStatus.UNDER_REVIEW === 2 && b.submissions.byStatus.ACCEPTED === 1);
  const w = b.workflow;
  check("pipeline (administrator: own P4 excluded): 1 waiting for a reviewer (> 7 days), 1 desk review, 2 overdue reviews", w.awaitingReviewerAssignment === 1 && w.waitingOver7Days.reviewerAssignment === 1 && w.awaitingDeskReview === 1 && w.overdueReviews === 2, JSON.stringify(w));
  check("pipeline: 1 decision waiting for final approval (> 7 days), 1 unreleased draft, 1 accepted unpublished", w.decisionsAwaitingApproval === 1 && w.waitingOver7Days.finalApproval === 1 && w.decisionDraftsUnreleased === 1 && w.acceptedAwaitingPublication === 1);
  check("revisions: 1 open, 1 overdue; publications + volumes + achievements present", b.revisions.open === 1 && b.revisions.overdue === 1 && b.publications.scheduled === 0 && b.volumes.total === 0 && b.achievements.awaitingVerification === 1);
  check("observations carry count, question and fix", b.observations.length >= 5 && b.observations.every((o) => o.count > 0 && o.question && o.fix) && b.observations[0].severity === "high");
  const again = (await as(U.admin, "/lyra/brain")).body;
  check("second read within 5 minutes is the cached snapshot", again.builtAt === b.builtAt);
  r = await as(U.admin, "/lyra/brain");
  check("administrator: organisation, but never manages their own paper (P4 not in the pipeline)", r.body.scope === "organisation" && r.body.submissions.total === 5 && r.body.workflow.awaitingReviewerAssignment === 1 && !!r.body.myWork?.asAuthor);

  section("lyra_brain — personal scopes:");
  r = await as(U.student, "/lyra/brain");
  b = r.body;
  check("student: only own papers (3), no pipeline / achievements / reviewer numbers", b.scope === "personal" && b.submissions.total === 3 && !b.workflow && !b.achievements && !b.myWork.asReviewer, JSON.stringify(b.submissions));
  check("student: own revision to do (overdue) observed", b.myWork.asAuthor.revisionsToDo === 1 && b.myWork.asAuthor.revisionsOverdue === 1 && b.observations.some((o) => o.id === "my_revisions" && o.severity === "high"));
  check("student: no reviewer-side numbers of their own papers (overdue reviews on P2 hidden)", !JSON.stringify(b).includes("overdueReviews") && !b.observations.some((o) => o.id === "overdue_reviews"));
  r = await as(U.aidc, "/lyra/brain");
  check("AIDC author: own paper only (1), no reviewer section", r.body.submissions.total === 1 && !r.body.workflow && !r.body.myWork.asReviewer);
  r = await as(U.editor, "/lyra/brain");
  check("editor: pipeline over the 2 papers they edit, own submissions 0", r.body.papersManaged === 2 && r.body.submissions.total === 0 && r.body.workflow.overdueReviews === 1 && r.body.workflow.decisionsAwaitingApproval === 1, JSON.stringify(r.body.workflow));
  r = await as(U.rev1, "/lyra/brain");
  check("peer reviewer: own assignment overdue, no pipeline", r.body.myWork.asReviewer?.overdue === 1 && !r.body.workflow && r.body.observations.some((o) => o.id === "my_overdue_reviews"));
  r = await as(U.chair, "/lyra/brain");
  check("Program Chair: pipeline over the paper with an approval request", r.body.workflow?.decisionsAwaitingApproval === 1 && r.body.papersManaged === 1);

  section("lyra_memory — scan of the real schema:");
  r = await as(U.admin, "/lyra/memory");
  const m = r.body;
  const tbl = (n) => m.tables.find((t) => t.table === n);
  const colOf = (t, c) => tbl(t)?.columns.find((x) => x.name === c);
  check("200, full scope, status block, every research_ table", r.status === 200 && m.scope === "full" && m.status.state === "complete" && !!m.builtAt && m.tables.length >= 28 && m.gaps.length === 0, `${m.tables.length} tables, gaps ${JSON.stringify(m.gaps)}`);
  check("only the portal's own tables (shared database: other_app_people never read)", m.tables.every((t) => t.table.startsWith("research_")) && !JSON.stringify(m).includes("other_app"));
  check("papers: exact rows, newest / oldest, sample", tbl(T.papers).rows === 5 && !!tbl(T.papers).newest && !!tbl(T.papers).oldest && tbl(T.papers).sampled === 5);
  check("papers.status vocabulary with counts", colOf(T.papers, "status").kind === "value" && colOf(T.papers, "status").top.some((v) => v.value === "SUBMITTED" && v.count === 2) && colOf(T.papers, "status").fill === 100);
  check("reviews.confidential_to_editor: text, fill only, no values", colOf(T.reviews, "confidential_to_editor").kind === "text" && !("top" in colOf(T.reviews, "confidential_to_editor")) && colOf(T.reviews, "confidential_to_editor").fill === 100);
  check("reviews.reviewer / paper_assignments.assignee: personal, no values", colOf(T.reviews, "reviewer").kind === "personal" && colOf(T.paperAssignments, "assignee").kind === "personal" && !colOf(T.paperAssignments, "assignee").top);
  check("users.passwordHash: secret, redacted, not even a fill rate", colOf(T.users, "passwordHash").kind === "secret" && colOf(T.users, "passwordHash").redacted && !("fill" in colOf(T.users, "passwordHash")));
  check("users.email: personal (type + fill only)", colOf(T.users, "email").kind === "personal" && typeof colOf(T.users, "email").fill === "number" && !colOf(T.users, "email").top);
  check("manuscripts: storage_key / original_filename secret", colOf(T.paperManuscripts, "storage_key").kind === "secret" && colOf(T.paperManuscripts, "original_filename").kind === "secret");
  check("sessions / tokens / API keys / pending registrations: counted, never sampled", [T.sessions, T.authTokens, T.agentApiKeys, T.authorRegistrations].every((n) => tbl(n) && tbl(n).sampled === 0 && tbl(n).columns.every((c) => !c.top && !("fill" in c))));
  check("declared foreign keys and likely links", tbl(T.reviews).relations.some((x) => x.column === "paper_id" && /research_papers/.test(x.to)) && tbl(T.reviews).relations.some((x) => x.column === "reviewer" && x.to.startsWith(T.users)));
  check("org rules + purpose lines", m.orgRules.length >= 5 && tbl(T.papers).purpose.length > 10);
  check("in-memory storage stated", /in-memory/.test(m.storage));
  r = await as(U.student, "/lyra/memory");
  check("student: structure only (no rows, fill, values, dates)", r.body.scope === "structure" && r.body.tables.length === m.tables.length && !/"rows"|"fill"|"top"|"newest"|"oldest"/.test(JSON.stringify(r.body.tables)));
  r = await as(U.student, "/lyra/memory", { query: { refresh: "1" } });
  check("refresh=1 as a student → refused with a note", /administrator/.test((r.body.notes || [])[0] || ""));
  r = await as(U.admin, "/lyra/memory", { query: { refresh: "1" } });
  check("refresh=1 as an administrator right after a scan → throttled note", /less than|already running/.test((r.body.notes || [])[0] || ""));
  check("refresh must be 1/0/true/false", (await as(U.admin, "/lyra/memory", { query: { refresh: "yes" } })).status === 400);

  section("Memory scan: time budget + resume, single-flight lock:");
  const partial = await scanSchema(db, { budgetMs: -1, pauseMs: 0 });
  check("budget exhausted → no tables, every table a gap 'scanned first on the next run'", partial.tables.length === 0 && partial.pending.length >= 28 && partial.gaps.every((g) => /next run/.test(g.error)) && !partial.complete);
  const resumed = await scanSchema(db, { previous: partial, pauseMs: 0 });
  check("next run resumes and completes", resumed.complete && resumed.tables.length === partial.pending.length);
  const lockConn = await mysql.createConnection({ ...conn, database: DB_NAME });
  await lockConn.query("SELECT GET_LOCK('research_lyra_memory_scan', 0)");
  let scans = 0;
  const locked = createMemoryStore({ scan: async (...a) => { scans++; return scanSchema(...a); } });
  await locked.build(db, "test");
  check("another process holds the scan lock → this one does not scan", scans === 0 && locked.status().state === "none" && /Another app process/.test(locked.status().note || ""));
  await lockConn.query("SELECT RELEASE_LOCK('research_lyra_memory_scan')");
  await lockConn.end();
  await locked.build(db, "test");
  check("lock released → scan runs", scans === 1 && locked.status().state === "complete");

  section("ask_lyra:");
  const before = await db.query(`SELECT id, status FROM \`${T.papers}\` ORDER BY id`);
  check("question is required → 400", (await as(U.admin, "/lyra/ask")).status === 400);
  r = await as(U.admin, "/lyra/ask", { query: { question: "What needs attention today?" }, headers: { "X-IntelligenceOS-Timezone": "Asia/Kolkata" } });
  check("overview from the brain, deterministic, with greeting + IST", r.status === 200 && r.body.mode === "deterministic" && r.body.sources.includes("lyra_brain") && /waiting for a reviewer/.test(r.body.answer) && /^(Good (morning|afternoon|evening)|Hello), Asha!$/.test(r.body.greeting) && r.body.timeZone === "Asia/Kolkata", r.body.answer);
  check("no AI model note; nothing waits for confirmation", /no AI model/.test(r.body.note) && Array.isArray(r.body.waiting_for_confirmation) && r.body.waiting_for_confirmation.length === 0);
  r = await as(U.student, "/lyra/ask", { query: { question: "status of ISDI-2026-0002 please" } });
  check("student asks about their own paper by reference ID", r.status === 200 && /ISDI-2026-0002/.test(r.body.answer) && /under review/.test(r.body.answer) && !/reviewer/i.test(r.body.answer.replace(/reviews? submitted/g, "")), r.body.answer);
  r = await as(U.aidc, "/lyra/ask", { query: { question: "status of ISDI-2026-0002" } });
  check("someone else's paper → not found among the papers they can see", /can't find ISDI-2026-0002/.test(r.body.answer));
  r = await as(U.aidc, "/lyra/ask", { query: { question: "which reviews are overdue?" } });
  check("AIDC author asking about reviews → not part of their access", (r.body.notAvailableToYou || []).includes("list_review_assignments") && /not part of your portal access/.test(r.body.answer));
  r = await as(U.editor, "/lyra/ask", { query: { question: "how many reviews are overdue and how many decisions wait for approval?" } });
  check("editor: counts from the live read actions", r.body.sources.includes("list_review_assignments") && /overdue/.test(r.body.answer) && typeof r.body.data.reviews?.overdue === "number", r.body.answer);
  r = await as(U.admin, "/lyra/ask", { query: { question: "how many submissions by status?" } });
  check("administrator: submission counts", /The portal has 5 submissions/.test(r.body.answer), r.body.answer);
  const after = await db.query(`SELECT id, status FROM \`${T.papers}\` ORDER BY id`);
  check("ask_lyra never writes (papers unchanged, no agent activity rows)", JSON.stringify(before) === JSON.stringify(after)
    && !(await db.one(`SELECT 1 AS x FROM \`${T.paperActivity}\` WHERE action LIKE 'AGENT_%' LIMIT 1`)));
  check("question longer than 2000 characters → 400", (await as(U.admin, "/lyra/ask", { query: { question: "x".repeat(2001) } })).status === 400);

  section("lyra_activity:");
  r = await as(U.admin, "/lyra/activity");
  const a = r.body;
  check("C4 shape { persona, status, today, recent }", r.status === 200 && a.persona.name === "LYRA" && ["working", "waiting", "idle"].includes(a.status.state) && typeof a.status.waitingConfirmations === "number"
    && ["asks", "proposals", "actions", "missions", "failures"].every((k) => typeof a.today[k] === "number") && Array.isArray(a.recent), JSON.stringify(a.status));
  check("today counts the asks (log rows), polling excluded", a.today.asks >= 10 && a.recent.every((x) => !/manifest|activity/i.test(x.title)));
  check("recent: newest first, kinds ask / intos / brain / memory, roles not names", a.recent.length > 0 && a.recent.length <= 30 && a.recent.some((x) => x.kind === "ask") && a.recent.some((x) => x.kind === "brain" || x.kind === "memory")
    && a.recent.every((x, i, l) => i === 0 || Date.parse(l[i - 1].at) >= Date.parse(x.at)));
  check("nothing left 'working' once builds finished (started rows closed by ref)", a.status.state === "idle" && a.status.workingNow.length === 0, JSON.stringify(a.status.workingNow).slice(0, 200));
  check("titles carry no emails, names or questions", !a.recent.some((x) => /@|Asha|Sam|Student Author|What needs|ISDI-2026/.test(x.title)) && a.recent.some((x) => /an administrator|a student|the connecting key/.test(x.title)));
  check("no waiting confirmations (no propose → confirm ledger in this portal)", a.status.waitingConfirmations === 0);
  r = await as(U.student, "/lyra/activity", { query: { limit: "100" } });
  const studentLog = Number((await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentApiLog}\` WHERE acting_email = ? AND action NOT IN ('manifest','lyra_activity')`, [U.student.email])).n);
  check("student sees only their own requests", r.body.scope === "mine" && r.body.recent.filter((x) => x.id.startsWith("log-")).length === studentLog && r.body.recent.every((x) => !/an administrator|the connecting key|an AIDC author/.test(x.title)), `${r.body.recent.length} vs ${studentLog}`);
  const mid = a.recent[Math.min(2, a.recent.length - 1)].at;
  r = await as(U.admin, "/lyra/activity", { query: { since: mid } });
  check("since filters to newer rows", r.body.recent.every((x) => Date.parse(x.at) > Date.parse(mid)));
  check("bad since → 400; limit > 100 → 400", (await as(U.admin, "/lyra/activity", { query: { since: "yesterday-ish" } })).status === 400 && (await as(U.admin, "/lyra/activity", { query: { limit: "101" } })).status === 400);
  check("LYRA calls are in research_agent_api_log", !!(await db.one(`SELECT 1 AS x FROM \`${T.agentApiLog}\` WHERE action = 'ask_lyra' AND acting_email = ? AND status = 200 LIMIT 1`, [U.student.email])));

  section("Privacy across every LYRA answer:");
  const all = JSON.stringify(bodies);
  const userIds = Object.values(U).map((u) => u.id);
  const emails = Object.values(U).map((u) => u.email);
  check(`${bodies.length} answers: no author names / emails`, !/Secret Author|secret\.author/.test(all));
  check("no confidential text, revision instructions or decision summaries", !/CONF-|C2A-|secretly|MSG accepted/.test(all));
  check("no file names / storage keys / hashes", !/storage-key|manuscript-secret|SECRETHASH|aaaaaaaaaaaaaaaa/.test(all));
  check("no user ids or portal emails", !userIds.some((id) => all.includes(id)) && !emails.some((e) => all.includes(e)));
  const offenders = bodies.filter((x) => /Ravi|Dev Desk|Eshan|Chitra/.test(JSON.stringify({ ...x, greeting: undefined })));
  check("no reviewer names (the asker's own first name appears only in their greeting)", offenders.length === 0, JSON.stringify(offenders).slice(0, 300));
} catch (e) {
  failures++;
  console.error("✗ suite error:", e?.stack || e?.message || e);
} finally {
  try { await db.end(); } catch { /* already closed */ }
  try { await server.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``); } catch (e) { failures++; console.error("✗ could not drop", DB_NAME, e.message); }
  await server.end();
  console.log(`\n${failures === 0 ? "PASS" : "FAIL"} — LYRA (Agent API): ${total - failures}/${total} checks`);
  process.exit(failures === 0 ? 0 : 1);
}
