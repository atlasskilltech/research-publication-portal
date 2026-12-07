/**
 * LYRA data memory (ATLAS IntelligenceOS docs/AGENT_ETIQUETTE_AND_MEMORY.md
 * Part B1 + B4, with Amendment 1 / 2 redaction): a READ-ONLY scan of the
 * portal's own MySQL tables.
 *
 *   - Enumerates the portal's tables from information_schema. The database is
 *     SHARED with other applications, so only the portal's own `research_…`
 *     tables are ever read (lib/db/tables.mjs).
 *   - Per table: exact row count (statement-timed), newest / oldest record time,
 *     columns with type and fill rate from a bounded sample (≤ 200 newest rows
 *     by primary key), top values + counts of low-cardinality VOCABULARY
 *     columns only, declared foreign keys and likely `…_id` links, and a
 *     one-line purpose.
 *   - Never reads a secret column (not even for a fill rate); personal and
 *     free-text columns are probed with `col IS NOT NULL` only, so their
 *     values never leave MySQL. Tables holding credentials / web sessions /
 *     pending registrations are counted but not sampled.
 *   - Load safety: one table at a time, a per-statement timeout (5 s:
 *     MAX_EXECUTION_TIME hint on MySQL, SET STATEMENT max_statement_time on
 *     MariaDB, plus a client-side race), a short pause between tables, and a
 *     total time budget; tables not reached are gaps and are scanned FIRST on
 *     the next run (resume). A failing table is a gap, never a zero.
 *   - Single-flight: one build per process (shared promise) and across
 *     processes (MySQL GET_LOCK — a named lock, no table).
 *   - Stored IN MEMORY (the portal has no settings table and this change adds
 *     no table / migration): built lazily in the background on first use, kept
 *     for 24 h, rebuilt by `refresh=1` (key / administrator; at most once per
 *     5 minutes).
 *
 * Visibility (B4 "filtered by the acting user's permissions"): the key on its
 * own and administrators get the full memory; anyone else gets the STRUCTURE
 * only (tables, columns, types, links, purpose — no counts, fill rates,
 * values or dates), marked `scope: "structure"`.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { TABLE_PREFIX } from "../../db/tables.mjs";
import { PAPER_STATUSES } from "../../repos/paperStats.mjs";
import { seesAll } from "../access.mjs";
import { personaInfo, LYRA } from "./persona.mjs";
import { classifyColumn, keepsValues, sampleValueOk } from "./redact.mjs";
import { recordActivity } from "./activity.mjs";

export const MEMORY_VERSION = 1;
export const SAMPLE_ROWS = 200;
export const TOP_VALUES = 15;
export const LOW_CARDINALITY = 30;
export const STATEMENT_TIMEOUT_MS = 5_000;
export const PAUSE_MS = 50;
export const DEFAULT_BUDGET_MS = 2 * 60_000;
export const MEMORY_MAX_AGE_MS = 24 * 3600_000;
export const REFRESH_MIN_MS = 5 * 60_000;
export const FIRST_BUILD_WAIT_MS = 10_000;
export const LOCK_NAME = "research_lyra_memory_scan";

const IDENT = /^[A-Za-z0-9_]{1,64}$/;
const q = (id) => {
  if (!IDENT.test(id)) throw new Error("bad identifier");
  return `\`${id}\``;
};

/** Tables that are counted but never sampled (credentials, web sessions, pending registrations). */
export const COUNT_ONLY = new Set(["sessions", "auth_tokens", "oauth_states", "agent_api_keys", "agent_mcp_tokens", "agent_memory", "agent_missions", "agent_mission_runs", "agent_settings", "author_registrations", "user_identities"].map((t) => TABLE_PREFIX + t));

/** One-line purpose per table (plain English, no data). */
const PURPOSE = {
  migrations: "Database migration history",
  users: "Portal accounts (faculty, students, AIDC authors) with account type, school and status",
  sessions: "Signed-in web sessions",
  user_roles: "Portal roles held by each account (Administrator, SPOC, Desk / Peer Reviewer, Editor, Program Chair)",
  auth_tokens: "One-time sign-in / password tokens",
  user_identities: "Google sign-in identities linked to accounts",
  oauth_states: "Short-lived Google sign-in states",
  author_profiles: "AIDC external author profiles",
  author_registrations: "AIDC author registrations started but not finished",
  papers: "Research paper submissions with reference ID, school, status and review round",
  paper_authors: "Authors listed on each submission",
  paper_manuscripts: "Uploaded manuscript versions per submission",
  paper_assignments: "Per-paper assignments: SPOC, desk reviewer, peer reviewer, editor, with due dates",
  paper_activity: "Audit trail of every step on a paper (submitted, assigned, reviewed, decided, published …)",
  reviews: "Desk and peer reviews per round with recommendation and scores",
  revisions: "Revision requests (minor / major) and the author's revised submissions",
  editorial_decisions: "Editorial decisions per round (accept, minor / major revision, reject) and their release to the author",
  paper_ref_counters: "Running numbers for paper reference IDs (ISDI-2026-0001 …)",
  decision_approvals: "Program Chair final approvals of accept / revision decisions",
  volumes: "Journal volumes",
  issues: "Issues within each journal volume",
  publications: "Papers scheduled or published in a journal issue",
  achievements: "Faculty achievements (professional, fellowship, award, consultancy, grant) and their verification",
  achievement_files: "Evidence files attached to achievements",
  achievement_links: "Imported links attached to achievements",
  achievement_contributors: "Co-authors / inventors on achievements",
  faculty_profiles: "Faculty research profiles (ORCID)",
  agent_api_keys: "IntelligenceOS API keys (hashed)",
  agent_api_log: "IntelligenceOS Agent API request log",
  agent_actions: "LYRA action ledger: changes LYRA prepared, and who confirmed or cancelled them",
  agent_mcp_tokens: "Personal MCP access tokens (hashed)",
  agent_memory: "LYRA taught organisation rules and personal preferences",
  agent_usage: "LYRA questions and actions per person per day",
};
export const purposeOf = (table) => PURPOSE[table.slice(TABLE_PREFIX.length)] || table.slice(TABLE_PREFIX.length).replace(/_/g, " ");

const PERSON_REF = /^(assignee|reviewer|actor|submitted_by|decided_by|released_by|requested_by|acted_by|assigned_by|reviewed_by|created_by|revoked_by|scheduled_by|published_by|uploaded_by|user_id|userId)$/;
const TIME_PREF = ["created_at", "createdAt", "at", "requested_at", "assigned_at", "applied_at", "submitted_at", "updated_at", "updatedAt"];
const TIME_TYPES = new Set(["datetime", "timestamp", "date"]);
const STRING_TYPES = new Set(["varchar", "char", "text", "tinytext", "mediumtext", "longtext", "enum", "set", "json"]);

/** The fixed vocabulary every portal answer can rely on (served as org rules). */
export const ORG_RULES = Object.freeze([
  { id: "paper_status", topic: "paper status", rule: `A submission is one of ${PAPER_STATUSES.join(", ")}. A reviewer assignment moves SUBMITTED to UNDER_REVIEW.` },
  { id: "roles", topic: "roles", rule: "Administrator is the only global role. SPOC, Desk Reviewer, Peer Reviewer and Editor are assigned per paper. Program Chair = the PROGRAM_CHAIR role plus an allow-listed email." },
  { id: "decisions", topic: "decisions", rule: "Editorial decisions are ACCEPT, MINOR_REVISION, MAJOR_REVISION, REJECT. Accept and revision decisions need the Program Chair's final approval before they are released to the author." },
  { id: "revisions", topic: "revisions", rule: "Revision status: REVISION_REQUESTED → REVISION_IN_PROGRESS → REVISION_SUBMITTED → REVISION_UNDER_REVIEW; past the due date it shows as REVISION_OVERDUE." },
  { id: "reference_id", topic: "reference ID", rule: "Each paper has a reference ID <SCHOOL>-<YEAR>-<NNNN>, e.g. ISDI-2026-0001. Schools: ISDI, ISME, uGDX, LAW." },
  { id: "privacy", topic: "privacy", rule: "Author names and emails, reviewer identities and confidential comments never leave the portal." },
]);

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Column descriptor → { name, type, kind } (kind: secret | personal | text | value | id | time | other). */
export function describeColumn(c) {
  const name = c.COLUMN_NAME;
  const type = String(c.DATA_TYPE || "").toLowerCase();
  const cls = classifyColumn(name);
  let kind;
  if (cls === "secret") kind = "secret";
  else if (cls === "personal" || PERSON_REF.test(name)) kind = "personal";
  else if (cls === "text") kind = "text";
  else if (keepsValues({ name, dataType: type, maxLength: c.CHARACTER_MAXIMUM_LENGTH })) kind = "value";
  else if (/(^id$|_id$|Id$)/.test(name)) kind = "id";
  else if (TIME_TYPES.has(type)) kind = "time";
  else kind = "other";
  return { name, type, kind };
}

/** Top values of a sampled vocabulary column → [{ value, count }] (value filter applied), or null when high-cardinality. */
export function topValues(values) {
  const counts = new Map();
  for (const v of values) {
    if (v === null || v === undefined || v === "") continue;
    const s = typeof v === "boolean" ? String(v) : String(v);
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  if (counts.size === 0 || counts.size > LOW_CARDINALITY) return null;
  return [...counts.entries()]
    .filter(([s]) => sampleValueOk(s))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TOP_VALUES)
    .map(([value, count]) => ({ value, count }));
}

/** Likely links of undeclared columns: `<x>_id` → research_<x>s / research_<x>, person refs → users. */
export function likelyRelations(table, columns, declared, tableNames) {
  const have = new Set(declared.map((d) => d.column));
  const out = [...declared];
  for (const c of columns) {
    if (have.has(c.name)) continue;
    let to = null;
    if (PERSON_REF.test(c.name)) to = `${TABLE_PREFIX}users`;
    else {
      const m = /^(.+?)_id$/.exec(c.name) || /^(.+?)Id$/.exec(c.name);
      if (m) {
        const base = m[1].replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
        to = [`${TABLE_PREFIX}${base}s`, `${TABLE_PREFIX}${base}`, `${TABLE_PREFIX}paper_${base}s`].find((t) => tableNames.has(t) && t !== table) || null;
      }
    }
    if (to) out.push({ column: c.name, to, declared: false });
  }
  return out;
}

/** Full memory → what this viewer may see. Pure. */
export function memoryForViewer(mem, viewer) {
  if (seesAll(viewer)) return { ...mem, scope: "full" };
  return {
    ...mem,
    scope: "structure",
    tables: (mem.tables || []).map((t) => ({
      table: t.table, purpose: t.purpose,
      columns: t.columns.map((c) => ({ name: c.name, type: c.type, kind: c.kind })),
      relations: t.relations,
    })),
    note: "Structure only (tables, columns, types and links). Row counts, fill rates, values and dates are shared with portal administrators only.",
  };
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

function timeoutRace(promise, ms) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error("timed out"), { code: "TIMEOUT" })), ms); })]).finally(() => clearTimeout(t));
}

/** `timed(db, flavour)` → run a SELECT with a server-side statement timeout + a client-side race. */
function timedRunner(db, flavour, ms) {
  return (sql, params = []) => {
    const s = flavour === "mariadb"
      ? `SET STATEMENT max_statement_time=${Math.max(1, Math.ceil(ms / 1000))} FOR ${sql}`
      : sql.replace(/^\s*SELECT\b/i, `SELECT /*+ MAX_EXECUTION_TIME(${ms}) */`);
    return timeoutRace(db.query(s, params), ms + 1_000);
  };
}

async function scanTable(run, t, cols, declared, tableNames, estRows) {
  const described = cols.map(describeColumn);
  const entry = { table: t, purpose: purposeOf(t), rows: null, estRows: estRows == null ? null : Number(estRows), sampled: 0, newest: null, oldest: null, columns: [], relations: [] };
  entry.relations = likelyRelations(t, described, declared, tableNames);
  const cnt = await run(`SELECT COUNT(*) AS n FROM ${q(t)}`);
  entry.rows = Number(cnt[0]?.n ?? 0);
  const timeCol = TIME_PREF.map((n) => cols.find((c) => c.COLUMN_NAME === n && TIME_TYPES.has(String(c.DATA_TYPE).toLowerCase()))).find(Boolean)
    || cols.find((c) => TIME_TYPES.has(String(c.DATA_TYPE).toLowerCase()));
  if (timeCol && entry.rows > 0) {
    const r = await run(`SELECT MIN(${q(timeCol.COLUMN_NAME)}) AS oldest, MAX(${q(timeCol.COLUMN_NAME)}) AS newest FROM ${q(t)}`);
    entry.oldest = r[0]?.oldest ? String(r[0].oldest) : null;
    entry.newest = r[0]?.newest ? String(r[0].newest) : null;
    entry.timeColumn = timeCol.COLUMN_NAME;
  }
  const countOnly = COUNT_ONLY.has(t);
  const probe = described.filter((c) => c.kind !== "secret");
  if (!countOnly && entry.rows > 0 && probe.length) {
    const pk = cols.filter((c) => c.COLUMN_KEY === "PRI").sort((a, b) => a.ORDINAL_POSITION - b.ORDINAL_POSITION)[0];
    const exprs = probe.map((c, i) => {
      const col = q(c.name);
      if (c.kind === "value") return `${col} AS c${i}`;
      return STRING_TYPES.has(c.type) ? `(${col} IS NOT NULL AND ${col} <> '') AS c${i}` : `(${col} IS NOT NULL) AS c${i}`;
    });
    const rows = await run(`SELECT ${exprs.join(", ")} FROM ${q(t)}${pk ? ` ORDER BY ${q(pk.COLUMN_NAME)} DESC` : ""} LIMIT ${SAMPLE_ROWS}`);
    entry.sampled = rows.length;
    probe.forEach((c, i) => {
      const vals = rows.map((r) => r[`c${i}`]);
      const filled = c.kind === "value" ? vals.filter((v) => v !== null && v !== undefined && v !== "").length : vals.filter((v) => v === true || v === 1 || v === "1").length;
      c.fill = rows.length ? Math.round((filled / rows.length) * 100) : 0;
      if (c.kind === "value") {
        const top = topValues(vals);
        if (top && top.length) c.top = top;
      }
    });
  }
  entry.columns = described.map((c) => (c.kind === "secret" ? { name: c.name, type: c.type, kind: "secret", redacted: true } : countOnly ? { ...c, redacted: true } : c));
  if (countOnly) entry.note = "Counted only: this table holds credentials, sessions or unfinished registrations, so it is never sampled.";
  return entry;
}

/**
 * Scan the portal's tables. `previous` (an earlier memory) lets an interrupted
 * scan resume: tables it did not reach are scanned first, results kept for the rest.
 * → memory object (full, before per-viewer filtering).
 */
export async function scanSchema(db, { budgetMs = DEFAULT_BUDGET_MS, statementTimeoutMs = STATEMENT_TIMEOUT_MS, pauseMs = PAUSE_MS, previous = null, now = () => Date.now() } = {}) {
  const t0 = now();
  const version = String((await db.one("SELECT VERSION() AS v"))?.v || "");
  const flavour = /mariadb/i.test(version) ? "mariadb" : "mysql";
  const run = timedRunner(db, flavour, statementTimeoutMs);
  const like = `${TABLE_PREFIX.replace(/_/g, "\\_")}%`;
  const [tables, columns, fks] = await Promise.all([
    run(`SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME LIKE ? ORDER BY TABLE_NAME`, [like]),
    run(`SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, COLUMN_KEY, ORDINAL_POSITION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE ? ORDER BY TABLE_NAME, ORDINAL_POSITION`, [like]),
    run(`SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL AND TABLE_NAME LIKE ?`, [like]),
  ]);
  const names = tables.map((r) => r.TABLE_NAME).filter((n) => IDENT.test(n) && n.startsWith(TABLE_PREFIX));
  const tableNames = new Set(names);
  const prevByName = new Map((previous?.tables || []).map((x) => [x.table, x]));
  const pendingFirst = new Set(previous?.pending || []);
  const order = [...names.filter((n) => pendingFirst.has(n)), ...names.filter((n) => !pendingFirst.has(n))];
  const results = new Map();
  const gaps = [];
  const pending = [];
  for (const t of order) {
    if (now() - t0 > budgetMs) {
      pending.push(t);
      continue;
    }
    try {
      const cols = columns.filter((c) => c.TABLE_NAME === t && IDENT.test(c.COLUMN_NAME));
      const declared = fks.filter((f) => f.TABLE_NAME === t).map((f) => ({ column: f.COLUMN_NAME, to: f.REFERENCED_COLUMN_NAME ? `${f.REFERENCED_TABLE_NAME}.${f.REFERENCED_COLUMN_NAME}` : f.REFERENCED_TABLE_NAME, declared: true }));
      results.set(t, await scanTable(run, t, cols, declared, tableNames, tables.find((r) => r.TABLE_NAME === t)?.TABLE_ROWS));
    } catch (e) {
      gaps.push({ table: t, error: e?.code === "TIMEOUT" || /max_statement_time|MAX_EXECUTION_TIME|interrupted|timeout/i.test(String(e?.code || e?.message)) ? "timed out" : `could not be read${e?.code ? ` (${e.code})` : ""}` });
    }
    if (pauseMs) await sleep(pauseMs);
  }
  for (const t of pending) {
    gaps.push({ table: t, error: "time budget reached — scanned first on the next run" });
    if (prevByName.has(t)) results.set(t, { ...prevByName.get(t), fromPreviousScan: true });
  }
  const builtAt = new Date(now()).toISOString();
  return {
    agent: LYRA.name,
    portal: LYRA.portal,
    version: MEMORY_VERSION,
    builtAt,
    durationMs: now() - t0,
    complete: gaps.length === 0,
    tables: names.filter((n) => results.has(n)).map((n) => results.get(n)),
    gaps,
    pending,
  };
}

// ---------------------------------------------------------------------------
// Store: in memory, single-flight, lazy, refresh=1
// ---------------------------------------------------------------------------

/** Cross-process single-flight via MySQL GET_LOCK on one pooled connection (no table). */
async function withScanLock(db, fn) {
  if (typeof db.transaction !== "function") return { ran: true, value: await fn() };
  return db.transaction(async (tx) => {
    const got = await tx.one("SELECT GET_LOCK(?, 0) AS g", [LOCK_NAME]);
    if (!Number(got?.g)) return { ran: false };
    try {
      return { ran: true, value: await fn() };
    } finally {
      await tx.one("SELECT RELEASE_LOCK(?) AS r", [LOCK_NAME]).catch(() => {});
    }
  }, { retries: 0 });
}

export function createMemoryStore({ scan = scanSchema, budgetMs = DEFAULT_BUDGET_MS, maxAgeMs = MEMORY_MAX_AGE_MS, refreshMinMs = REFRESH_MIN_MS, firstWaitMs = FIRST_BUILD_WAIT_MS, now = () => Date.now() } = {}) {
  const state = { mem: null, promise: null, lastStart: 0, lastError: null, lockedElsewhere: false };

  function build(db, reason = "manual", scopeEmail = null) {
    if (state.promise) return state.promise;
    state.lastStart = now();
    const started = recordActivity({ kind: "memory", state: "started", title: `Scanning the portal database (${reason})`, scopeEmail });
    const t0 = Date.now();
    state.promise = withScanLock(db, () => scan(db, { budgetMs, previous: state.mem }))
      .then((r) => {
        if (!r.ran) {
          state.lockedElsewhere = true;
          recordActivity({ kind: "memory", state: "done", ref: started?.id, startedAt: started?.at, durationMs: Date.now() - t0, title: "Database scan skipped: another app process is scanning", scopeEmail });
          return state.mem;
        }
        state.lockedElsewhere = false;
        state.mem = r.value;
        state.lastError = null;
        recordActivity({ kind: "memory", state: "done", ref: started?.id, startedAt: started?.at, durationMs: Date.now() - t0, count: r.value.tables.length, title: `Database scan finished: ${r.value.tables.length} tables, ${r.value.gaps.length} gaps`, scopeEmail });
        return state.mem;
      })
      .catch((e) => {
        state.lastError = e?.code || "scan failed";
        recordActivity({ kind: "memory", state: "failed", ref: started?.id, startedAt: started?.at, durationMs: Date.now() - t0, title: "Database scan failed", scopeEmail });
        return state.mem;
      })
      .finally(() => { state.promise = null; });
    return state.promise;
  }

  function status() {
    const mem = state.mem;
    return {
      builtAt: mem?.builtAt || null,
      building: !!state.promise,
      version: MEMORY_VERSION,
      collections: mem?.tables?.length || 0,
      gaps: mem?.gaps?.length || 0,
      state: state.promise && !mem ? "building" : !mem ? "none" : mem.complete ? "complete" : "partial",
      durationMs: mem?.durationMs ?? null,
      ...(state.lastError ? { lastError: state.lastError } : {}),
      ...(state.lockedElsewhere ? { note: "Another app process holds the scan lock; this process will scan on a later request." } : {}),
    };
  }

  /**
   * The lyra_memory body for `viewer`. refresh → rebuild in the background
   * (key / administrator only, at most once per refreshMinMs).
   */
  async function read(db, viewer, { refresh = false } = {}) {
    const t = now();
    const notes = [];
    const old = !state.mem || t - Date.parse(state.mem.builtAt) > maxAgeMs;
    if (refresh) {
      if (!seesAll(viewer)) notes.push("Only a portal administrator (or the key on its own) can ask LYRA to rescan the database.");
      else if (state.promise) notes.push("A rescan is already running.");
      else if (t - state.lastStart < refreshMinMs) notes.push(`The database was scanned less than ${Math.round(refreshMinMs / 60000)} minutes ago; the current memory is returned.`);
      else { build(db, "refresh", viewer?.email || null); notes.push("Rescan started in the background; fetch again in a minute."); }
    }
    if (old && !state.promise && (!state.lastStart || t - state.lastStart > 60_000)) build(db, state.mem ? "daily refresh" : "first use", viewer?.email || null);
    if (!state.mem && state.promise) {
      // First use: give the background build a moment, never more than firstWaitMs.
      await Promise.race([state.promise, sleep(firstWaitMs)]);
    }
    const mem = state.mem;
    const base = {
      persona: personaInfo(),
      agent: LYRA.name,
      portal: LYRA.portal,
      status: status(),
      orgRules: ORG_RULES.map((r) => ({ ...r })),
      storage: "in-memory (per app process; rebuilt lazily, no database table)",
      ...(notes.length ? { notes } : {}),
    };
    if (!mem) return { ...base, scope: seesAll(viewer) ? "full" : "structure", builtAt: null, version: MEMORY_VERSION, tables: [], gaps: [], note: "The first database scan is still running. Fetch again in a minute." };
    const { pending, ...rest } = mem;
    return { ...base, ...memoryForViewer(rest, viewer) };
  }

  return { read, build, status, clear: () => { state.mem = null; state.lastStart = 0; }, get memory() { return state.mem; } };
}
