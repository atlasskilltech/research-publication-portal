/**
 * lyra_database — LYRA's READ-ONLY window on the portal's own MySQL tables
 * (ATLAS Agent Standard v1 §3, the AILA `crm_database` equivalent).
 *
 *   op = list | describe | count | select | distinct | group
 *
 * Rules (each one tested in scripts/test-lyra-agent.mjs):
 *   - Only the portal's own `research_…` tables (lib/db/tables.mjs). The
 *     database is SHARED with other applications; their tables are never read.
 *   - Identifiers (table, columns) are checked against information_schema and
 *     back-quoted; every value is a bound `?` parameter. There is NO write path:
 *     the statements built here are SELECTs only.
 *   - Secret columns (passwords, token hashes, file names, storage keys …,
 *     lib/agentApi/lyra/redact.mjs) are never selected, filtered or grouped.
 *     Credential / session / key / pending-registration / memory tables are
 *     counted, never read row by row.
 *   - No fixed row cap: a call returns up to `limit` rows (default 1,000, at
 *     most the memory guard LYRA_DB_ROW_MAX ≥ 10,000) and `nextSkip` when there
 *     are more, so every row can be paged out. A cut is stated, never silent.
 *   - Role-gated (lib/lyraChat/config.mjs policyFor): administrators read every
 *     table; other roles read only their OWN rows of a few tables (their papers,
 *     reviews, assignments, revisions on their papers, achievements); "none"
 *     refuses.
 *   - Statement timeout: MAX_EXECUTION_TIME hint + a client-side race.
 */
import { T, TABLE_PREFIX } from "../db/tables.mjs";
import { describeColumn, COUNT_ONLY, purposeOf } from "../agentApi/lyra/memory.mjs";
import { agentLimits } from "./config.mjs";

export const DATA_OPS = Object.freeze(["list", "describe", "count", "select", "distinct", "group"]);
export const FILTER_OPS = Object.freeze(["eq", "ne", "lt", "lte", "gt", "gte", "like", "in", "not_in", "is_null", "not_null", "between"]);
export const AGG_FNS = Object.freeze(["count", "count_distinct", "sum", "avg", "min", "max"]);
export const DATE_BUCKETS = Object.freeze({ day: "%Y-%m-%d", month: "%Y-%m", year: "%Y" });
export const DEFAULT_PAGE = 1000;

const OWN = new Set(Object.values(T));
const IDENT = /^[A-Za-z0-9_]{1,64}$/;
const q = (id) => {
  if (!IDENT.test(id)) throw new DataToolError("Bad identifier");
  return `\`${id}\``;
};

export class DataToolError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Own-row scope for non-administrators: table → (viewer) → { sql, params }.
 * Tables not listed here are not readable with dataRead "own".
 */
export const OWN_SCOPE = Object.freeze({
  [T.papers]: (v) => ({ sql: "`submitted_by` = ?", params: [v.id] }),
  [T.reviews]: (v) => ({ sql: "`reviewer` = ?", params: [v.id] }),
  [T.paperAssignments]: (v) => ({ sql: "`assignee` = ?", params: [v.id] }),
  [T.paperRevisions]: (v) => ({ sql: `\`paper_id\` IN (SELECT id FROM \`${T.papers}\` WHERE submitted_by = ?)`, params: [v.id] }),
  [T.achievements]: (v) => ({ sql: "`user_id` = ?", params: [v.id] }),
});

/** Resolve a table name ("papers" or "research_papers") to an owned table, else throw. */
export function resolveTable(name) {
  const raw = String(name || "").trim();
  if (!raw) throw new DataToolError("table is required");
  const full = raw.startsWith(TABLE_PREFIX) ? raw : TABLE_PREFIX + raw;
  if (!OWN.has(full)) throw new DataToolError(`Unknown table "${raw}". Use op "list" to see the tables you can read.`);
  return full;
}

/** May this access level read this table? → "rows" | "count" | null */
export function tableAccess(table, dataRead) {
  if (dataRead === "all") return COUNT_ONLY.has(table) ? "count" : "rows";
  if (dataRead === "own") return OWN_SCOPE[table] ? "rows" : null;
  return null;
}

// ---------------------------------------------------------------------------
// Pure SQL builders (tested offline)
// ---------------------------------------------------------------------------

/** columns meta: [{ name, type, kind }] → Map(name → meta) without secrets. */
export const readableColumns = (cols) => new Map(cols.filter((c) => c.kind !== "secret").map((c) => [c.name, c]));

function colRef(colMap, name, what = "column") {
  const n = String(name || "").trim();
  if (!colMap.has(n)) throw new DataToolError(`Unknown or unreadable ${what} "${n}". Use op "describe" to see the columns.`);
  return q(n);
}

/** filters [{ column, op, value }] → { sql, params } (ANDed). */
export function buildWhere(colMap, filters = []) {
  if (!Array.isArray(filters)) throw new DataToolError("filters must be a list");
  if (filters.length > 25) throw new DataToolError("At most 25 filters");
  const parts = [];
  const params = [];
  for (const f of filters) {
    if (!f || typeof f !== "object") throw new DataToolError("Each filter is { column, op, value }");
    const c = colRef(colMap, f.column);
    const op = String(f.op || "eq").toLowerCase();
    if (!FILTER_OPS.includes(op)) throw new DataToolError(`Unknown filter op "${op}". Use one of: ${FILTER_OPS.join(", ")}`);
    const v = f.value;
    const scalar = (x) => {
      if (x === null || x === undefined) throw new DataToolError(`Filter on ${f.column} needs a value`);
      if (typeof x === "object") throw new DataToolError(`Filter value for ${f.column} must be text, a number or true/false`);
      return x;
    };
    switch (op) {
      case "eq": parts.push(`${c} = ?`); params.push(scalar(v)); break;
      case "ne": parts.push(`(${c} <> ? OR ${c} IS NULL)`); params.push(scalar(v)); break;
      case "lt": parts.push(`${c} < ?`); params.push(scalar(v)); break;
      case "lte": parts.push(`${c} <= ?`); params.push(scalar(v)); break;
      case "gt": parts.push(`${c} > ?`); params.push(scalar(v)); break;
      case "gte": parts.push(`${c} >= ?`); params.push(scalar(v)); break;
      case "like": parts.push(`${c} LIKE ?`); params.push(String(scalar(v)).includes("%") ? String(v) : `%${v}%`); break;
      case "in":
      case "not_in": {
        if (!Array.isArray(v) || !v.length || v.length > 500) throw new DataToolError(`Filter "${op}" on ${f.column} needs a list of 1–500 values`);
        parts.push(`${c} ${op === "in" ? "IN" : "NOT IN"} (?)`);
        params.push(v.map(scalar));
        break;
      }
      case "is_null": parts.push(`${c} IS NULL`); break;
      case "not_null": parts.push(`${c} IS NOT NULL`); break;
      case "between": {
        if (!Array.isArray(v) || v.length !== 2) throw new DataToolError(`Filter "between" on ${f.column} needs [from, to]`);
        parts.push(`${c} BETWEEN ? AND ?`);
        params.push(scalar(v[0]), scalar(v[1]));
        break;
      }
    }
  }
  return { sql: parts.length ? parts.join(" AND ") : "1=1", params };
}

const clampLimit = (limit, rowMax) => {
  const n = Number(limit);
  if (limit === undefined || limit === null || limit === "") return Math.min(DEFAULT_PAGE, rowMax);
  if (!Number.isInteger(n) || n < 1) throw new DataToolError("limit must be a positive integer");
  return Math.min(n, rowMax);
};
const offsetOf = (o) => {
  const n = Number(o ?? 0);
  if (!Number.isInteger(n) || n < 0) throw new DataToolError("offset must be 0 or more");
  return n;
};

/** group_by entry "created_at:month" / { column, bucket } → { expr, alias } */
function groupExpr(colMap, g) {
  let column = g;
  let bucket = null;
  if (g && typeof g === "object") ({ column, bucket = null } = g);
  else if (typeof g === "string" && g.includes(":")) [column, bucket] = g.split(":");
  const c = colRef(colMap, column, "group column");
  if (bucket) {
    if (!DATE_BUCKETS[bucket]) throw new DataToolError(`bucket must be one of: ${Object.keys(DATE_BUCKETS).join(", ")}`);
    return { expr: `DATE_FORMAT(${c}, '${DATE_BUCKETS[bucket]}')`, alias: `${column}_${bucket}` };
  }
  return { expr: c, alias: String(column) };
}

/**
 * Build the SELECT for one op. → { sql, params, limit, offset } (limit = page
 * size; the statement fetches limit + 1 to know whether there is more).
 */
export function buildQuery({ op, table, cols, args = {}, scope = null, rowMax = 10_000, timeoutMs = 20_000 }) {
  const colMap = readableColumns(cols);
  const w = buildWhere(colMap, args.filters || []);
  const where = scope ? `(${scope.sql}) AND (${w.sql})` : w.sql;
  const params = [...(scope?.params || []), ...w.params];
  const hint = `/*+ MAX_EXECUTION_TIME(${Math.max(1000, Math.floor(timeoutMs))}) */`;
  const tbl = q(table);
  if (op === "count") return { sql: `SELECT ${hint} COUNT(*) AS n FROM ${tbl} WHERE ${where}`, params };

  const limit = clampLimit(args.limit, rowMax);
  const offset = offsetOf(args.offset);
  const dir = String(args.order_dir || args.orderDir || "desc").toLowerCase() === "asc" ? "ASC" : "DESC";

  if (op === "select") {
    let list = [...colMap.keys()];
    if (Array.isArray(args.columns) && args.columns.length) list = args.columns.map((c) => colRef(colMap, c) && String(c).trim());
    const order = args.order_by ? `${colRef(colMap, args.order_by, "order column")} ${dir}` : (colMap.has("created_at") ? `\`created_at\` ${dir}` : colMap.has("id") ? "`id` ASC" : "1");
    return {
      sql: `SELECT ${hint} ${list.map(q).join(", ")} FROM ${tbl} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
      params: [...params, limit + 1, offset],
      limit,
      offset,
    };
  }
  if (op === "distinct") {
    const c = colRef(colMap, args.column, "column");
    return {
      sql: `SELECT ${hint} ${c} AS value, COUNT(*) AS n FROM ${tbl} WHERE ${where} GROUP BY ${c} ORDER BY n DESC LIMIT ? OFFSET ?`,
      params: [...params, limit + 1, offset],
      limit,
      offset,
    };
  }
  if (op === "group") {
    const gb = Array.isArray(args.group_by) ? args.group_by : args.group_by ? [args.group_by] : [];
    if (!gb.length || gb.length > 3) throw new DataToolError("group needs group_by with 1–3 columns");
    const groups = gb.map((g) => groupExpr(colMap, g));
    const aggs = Array.isArray(args.aggregates) && args.aggregates.length ? args.aggregates : [{ fn: "count" }];
    if (aggs.length > 6) throw new DataToolError("At most 6 aggregates");
    const aggSql = aggs.map((a, i) => {
      const fn = String(a?.fn || "count").toLowerCase();
      if (!AGG_FNS.includes(fn)) throw new DataToolError(`Aggregate fn must be one of: ${AGG_FNS.join(", ")}`);
      const alias = `${fn}${a?.column ? `_${a.column}` : ""}`.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 60) || `agg_${i}`;
      if (fn === "count" && !a?.column) return `COUNT(*) AS ${q(alias)}`;
      const c = colRef(colMap, a.column, "aggregate column");
      if (fn === "count_distinct") return `COUNT(DISTINCT ${c}) AS ${q(alias)}`;
      return `${fn.toUpperCase()}(${c}) AS ${q(alias)}`;
    });
    const first = aggSql[0].split(" AS ")[1];
    return {
      sql: `SELECT ${hint} ${groups.map((g) => `${g.expr} AS ${q(g.alias.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 64))}`).join(", ")}, ${aggSql.join(", ")} FROM ${tbl} WHERE ${where} GROUP BY ${groups.map((g) => g.expr).join(", ")} ORDER BY ${first} DESC LIMIT ? OFFSET ?`,
      params: [...params, limit + 1, offset],
      limit,
      offset,
    };
  }
  throw new DataToolError(`Unknown op "${op}". Use one of: ${DATA_OPS.join(", ")}`);
}

/** Trim a page: rows fetched with limit+1 → { rows, hasMore, nextSkip }. */
export function pageOf(rows, limit, offset) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { rows: page, hasMore, nextSkip: hasMore ? offset + limit : null };
}

// ---------------------------------------------------------------------------
// Runner (needs a db handle: { query, one })
// ---------------------------------------------------------------------------

const META_KEY = Symbol.for("rpp.lyra.dataTool.meta");
const META_TTL_MS = 10 * 60_000;

async function columnsOf(db, table) {
  const cache = (globalThis[META_KEY] ||= new Map());
  const hit = cache.get(table);
  if (hit && Date.now() - hit.at < META_TTL_MS) return hit.cols;
  const rows = await db.query(
    `SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ORDINAL_POSITION`,
    [table],
  );
  if (!rows.length) throw new DataToolError(`Table ${table} does not exist in this database yet`, 404);
  const cols = rows.map((r) => ({ ...describeColumn(r), nullable: r.IS_NULLABLE === "YES" }));
  cache.set(table, { at: Date.now(), cols });
  return cols;
}

const race = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new DataToolError("The query took too long. Add a filter or a smaller limit.", 504)), ms + 500))]);

/** Values from MySQL that cannot be shown (Buffers) become null. */
const clean = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Buffer.isBuffer(v) ? null : v]));

/**
 * runDataTool({ db, viewer, dataRead, args, env }) → result object.
 * viewer = null + dataRead "all" = an administrator context (MCP admin, tests).
 */
export async function runDataTool({ db, viewer = null, dataRead = "none", args = {}, env = process.env }) {
  const lim = agentLimits(env);
  const op = String(args.op || "").toLowerCase();
  if (!DATA_OPS.includes(op)) throw new DataToolError(`op must be one of: ${DATA_OPS.join(", ")}`);
  if (dataRead === "none") throw new DataToolError("Raw table reads are switched off for your role. Ask an administrator, or ask me a question and I'll answer from the portal's reports.", 403);

  if (op === "list") {
    const names = [...OWN].filter((t) => tableAccess(t, dataRead));
    const sizes = dataRead === "all"
      ? new Map((await db.query(`SELECT table_name AS t, table_rows AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (?)`, [names])).map((r) => [r.t, Number(r.n)]))
      : new Map();
    return {
      op,
      scope: dataRead === "all" ? "organisation" : "own rows",
      tables: names
        .filter((t) => dataRead !== "all" || sizes.has(t))
        .map((t) => ({ table: t, purpose: purposeOf(t), access: tableAccess(t, dataRead), ...(sizes.has(t) ? { approxRows: sizes.get(t) } : {}) })),
      rowMax: lim.rowMax,
    };
  }

  const table = resolveTable(args.table);
  const access = tableAccess(table, dataRead);
  if (!access) throw new DataToolError(`Your role can't read ${table}. Readable tables: ${[...OWN].filter((t) => tableAccess(t, dataRead)).join(", ")}.`, 403);
  const cols = await columnsOf(db, table);
  if (op === "describe") {
    return {
      op, table, purpose: purposeOf(table), access,
      columns: cols.map((c) => ({ name: c.name, type: c.type, kind: c.kind, nullable: c.nullable, readable: c.kind !== "secret" })),
      note: "Columns of kind 'secret' are never returned or filtered.",
    };
  }
  if (access === "count" && op !== "count") throw new DataToolError(`${table} holds credentials, sessions or private memory: it can only be counted, never read row by row.`, 403);
  const scope = dataRead === "own" ? OWN_SCOPE[table](viewer) : null;
  const built = buildQuery({ op, table, cols, args, scope, rowMax: lim.rowMax, timeoutMs: lim.statementTimeoutMs });
  const rows = await race(db.query(built.sql, built.params), lim.statementTimeoutMs);
  if (op === "count") return { op, table, scope: scope ? "own rows" : "organisation", count: Number(rows[0]?.n ?? 0) };
  const pg = pageOf(rows, built.limit, built.offset);
  const asked = args.limit === undefined || args.limit === null || args.limit === "" ? null : Number(args.limit);
  return {
    op,
    table,
    scope: scope ? "own rows" : "organisation",
    offset: built.offset,
    returned: pg.rows.length,
    rows: pg.rows.map(clean),
    hasMore: pg.hasMore,
    nextSkip: pg.nextSkip,
    ...(asked && asked > lim.rowMax ? { note: `Capped at ${lim.rowMax} rows per call (memory guard); continue with offset ${pg.nextSkip ?? built.offset + lim.rowMax}.` } : {}),
    ...(pg.hasMore ? { howToContinue: `Call again with offset ${pg.nextSkip} for the next rows.` } : {}),
  };
}
