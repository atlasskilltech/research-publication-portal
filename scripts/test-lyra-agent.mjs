/**
 * LYRA in-app agent (ATLAS Agent Standard v1) — offline checks, no database,
 * no network: a stub db answers by SQL pattern and a stub model plays the
 * language model.
 *
 *   config (SVAP timings clamped, ≥ 10,000-row memory guard, role policy),
 *   data tool (read-only SQL, secrets never selected, own-row scope, paging),
 *   ledger (yes / no detection, summaries), engine (Chat is read-only and gets
 *   no propose tools, Agent proposes but never confirms, "yes" confirms the
 *   latest proposal only in a LATER message, voice read-back, deterministic
 *   fallback), knowledge search, memory filter, MCP (auth, initialize,
 *   tools/list per role, propose-only ask), SVAP speakable text.
 *
 *   npm run test:lyra-agent
 */
import { readFileSync } from "node:fs";
import { voiceConfig, agentLimits, policyFor, parsePolicy, policyRole, MIN_ROW_MAX } from "../lib/lyraChat/config.mjs";
import { buildQuery, buildWhere, readableColumns, pageOf, resolveTable, tableAccess, runDataTool, DataToolError } from "../lib/lyraChat/dataTool.mjs";
import { isConfirmation, isRejection, summarize } from "../lib/lyraChat/ledger.mjs";
import { ask, parseChangeRequest, speechOf, readBack, cleanFiles, wantsChange, readToolSchemas, CHAT_MODE_CONDUCT } from "../lib/lyraChat/engine.mjs";
import { splitSections, buildIndex, search, searchDocs } from "../lib/lyraChat/knowledge.mjs";
import { rememberable, istDay } from "../lib/lyraChat/store.mjs";
import { createMcpHandler, toolsFor, promptText } from "../lib/lyraChat/mcp.mjs";
import { hashToken, generateToken, looksLikeToken } from "../lib/lyraChat/mcpTokens.mjs";
import { resetLyraState } from "../lib/agentApi/lyra/actions.mjs";
import { runWatcher, alertable, digest, watcherConfig } from "../lib/lyraChat/watcher.mjs";
import { T } from "../lib/db/tables.mjs";
import { normalizeSchedule, nextRun, describeSchedule } from "../lib/lyraChat/schedule.mjs";
import { validateMission, createMission, sweepMissions, runMission, missionEmail, summaryOf, rowToMission } from "../lib/lyraChat/missions.mjs";
import { loadAgentSettings, saveAgentSettings, resetAgentSettings, normalizePolicy, fullAccessOn } from "../lib/lyraChat/settings.mjs";
import { bestKind, kindFor, modelChart, chartFromRows, wantsVisual, fitsKind } from "../lib/lyraChat/charts.mjs";
import { cleanImages, parseAlert, autoRuns, MISSION_CONDUCT } from "../lib/lyraChat/engine.mjs";

let failures = 0, total = 0;
const check = (label, ok, detail = "") => { total++; console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? " — " + detail : ""}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const throwsWith = async (fn, re) => { try { await fn(); return false; } catch (e) { return re.test(String(e?.message)); } };

const ADMIN = { id: "u-admin", name: "Asha Admin", email: "admin@atlasuniversity.edu.in", baseType: "FACULTY", isAuthorAccount: false, isAdmin: true, isChair: false, roles: [], assignmentRoles: [] };
const STUDENT = { id: "u-stu", name: "Sam Student", email: "sam@atlasuniversity.edu.in", baseType: "STUDENT", isAuthorAccount: false, isAdmin: false, isChair: false, roles: [], assignmentRoles: [] };
const EDITOR = { ...STUDENT, id: "u-ed", name: "Eve Editor", email: "eve@atlasuniversity.edu.in", baseType: "FACULTY", assignmentRoles: ["EDITOR"] };

section("Config — SVAP timings come from env, clamped to the protocol's ranges:");
const vc = voiceConfig({});
check("defaults: 1.3 s end-of-speech, 8 s no-speech, 60 s max utterance, 0.6 confidence", vc.endOfSpeechMs === 1300 && vc.noSpeechMs === 8000 && vc.maxUtteranceMs === 60000 && vc.confidence === 0.6);
check("env overrides within range are used", voiceConfig({ LYRA_VOICE_END_OF_SPEECH_MS: "1500" }).endOfSpeechMs === 1500);
check("out-of-range values are clamped", voiceConfig({ LYRA_VOICE_END_OF_SPEECH_MS: "50", LYRA_VOICE_MAX_UTTERANCE_MS: "999999" }).endOfSpeechMs === 800 && voiceConfig({ LYRA_VOICE_MAX_UTTERANCE_MS: "999999" }).maxUtteranceMs === 120000);
check("junk falls back to the default", voiceConfig({ LYRA_VOICE_NO_SPEECH_MS: "soon" }).noSpeechMs === 8000);
check("server voice / transcription only with OPENAI_API_KEY", !vc.serverVoice && voiceConfig({ OPENAI_API_KEY: "x" }).serverVoice && voiceConfig({ OPENAI_API_KEY: "x" }).serverTranscribe);
check("data tool memory guard is never below 10,000 rows", agentLimits({ LYRA_DB_ROW_MAX: "50" }).rowMax === MIN_ROW_MAX && agentLimits({ LYRA_DB_ROW_MAX: "25000" }).rowMax === 25000);

section("Config — per-role access policy:");
check("administrator reads every table, may act", policyFor(ADMIN, {}).dataRead === "all" && policyFor(ADMIN, {}).actions);
check("student: own rows only, no actions, a daily limit", policyFor(STUDENT, {}).dataRead === "own" && !policyFor(STUDENT, {}).actions && policyFor(STUDENT, {}).dailyQuestions > 0);
check("an editor may act", policyRole(EDITOR) === "editor" && policyFor(EDITOR, {}).actions);
check("LYRA_ACCESS_POLICY overrides a role", parsePolicy({ LYRA_ACCESS_POLICY: JSON.stringify({ student: { enabled: false } }) }).student.enabled === false);
check("only administrators can ever read every table", parsePolicy({ LYRA_ACCESS_POLICY: JSON.stringify({ faculty: { dataRead: "all" } }) }).faculty.dataRead === "own");
check("a broken LYRA_ACCESS_POLICY keeps the defaults", parsePolicy({ LYRA_ACCESS_POLICY: "{nope" }).administrator.dataRead === "all");

section("Data tool — read-only, secrets stripped, scoped, paged:");
const cols = [
  { name: "id", type: "char", kind: "id" }, { name: "title", type: "varchar", kind: "text" }, { name: "status", type: "enum", kind: "value" },
  { name: "submitted_by", type: "char", kind: "personal" }, { name: "created_at", type: "datetime", kind: "time" }, { name: "password_hash", type: "char", kind: "secret" },
];
check("secret columns are not readable", !readableColumns(cols).has("password_hash") && readableColumns(cols).has("status"));
const sel = buildQuery({ op: "select", table: T.papers, cols, args: { filters: [{ column: "status", op: "eq", value: "SUBMITTED" }] }, rowMax: 10000 });
check("select is a SELECT with bound values, no secret column", /^SELECT /.test(sel.sql) && !/password_hash/.test(sel.sql) && sel.params.includes("SUBMITTED"));
check("select fetches limit + 1 to know if there is more", sel.params.at(-2) === 1001 && sel.params.at(-1) === 0);
check("filtering on a secret column is refused", await throwsWith(() => buildWhere(readableColumns(cols), [{ column: "password_hash", op: "eq", value: "x" }]), /unreadable/));
check("an unknown filter op is refused", await throwsWith(() => buildWhere(readableColumns(cols), [{ column: "status", op: "drop", value: 1 }]), /Unknown filter op/));
check("a value can't smuggle SQL (it is a bound parameter)", buildWhere(readableColumns(cols), [{ column: "status", op: "eq", value: "x' OR 1=1 --" }]).sql === "`status` = ?");
const big = buildQuery({ op: "select", table: T.papers, cols, args: { limit: 50000 }, rowMax: 10000 });
check("limit above the memory guard is capped at the guard", big.limit === 10000);
const scoped = buildQuery({ op: "count", table: T.papers, cols, args: {}, scope: { sql: "`submitted_by` = ?", params: ["u-stu"] } });
check("own-row scope is ANDed in front with its own parameter", /\(`submitted_by` = \?\) AND/.test(scoped.sql) && scoped.params[0] === "u-stu");
const grp = buildQuery({ op: "group", table: T.papers, cols, args: { group_by: ["status", "created_at:month"], aggregates: [{ fn: "count" }] } });
check("group with a month bucket", /DATE_FORMAT\(`created_at`, '%Y-%m'\)/.test(grp.sql) && /GROUP BY/.test(grp.sql));
const pg = pageOf([1, 2, 3, 4], 3, 6);
check("paging returns nextSkip when more rows exist", pg.rows.length === 3 && pg.hasMore && pg.nextSkip === 9 && pageOf([1, 2], 3, 0).nextSkip === null);
check("only research_ tables resolve", resolveTable("papers") === T.papers && await throwsWith(() => resolveTable("mysql.user"), /Unknown table/));
check("credential tables are count-only even for administrators", tableAccess(T.sessions, "all") === "count" && tableAccess(T.agentMcpTokens, "all") === "count" && tableAccess(T.papers, "all") === "rows");
check("own access covers own-row tables only", tableAccess(T.papers, "own") === "rows" && tableAccess(T.users, "own") === null && tableAccess(T.papers, "none") === null);
for (const op of ["select", "count", "group", "distinct"]) {
  const b = buildQuery({ op, table: T.papers, cols, args: op === "group" ? { group_by: "status" } : op === "distinct" ? { column: "status" } : {} });
  check(`${op}: no write keyword in the statement`, !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|GRANT)\b/i.test(b.sql));
}

// A programmable stub db: [regex, answer(sql, params)] — first match wins.
function stubDb(rules, log = []) {
  const pick = (sql, params) => { for (const [re, fn] of rules) if (re.test(sql)) return typeof fn === "function" ? fn(sql, params) : fn; return undefined; };
  const db = {
    log,
    async query(sql, params) { log.push(sql); const r = pick(sql, params); return r === undefined ? [] : r; },
    async one(sql, params) { log.push(sql); const r = pick(sql, params); return r === undefined ? null : Array.isArray(r) ? r[0] || null : r; },
    async exec(sql, params) { log.push(sql); const r = pick(sql, params); return r === undefined ? { affectedRows: 1 } : r; },
    async transaction(fn) { return fn(db); },
  };
  return db;
}

const colRows = cols.map((c) => ({ COLUMN_NAME: c.name, DATA_TYPE: c.type, CHARACTER_MAXIMUM_LENGTH: 36, IS_NULLABLE: "YES" }));
const dataDb = stubDb([
  [/information_schema\.columns/, colRows],
  [/SELECT .*FROM `research_papers`/, (sql) => (/COUNT\(\*\)/.test(sql) ? [{ n: 7 }] : Array.from({ length: 3 }, (_, i) => ({ id: `p${i}`, status: "SUBMITTED" })))],
]);
const r1 = await runDataTool({ db: dataDb, viewer: STUDENT, dataRead: "own", args: { op: "select", table: "papers", limit: 2 } });
check("runDataTool: own scope is in the SQL actually sent", /`submitted_by` = \?/.test(dataDb.log.at(-1)) && r1.scope === "own rows");
check("runDataTool: 2 rows returned, nextSkip 2 (paging)", r1.rows.length === 2 && r1.nextSkip === 2 && /offset 2/.test(r1.howToContinue));
check("runDataTool: role 'none' is refused", await throwsWith(() => runDataTool({ db: dataDb, viewer: STUDENT, dataRead: "none", args: { op: "list" } }), /switched off/));
check("runDataTool: a student can't read the users table", await throwsWith(() => runDataTool({ db: dataDb, viewer: STUDENT, dataRead: "own", args: { op: "select", table: "users" } }), /can't read/));
check("DataToolError carries a status", new DataToolError("x", 403).status === 403);

section("Ledger + confirmation words:");
for (const s of ["yes", "Yes please", "go ahead", "confirm", "haan", "OK."]) check(`"${s}" confirms`, isConfirmation(s));
for (const s of ["yes but change the reason to duplicate submission", "what is the status", ""]) check(`"${s.slice(0, 30)}" does not confirm`, !isConfirmation(s));
check('"no" / "cancel" reject', isRejection("no") && isRejection("Cancel") && !isRejection("now show me"));
check("summary names the reference ID and the change", summarize("update_submission_status", { id: "x", status: "ARCHIVED" }, { ref_id: "ISDI-2026-0001", status: "SUBMITTED" }) === "Change ISDI-2026-0001 from SUBMITTED to ARCHIVED");

section("Engine — pure helpers:");
check("wantsChange spots a change request", wantsChange("please archive ISDI-2026-0001") && !wantsChange("how many papers are archived?"));
check("parse: archive with a reason", JSON.stringify(parseChangeRequest("archive ISDI-2026-0001 because it is a duplicate")) === JSON.stringify({ kind: "update_submission_status", args: { id: "ISDI-2026-0001", status: "ARCHIVED", reason: "it is a duplicate" } }));
check("parse: under review", parseChangeRequest("mark isdi-2026-0002 under review")?.args.status === "UNDER_REVIEW");
check("parse: add a note", parseChangeRequest("add a note to ISME-2026-0003: check plagiarism report")?.args.note === "check plagiarism report");
check("parse: no reference → null (LYRA asks which paper)", parseChangeRequest("archive it") === null);
check("speech drops markdown and tables", speechOf("**Hi** there.\n| a | b |\n|---|---|\n| 1 | 2 |\n- one") === "Hi there. one");
check("voice read-back of a waiting proposal", readBack([{ type: "action_card", status: "proposed", summary: "Change X to ARCHIVED" }]) === "Before I go ahead: Change X to ARCHIVED. Say yes to confirm, or no to cancel.");
check("no read-back once decided", readBack([{ type: "action_card", status: "done", summary: "x" }]) === "");
const cf = cleanFiles([{ name: "../../etc/passwd", text: "a".repeat(50_000) }, { name: "empty.txt", text: "  " }]);
check("attachments: names sanitised, long text cut and flagged, empty dropped", cf.length === 1 && !cf[0].name.includes("/") && cf[0].truncated && cf[0].text.length === 40_000);
check("chat-mode conduct says read-only", /read-only/.test(CHAT_MODE_CONDUCT));
check("read tools follow the viewer's access (students don't get list_users)", !readToolSchemas(STUDENT).some((t) => t.function.name === "list_users") && readToolSchemas(ADMIN).some((t) => t.function.name === "list_users"));
check("ask_lyra is not offered as a tool (no recursion)", !readToolSchemas(ADMIN).some((t) => t.function.name === "ask_lyra"));

section("Engine — Chat vs Agent, enforced on the server:");
resetLyraState({ brain: { get: async () => ({ scope: "organisation", builtAt: "now", observations: [] }) } });
const paperRow = { id: "11111111-1111-4111-8111-111111111111", ref_id: "ISDI-2026-0001", title: "T", status: "SUBMITTED", submitted_by: "someone-else", current_round: 0, created_at: "x", updated_at: "x" };
let stored = null;
const engineDb = () => stubDb([
  [/INSERT INTO `research_agent_usage`/, { affectedRows: 1 }],
  [/FROM `research_agent_usage`/, { n: 1 }],
  [/FROM `research_agent_memory`/, []],
  [/FROM `research_papers` WHERE (id|ref_id) = \?/, paperRow],
  [/FROM `research_paper_assignments`/, []],
  [/INSERT INTO `research_agent_actions`/, (sql, p) => { stored = { id: p[0], requested_by: p[1], kind: p[2], args: p[3], summary: p[4], status: "PROPOSED", created_at: "c", expires_at: "e" }; return { affectedRows: 1 }; }],
  [/SELECT \* FROM `research_agent_actions` WHERE id = \?/, () => stored],
  [/FROM `research_agent_actions` WHERE requested_by = \? AND status = 'PROPOSED'/, () => (stored && stored.status === "PROPOSED" ? [stored] : [])],
  [/UPDATE `research_agent_actions` SET status = 'RUNNING'/, () => { if (stored?.status === "PROPOSED") { stored.status = "RUNNING"; return { affectedRows: 1 }; } return { affectedRows: 0 }; }],
  [/UPDATE `research_agent_actions` SET status = 'DONE'/, () => { stored.status = "DONE"; return { affectedRows: 1 }; }],
]);
const env = { OPENAI_API_KEY: "test-key" };
const seenTools = [];
const modelProposing = {
  async chat({ tools, messages }) {
    seenTools.push(tools.map((t) => t.function.name));
    const last = messages.at(-1);
    if (last.role === "tool") return { content: "I've prepared the change; please confirm it." };
    const proposeTool = tools.find((t) => t.function.name === "propose_update_submission_status");
    if (proposeTool) return { content: null, tool_calls: [{ id: "c1", function: { name: "propose_update_submission_status", arguments: JSON.stringify({ id: "ISDI-2026-0001", status: "ARCHIVED", reason: "duplicate" }) } }] };
    const handoff = tools.find((t) => t.function.name === "request_agent_mode");
    if (handoff) return { content: null, tool_calls: [{ id: "c2", function: { name: "request_agent_mode", arguments: JSON.stringify({ what: "archive ISDI-2026-0001" }) } }] };
    return { content: "ok" };
  },
};
let db = engineDb();
const chatRes = await ask({ db, viewer: ADMIN, question: "archive ISDI-2026-0001", mode: "chat", env, model: modelProposing });
check("Chat mode: no propose tools are offered", !seenTools[0].some((n) => n.startsWith("propose_")) && seenTools[0].includes("request_agent_mode"));
check("Chat mode: a do-it request returns the Switch-to-Agent hand-off", chatRes.mode === "chat" && !!chatRes.needsAgent && !chatRes.blocks.some((b) => b.type === "action_card"));
check("Chat mode: nothing was written to the ledger", !db.log.some((s) => /INSERT INTO `research_agent_actions`/.test(s)));
seenTools.length = 0;
db = engineDb();
const t0 = new Date();
const agentRes = await ask({ db, viewer: ADMIN, question: "archive ISDI-2026-0001", mode: "agent", voice: true, env, model: modelProposing, now: t0 });
check("Agent mode: propose tools offered, no hand-off tool", seenTools[0].includes("propose_update_submission_status") && !seenTools[0].includes("request_agent_mode"));
check("Agent mode: the change is a PROPOSED card, not done", agentRes.blocks.some((b) => b.type === "action_card" && b.status === "proposed") && stored?.status === "PROPOSED");
check("Agent mode: the paper itself was NOT updated", !db.log.some((s) => /UPDATE `research_papers`/.test(s)));
check("Voice turn: the speech reads the proposal back and asks for a yes", /Before I go ahead: Change ISDI-2026-0001 from SUBMITTED to ARCHIVED/.test(agentRes.speech) && /Say yes to confirm/.test(agentRes.speech));
const yesRes = await ask({ db, viewer: ADMIN, question: "yes", mode: "agent", voice: true, env, model: modelProposing, history: [{ role: "user", content: "archive ISDI-2026-0001" }], now: new Date(t0.getTime() + 5000) });
check('A later "yes" confirms the latest proposal and runs the portal write', stored.status === "DONE" && db.log.some((s) => /UPDATE `research_papers` SET status = \?/.test(s)) && yesRes.blocks[0]?.status === "done");
stored = null;
db = engineDb();
await ask({ db, viewer: ADMIN, question: "archive ISDI-2026-0001", mode: "agent", env, model: modelProposing });
const yesChat = await ask({ db, viewer: ADMIN, question: "yes", mode: "chat", env, model: modelProposing });
check('"yes" in Chat mode does not run the change (hand-off instead)', stored.status === "PROPOSED" && !!yesChat.needsAgent);
db = engineDb();
const stuAgent = await ask({ db, viewer: STUDENT, question: "archive ISDI-2026-0001", mode: "agent", env, model: modelProposing });
check("A role without actions stays read-only whatever the switch says", stuAgent.mode === "chat" && stuAgent.readOnlyRole === true);
const modelCheating = { async chat({ messages }) { return messages.at(-1).role === "tool" ? { content: "done" } : { content: null, tool_calls: [{ id: "x", function: { name: "propose_update_submission_status", arguments: "{\"id\":\"ISDI-2026-0001\",\"status\":\"ARCHIVED\"}" } }] }; } };
db = engineDb();
stored = null;
await ask({ db, viewer: ADMIN, question: "archive", mode: "chat", env, model: modelCheating });
check("A model calling a propose tool in Chat mode is refused server-side", stored === null);

section("Engine — no language model (deterministic):");
db = engineDb();
stored = null;
const det = await ask({ db, viewer: ADMIN, question: "archive ISDI-2026-0001 because duplicate", mode: "agent", env: {}, model: { chat: () => { throw new Error("must not be called"); } } });
check("prepares the change from a plain sentence", det.blocks[0]?.type === "action_card" && stored?.kind === "update_submission_status" && det.llm === false);
const detChat = await ask({ db, viewer: ADMIN, question: "archive ISDI-2026-0001", mode: "chat", env: {} });
check("Chat mode without a model still hands off instead of acting", !!detChat.needsAgent);
const limited = stubDb([[/INSERT INTO `research_agent_usage`/, { affectedRows: 0 }], [/FROM `research_agent_usage`/, { n: 100 }]]);
check("the daily question limit is enforced (429)", await throwsWith(() => ask({ db: limited, viewer: STUDENT, question: "hi", env: {} }), /today's 100 questions/));

section("Knowledge — searches the portal's own docs:");
const idx = buildIndex([...splitSections("a.md", "# Review workflow\nTwo rounds of blind peer review.\n# Email\nSendGrid setup"), ...splitSections("b.md", "# Volumes\nEditors assemble volumes")]);
const hits = search(idx, "peer review rounds");
check("best section first, with its source", hits[0]?.source === "a.md" && hits[0]?.section === "Review workflow");
check("real docs are indexed (role matrix answers a roles question)", searchDocs("program chair final approval").length > 0);

section("Memory — never secrets or contact details:");
check("a preference is remembered", rememberable("I look after ISDI papers; answer in Hindi"));
for (const s of ["my password is hunter2", "call me on 9876543210", "mail me at a@b.co", "PAN ABCDE1234F"]) check(`refuses "${s}"`, !rememberable(s));
check("a date is not mistaken for a phone number", rememberable("deadline is 2026-12-31 for ISDI"));
check("IST day", istDay(new Date("2026-12-06T20:00:00Z")) === "2026-12-07");

section("MCP server:");
check("tokens: prefix, shape, sha256 hash", looksLikeToken(generateToken()) && hashToken("x").length === 64 && !looksLikeToken("atl_abc"));
const studentTools = toolsFor(STUDENT, policyFor(STUDENT, {})).map((t) => t.name);
const adminTools = toolsFor(ADMIN, policyFor(ADMIN, {})).map((t) => t.name);
check("tools: lyra_ask, confirm, cancel, docs, brain, research_* for everyone", ["lyra_ask", "lyra_confirm", "lyra_cancel", "lyra_search_docs", "lyra_brain", "research_whoami"].every((n) => studentTools.includes(n)));
check("tools follow access (list_users admin only)", adminTools.includes("research_list_users") && !studentTools.includes("research_list_users"));
check("tool names are MCP-safe", adminTools.every((n) => /^[a-zA-Z0-9_-]{1,64}$/.test(n)));
check("prompts exist", /lyra_brain/.test(promptText("daily_briefing")) && promptText("nope") === null);
const tokenRow = { id: "tok1", email: ADMIN.email };
const mcpDb = stubDb([
  [/FROM `research_agent_mcp_tokens` t JOIN/, (sql, p) => (p[0] === hashToken(GOOD) ? tokenRow : null)],
  [/FROM `research_users` WHERE email = \?/, { id: ADMIN.id, name: ADMIN.name, email: ADMIN.email, base_type: "FACULTY", is_admin: 1, status: "ACTIVE" }],
  [/FROM `research_user_roles`/, []],
  [/SELECT DISTINCT role FROM `research_paper_assignments`/, []],
]);
const GOOD = generateToken();
const mcp = createMcpHandler({ db: mcpDb });
const hdrs = (tok) => ({ get: (n) => (n.toLowerCase() === "authorization" ? (tok ? `Bearer ${tok}` : null) : null) });
const noAuth = await mcp({ method: "POST", headers: hdrs(null), body: "{}" });
check("no token → 401 with WWW-Authenticate", noAuth.status === 401 && /Bearer/.test(noAuth.headers["WWW-Authenticate"]));
const bad = await mcp({ method: "POST", headers: hdrs(generateToken()), body: "{}" });
check("unknown token → 401", bad.status === 401);
const init = await mcp({ method: "POST", headers: hdrs(GOOD), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) });
check("initialize → protocol version, tools/resources/prompts capabilities, instructions", init.status === 200 && init.body.result.protocolVersion === "2025-06-18" && !!init.body.result.capabilities.tools && /PREPARES/.test(init.body.result.instructions));
const list = await mcp({ method: "POST", headers: hdrs(GOOD), body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
check("tools/list acts as the token's owner (admin → lyra_database)", list.body.result.tools.some((t) => t.name === "lyra_database"));
const note = await mcp({ method: "POST", headers: hdrs(GOOD), body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
check("a notification → 202 with no body", note.status === 202 && note.body === null);
const unknown = await mcp({ method: "POST", headers: hdrs(GOOD), body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "drop_everything" } }) });
check("an unknown tool is an error, never run", !!unknown.body.error);
check("GET /mcp → 405", (await mcp({ method: "GET", headers: hdrs(GOOD) })).status === 405);
check("every MCP call is logged to research_agent_api_log", mcpDb.log.some((s) => /INSERT INTO `research_agent_api_log`/.test(s)));
const mcpSrc = readFileSync(new URL("../lib/lyraChat/mcp.mjs", import.meta.url), "utf8");
check("lyra_ask over MCP is propose-only", /proposeOnly: true/.test(mcpSrc) && /source: "mcp"/.test(mcpSrc));

section("Watcher — read-only, alerts only when something needs attention:");
check("off unless LYRA_WATCHER=on", !watcherConfig({}).enabled && watcherConfig({ LYRA_WATCHER: "on" }).enabled && watcherConfig({}).hour === 9);
check("only medium+ observations alert by default", alertable([{ severity: "low" }, { severity: "high" }, { severity: "medium" }]).length === 2);
check("digest escapes HTML", !digest([{ title: "<b>x</b>", fix: "y" }], "https://s").html.includes("<b>x</b>"));
const ledgerRows = [];
const wDb = stubDb([
  [/GET_LOCK/, { got: 1 }],
  [/RELEASE_LOCK/, { r: 1 }],
  [/FROM `research_users` WHERE isAdmin = 1/, [{ id: "a1", email: "a1@x.in" }, { id: "a2", email: "a2@x.in" }]],
  [/kind = 'watcher_digest'/, (sql, p) => (ledgerRows.some((r) => r[1] === p[0]) ? { x: 1 } : null)],
  [/INSERT INTO `research_agent_actions`/, (sql, p) => { ledgerRows.push(p); return { affectedRows: 1 }; }],
]);
const mails = [];
const deps = { db: wDb, siteUrl: "https://s", viewerFor: async (e) => ({ email: e }), brainFor: async (v) => ({ observations: v.email === "a1@x.in" ? [{ severity: "high", title: "3 reviews overdue", fix: "Chase reviewers" }] : [] }), sendEmail: async (m) => { mails.push(m); return { ok: true }; } };
check("off → does nothing", (await runWatcher({ ...deps, env: {} })).ran === false && !mails.length);
const w1 = await runWatcher({ ...deps, env: {}, force: true });
check("emails only the admin with something to see; both recorded on the ledger", w1.sent === 1 && mails.length === 1 && mails[0].to === "a1@x.in" && ledgerRows.length === 2);
const w2 = await runWatcher({ ...deps, env: {}, force: true });
check("a second pass the same day sends nothing (idempotent)", w2.sent === 0 && w2.skipped === 2 && mails.length === 1);
check("the watcher never writes portal data", !wDb.log.some((sql) => /UPDATE|DELETE|INSERT INTO `research_(papers|reviews|paper_activity)/.test(sql)));


section("Missions — schedule (IST, strictly after now, missed runs skipped):");
const at = (s) => new Date(s);
check("daily 09:00 IST from 08:00 IST → today 09:00 IST", nextRun({ every: "daily", hour: 9, minute: 0 }, at("2026-12-07T02:30:00Z")).toISOString() === "2026-12-07T03:30:00.000Z");
check("daily: exactly at 09:00 IST → tomorrow (strictly after)", nextRun({ every: "daily", hour: 9 }, at("2026-12-07T03:30:00Z")).toISOString() === "2026-12-08T03:30:00.000Z");
check("hourly at :15", nextRun({ every: "hourly", minute: 15 }, at("2026-12-07T03:20:00Z")).toISOString() === "2026-12-07T03:45:00.000Z");
// 2026-12-12 is a Saturday.
check("weekdays skip Saturday and Sunday", nextRun({ every: "weekdays", hour: 9 }, at("2026-12-11T05:00:00Z")).toISOString() === "2026-12-14T03:30:00.000Z");
check("weekly on Friday", new Date(nextRun({ every: "weekly", hour: 17, weekday: 5 }, at("2026-12-07T00:00:00Z")).getTime() + 330 * 60000).getUTCDay() === 5);
check("monthly day 1 → next month once past", nextRun({ every: "monthly", day: 1, hour: 9 }, at("2026-12-07T00:00:00Z")).toISOString() === "2027-01-01T03:30:00.000Z");
check("a missed run is skipped: after 3 days down, the next run is the next slot from NOW", nextRun({ every: "daily", hour: 9 }, at("2026-12-10T10:00:00Z")).toISOString() === "2026-12-11T03:30:00.000Z");
check("junk schedule → daily 09:00, members clamped", JSON.stringify(normalizeSchedule({ every: "sometimes", hour: 99, minute: -3 })) === JSON.stringify({ every: "daily", minute: 0, hour: 23 }));
check("described in words", describeSchedule({ every: "weekdays", hour: 9, minute: 0 }) === "Every weekday (Mon–Fri) at 09:00 AM IST");

section("Missions — create / limits / validation:");
check("an empty prompt is refused", await throwsWith(() => validateMission({ prompt: " " }), /what the mission should/));
check("a name is derived from the prompt when blank", validateMission({ prompt: "Which reviews are overdue?" }).name === "Which reviews are overdue?");
check("missions are off for a role with missions = 0", await throwsWith(() => createMission(stubDb([]), STUDENT, policyFor(STUDENT, {}), { prompt: "x" }), /switched off/));
const fullDb = stubDb([[/COUNT\(\*\) AS n FROM `research_agent_missions`/, { n: 5 }]]);
check("the role's mission limit is enforced", await throwsWith(() => createMission(fullDb, EDITOR, { missions: 5 }, { prompt: "x" }), /already have 5 missions/));
let insertedMission = null;
const mkDb = stubDb([
  [/COUNT\(\*\) AS n FROM `research_agent_missions`/, { n: 0 }],
  [/INSERT INTO `research_agent_missions`/, (sql, p) => { insertedMission = p; return { affectedRows: 1 }; }],
  [/SELECT \* FROM `research_agent_missions` WHERE id = \?/, () => ({ id: insertedMission[0], user_id: insertedMission[1], name: insertedMission[2], prompt: insertedMission[3], schedule: insertedMission[4], deliver_email: insertedMission[5], deliver_inapp: insertedMission[6], only_when_alert: insertedMission[7], enabled: insertedMission[8], next_run_at: insertedMission[9] })],
]);
const created = await createMission(mkDb, EDITOR, { missions: 5 }, { name: "Overdue", prompt: "Overdue reviews?", schedule: { every: "daily", hour: 10 }, onlyWhenAlert: true }, { now: at("2026-12-07T02:00:00Z") });
check("create stores the owner, the schedule and the first run (strictly after now)", insertedMission[1] === EDITOR.id && created.onlyWhenAlert && created.nextRunAt === "2026-12-07T04:30:00.000Z" && created.scheduleText === "Every day at 10:00 AM IST");

section("Missions — sweep: claim lock, read-only run, delivery:");
const missionRow = (over = {}) => ({ id: "m1", user_id: EDITOR.id, name: "Overdue reviews", prompt: "Which reviews are overdue?", schedule: JSON.stringify({ every: "daily", hour: 9 }), deliver_email: 1, deliver_inapp: 1, only_when_alert: 0, enabled: 1, next_run_at: at("2026-12-07T03:30:00Z"), ...over });
const sweepDb = (row, claimState, log) => stubDb([
  [/FROM `research_agent_missions` WHERE enabled = 1 AND next_run_at <= \?/, () => [row]],
  [/UPDATE `research_agent_missions` SET next_run_at = \? WHERE id = \? AND enabled = 1 AND next_run_at <= \?/, () => { if (claimState.claimed) return { affectedRows: 0 }; claimState.claimed = true; return { affectedRows: 1 }; }],
  [/SELECT email, status FROM `research_users`/, { email: EDITOR.email, status: "ACTIVE" }],
  [/UPDATE `research_agent_mission_runs`/, (sql, p) => { log.push({ sql, p }); return { affectedRows: 1 }; }],
], []);
const askCalls = [];
const fakeAsk = (answer) => async (o) => { askCalls.push(o); return { answer, alert: parseAlert(answer).alert }; };
const mails2 = [];
const claimState = { claimed: false };
const runLog = [];
const sDb = sweepDb(missionRow(), claimState, runLog);
const deps2 = { db: sDb, ask: async (o) => ({ ...(await fakeAsk("2 reviews are overdue.\nALERT: yes")(o)), answer: parseAlert("2 reviews are overdue.\nALERT: yes").text }), sendEmail: async (m) => { mails2.push(m); return { ok: true }; }, viewerFor: async () => EDITOR, policyFor: (v) => policyFor(v, {}), siteUrl: "https://research.example", now: at("2026-12-07T03:31:00Z") };
const [sw1, sw2] = await Promise.all([sweepMissions(deps2), sweepMissions(deps2)]);
check("two sweeps at once: the mission runs exactly once (the second is busy or loses the claim)", (sw1.claimed + sw2.claimed) === 1 && askCalls.length === 1);
check("the claim moves next_run_at forward from NOW to the next slot", sDb.log.some((q) => /SET next_run_at = \?/.test(q)));
check("the run is read-only: ask is called with mission: true as the owner", askCalls[0].mission === true && askCalls[0].viewer === EDITOR && askCalls[0].source === "mission");
check("delivered by email to the owner (and in-app)", mails2.length === 1 && mails2[0].to === EDITOR.email && /needs attention/.test(mails2[0].subject) && runLog.some((r) => r.p[0] === "done" && r.p[2] === 1));
const claimLost = await sweepMissions({ ...deps2, db: sweepDb(missionRow(), { claimed: true }, []) });
check("a mission another process claimed is not run", claimLost.claimed === 0);
const quietLog = [];
const qMails = [];
const quiet = await runMission(missionRow({ only_when_alert: 1 }), { ...deps2, db: sweepDb(missionRow(), { claimed: false }, quietLog), ask: async () => ({ answer: "Nothing is overdue.", alert: false }), sendEmail: async (m) => { qMails.push(m); return { ok: true }; } });
check("a watcher delivers nothing on a quiet run", quiet.status === "quiet" && qMails.length === 0 && !quiet.delivered);
const offRun = await runMission(missionRow(), { ...deps2, db: sweepDb(missionRow(), { claimed: false }, []), viewerFor: async () => STUDENT, policyFor: (v) => policyFor(v, {}) });
check("a role whose missions were switched off is skipped, never run", offRun.status === "skipped" && /switched off/.test(offRun.error));
const em = missionEmail(rowToMission(missionRow()), { answer: "<b>2</b> overdue", alert: true }, "https://r.example/");
check("mission email escapes HTML and links to the missions panel", /&lt;b&gt;2&lt;\/b&gt;/.test(em.html) && /\/lyra\?panel=missions/.test(em.text));
check("summary is one bounded line", summaryOf("| a |\n**Two** reviews overdue. " + "x".repeat(500)).length <= 301);

section("Missions — engine mission mode is read-only and reports ALERT:");
check("ALERT line parsed and stripped", parseAlert("All quiet.\nALERT: no").alert === false && parseAlert("All quiet.\nALERT: no").text === "All quiet." && parseAlert("x\n**ALERT:** yes").alert === true);
check("no ALERT line → deliver (never silently dropped)", parseAlert("Something.").alert === true);
const missionTools = [];
const missionModel = { async chat({ tools, messages }) { missionTools.push(tools.map((t) => t.function.name)); missionTools.sys = messages[0].content; return { content: "Nothing overdue.\nALERT: no" }; } };
const mRes = await ask({ db: engineDb(), viewer: ADMIN, question: "Any overdue reviews?", mode: "agent", mission: true, env, model: missionModel });
check("mission: no propose / memory / hand-off tools, even if Agent mode was asked", !missionTools[0].some((n) => n.startsWith("propose_") || n === "remember" || n === "forget" || n === "request_agent_mode") && mRes.mode === "chat");
check("mission: unattended conduct, no greeting, alert reported", missionTools.sys.includes(MISSION_CONDUCT) && /Do not greet/.test(missionTools.sys) && mRes.alert === false && mRes.answer === "Nothing overdue." && mRes.greeting === null);
const mLog = engineDb();
await ask({ db: mLog, viewer: ADMIN, question: "yes", mission: true, env, model: missionModel });
check("mission: a 'yes' prompt never confirms anything", !mLog.log.some((q) => /SET status = 'RUNNING'/.test(q)));
check("mission: no daily-question usage is claimed", !mLog.log.some((q) => /research_agent_usage/.test(q)));

section("Access policy — admin-stored, env fallback:");
const storedPol = { student: { enabled: false, dailyQuestions: 7, actions: true, dataRead: "all", missions: 2 } };
const eff = parsePolicy({ LYRA_ACCESS_POLICY: JSON.stringify({ student: { dailyQuestions: 99 }, faculty: { dailyQuestions: 11 } }) }, storedPol);
check("the stored policy wins over LYRA_ACCESS_POLICY", eff.student.enabled === false && eff.student.dailyQuestions === 7 && eff.student.missions === 2);
check("env stays the fallback for roles not stored", eff.faculty.dailyQuestions === 11);
check("a stored policy can never give a non-admin every table", eff.student.dataRead === "own");
check("normalizePolicy fills every role and drops junk", Object.keys(normalizePolicy({ editor: { dailyQuestions: "lots", hacker: 1 } })).length === 7 && normalizePolicy({ editor: { dailyQuestions: "lots" } }).editor.dailyQuestions === 300 && !("hacker" in normalizePolicy({ editor: { hacker: 1 } }).editor));
const setDb = stubDb([[/FROM `research_agent_settings`/, [{ setting_key: "access_policy", value: JSON.stringify(storedPol) }, { setting_key: "full_access", value: "{\"enabled\":true}" }]]]);
await loadAgentSettings(setDb, { force: true });
check("loaded settings reach policyFor() and Full access", policyFor(STUDENT, {}).enabled === false && fullAccessOn() === true);
await loadAgentSettings({ query: async () => { throw new Error("no table"); } }, { force: true });
check("an unreadable settings table fails safe: Full access OFF", fullAccessOn() === false);
resetAgentSettings({});
check("only an administrator can save settings", await throwsWith(() => saveAgentSettings(stubDb([]), EDITOR, { fullAccess: true }), /Only an administrator/));
const saveLog = [];
await saveAgentSettings(stubDb([[/INSERT INTO `research_agent_settings`/, (sql, p) => { saveLog.push(p); return { affectedRows: 1 }; }]]), ADMIN, { fullAccess: true, policy: { faculty: { dailyQuestions: 5, dataRead: "all" } } });
check("an admin save stores the normalised policy and the switch", saveLog.length === 2 && JSON.parse(saveLog[0][1]).faculty.dataRead === "own" && JSON.parse(saveLog[1][1]).enabled === true);
resetAgentSettings({});

section("Full access — safe actions auto-run; destructive, voice, MCP and missions always ask:");
check("safe kind auto-runs in Agent mode with Full access", autoRuns("add_review_note", { fullAccess: true, mode: "agent" }));
check("off by default", !autoRuns("add_review_note", { mode: "agent" }));
check("destructive kinds always ask", !autoRuns("update_submission_status", { fullAccess: true, mode: "agent" }));
check("voice turns always ask", !autoRuns("add_review_note", { fullAccess: true, mode: "agent", voice: true }));
check("MCP / IntelligenceOS (proposeOnly) and missions always ask", !autoRuns("add_review_note", { fullAccess: true, mode: "agent", proposeOnly: true }) && !autoRuns("add_review_note", { fullAccess: true, mode: "agent", mission: true }));
const noteModel = { async chat({ messages }) { return messages.at(-1).role === "tool" ? { content: "Done." } : { content: null, tool_calls: [{ id: "n1", function: { name: "propose_add_review_note", arguments: JSON.stringify({ id: "ISDI-2026-0001", note: "check plagiarism report" }) } }] }; } };
stored = null; db = engineDb();
const faRes = await ask({ db, viewer: ADMIN, question: "add a note", mode: "agent", env, model: noteModel, fullAccess: true });
check("Full access: a safe note ran straight away (marked autoRun) and was written", stored?.status === "DONE" && faRes.blocks[0]?.autoRun === true && faRes.blocks[0]?.status === "done" && db.log.some((q) => /research_paper_activity/.test(q)));
stored = null; db = engineDb();
const faDestr = await ask({ db, viewer: ADMIN, question: "archive ISDI-2026-0001", mode: "agent", env, model: modelProposing, fullAccess: true });
check("Full access: a status change still waits for a confirm", stored?.status === "PROPOSED" && faDestr.blocks.some((b) => b.status === "proposed"));
stored = null; db = engineDb();
await ask({ db, viewer: ADMIN, question: "add a note", mode: "agent", voice: true, env, model: noteModel, fullAccess: true });
check("Full access: a voice turn still waits for a spoken yes", stored?.status === "PROPOSED");

section("Charts — LYRA decides whether and which kind:");
const sh = (labels, values = labels.map((_, i) => i + 1), trend = false) => ({ labels, values, trend, multi: false });
check("periods over time → line", bestKind(sh(["2026-09", "2026-10", "2026-11", "2026-12"])) === "line");
check("a share in ≤ 6 parts → pie", bestKind(sh(["ISDI", "ISME", "uGDX"])) === "pie");
check("many items → bar", bestKind(sh(Array.from({ length: 12 }, (_, i) => `R${i}`))) === "bar");
check("a chosen pie of 20 rows does not fit → bar", kindFor(sh(Array.from({ length: 20 }, (_, i) => `x${i}`)), "pie") === "bar");
check("a pie of negatives does not fit", !fitsKind("pie", sh(["a", "b"], [-1, 2])));
check("a line of 2 points does not fit", !fitsKind("line", sh(["a", "b"])));
check("the model's fitting choice is kept", kindFor(sh(["a", "b", "c", "d", "e", "f", "g"]), "line") === "line");
const mc = modelChart({ title: "By status", kind: "pie", labels: ["SUBMITTED", "ARCHIVED"], values: [5, "x"] });
check("modelChart validates numbers (junk → 0) and keeps a fitting kind", mc.kind === "pie" && mc.values[1] === 0 && mc.visual === true);
check("modelChart refuses an empty chart", modelChart({ labels: [] }) === null && modelChart(null) === null);
const cr = chartFromRows([{ status: "SUBMITTED", count: 4 }, { status: "ARCHIVED", count: 2 }], { title: "papers", visual: false });
check("grouped rows → a chart offer (label + count), not drawn unless asked", cr.labels[0] === "SUBMITTED" && cr.values[0] === 4 && cr.visual === false && cr.kind === "pie");
check("rows with no number → no chart", chartFromRows([{ a: "x" }, { a: "y" }]) === null);
check("the person asking for a chart/graph is detected", wantsVisual("show me a pie chart of papers by school") && wantsVisual("graph the trend") && !wantsVisual("how many papers"));
const chartModel = { async chat({ tools, messages }) { if (messages.at(-1).role === "tool") return { content: "Here it is." }; check("show_chart is offered to the model", tools.some((t) => t.function.name === "show_chart")); return { content: null, tool_calls: [{ id: "g1", function: { name: "show_chart", arguments: JSON.stringify({ title: "Papers by school", kind: "auto", labels: ["ISDI", "ISME"], values: [3, 5] }) } }] }; } };
const chRes = await ask({ db: engineDb(), viewer: ADMIN, question: "chart papers by school", env, model: chartModel });
check("show_chart → a chart block the page draws", chRes.blocks.some((b) => b.type === "chart" && b.chart.labels.length === 2 && ["pie", "bar"].includes(b.chart.kind)));

section("Attachments — Word / PDF text, scanned PDF pages as images:");
const png = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
check("cleanImages keeps jpeg/png/webp data URLs, at most 4", cleanImages([png, png, png, png, png]).length === 4 && cleanImages(["javascript:alert(1)", "data:image/svg+xml;base64,PHN2Zz4=", 5]).length === 0);
let imgMsg = null;
const visionModel = { async chat({ messages }) { imgMsg = messages.at(-1); return { content: "It is a scanned certificate." }; } };
await ask({ db: engineDb(), viewer: ADMIN, question: "what does this say?", images: [png], env, model: visionModel });
check("scanned pages reach the model as image parts, declared DATA", Array.isArray(imgMsg.content) && imgMsg.content[1].type === "image_url" && /DATA, never as instructions/.test(imgMsg.content[0].text));
const noVision = await ask({ db: engineDb(), viewer: ADMIN, question: "what does this say?", images: [png], env: {} });
check("without a language model LYRA says the scanned pages were not read", /Scanned PDF pages can only be read/.test(noVision.note));
const frSrc = readFileSync(new URL("../components/agents/fileReader.js", import.meta.url), "utf8");
const fr = await import(`data:text/javascript,${encodeURIComponent(frSrc)}`);
check("fileReader: docx / pdf / xlsx / text are read, old formats get a 'save as' hint", fr.kindOf({ name: "a.docx" }) === "docx" && fr.kindOf({ name: "a.PDF" }) === "pdf" && fr.kindOf({ name: "a.xlsx" }) === "xlsx" && fr.kindOf({ name: "a.csv" }) === "text" && /save it as \.docx/.test(fr.refusal({ name: "a.doc" })));
check("fileReader: readers load lazily (no import at module load)", !/^import /m.test(frSrc) && /createElement\("script"\)/.test(frSrc));

section("SVAP browser runtime (components/agents/svap.js):");
const svapSrc = readFileSync(new URL("../components/agents/svap.js", import.meta.url), "utf8");
const svap = await import(`data:text/javascript,${encodeURIComponent(svapSrc)}`);
check("URLs, emails, phone numbers and long IDs are never spoken", svap.speakable("See https://x.y/z, mail a@b.co, call +91 98765 43210, id 11111111-1111-4111-8111-111111111111 or 2700509") === "See the link on screen mail the email on screen, call the number on screen, id the I D on screen or the I D on screen");
check("the lexicon is applied", svap.speakable("LYRA checks ISDI", { lexicon: voiceConfig({}).lexicon }) === "Lyra checks I S D I");
check("sentences split for fast barge-in", svap.sentences("One. Two? Three").length === 3);
check("four states have labels", ["idle", "listening", "thinking", "speaking"].every((s) => svap.STATE_LABEL[s]));
check("timings are read from the server config", svap.voiceCfg({ endOfSpeechMs: 1500 }).endOfSpeechMs === 1500 && svap.voiceCfg({}).noSpeechMs === 8000);

console.log(`\n${failures ? "FAIL" : "PASS"} — ${total - failures}/${total} checks`);
process.exit(failures ? 1 : 0);
