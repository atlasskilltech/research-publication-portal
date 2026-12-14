/**
 * IntelligenceOS Agent API — "a call must name a person" (owner rule, Dec 2026).
 * Offline, no database: the SAME handler the /agent-api route uses, over a
 * stub db that answers the key / user lookups and records every SQL call.
 *
 *   - no X-IntelligenceOS-User (or a blank one) → 403 code USER_REQUIRED on
 *     every action, read or write; the action never runs;
 *   - GET /manifest stays allowed without a user (catalogue only, no user data);
 *   - a named user is scoped (non-admin → own-paper SQL scope; admin → all);
 *   - the null-viewer helpers fail closed (no admin-equivalent path left).
 *
 *   npm run test:agent-api-user
 */
import { createAgentApi, createKeyRateLimiter } from "../lib/agentApi/handler.mjs";
import { hashKey } from "../lib/agentApi/keys.mjs";
import { ACTIONS, actionAllowed, assertCanWrite } from "../lib/agentApi/actions.mjs";
import { seesAll, paperScope, accessFor, USER_REQUIRED_CODE, USER_REQUIRED_MESSAGE } from "../lib/agentApi/access.mjs";
import { callAs } from "../lib/agentApi/lyra/actions.mjs";
import { T } from "../lib/db/tables.mjs";

let failures = 0, total = 0;
const check = (label, ok, detail = "") => { total++; console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? " — " + detail : ""}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

const KEY = "atl_" + "a".repeat(32);
const USERS = {
  "staff@atlasuniversity.edu.in": { id: "u-staff", name: "Staff", email: "staff@atlasuniversity.edu.in", base_type: "FACULTY", is_admin: 0, status: "ACTIVE" },
  "admin@atlasuniversity.edu.in": { id: "u-admin", name: "Admin", email: "admin@atlasuniversity.edu.in", base_type: "FACULTY", is_admin: 1, status: "ACTIVE" },
};

function stubDb() {
  const calls = [];
  const db = {
    calls,
    async one(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes(T.agentApiKeys)) return { id: "k1", name: "Test key", key_hash: hashKey(KEY), scopes: JSON.stringify(["research.read", "research.write"]), expires_at: null, revoked_at: null };
      if (sql.includes(`\`${T.users}\``) && /WHERE email = \?/.test(sql)) return USERS[params[0]] || null;
      return { n: 0 };
    },
    async query(sql, params = []) { calls.push({ sql, params }); return []; },
    async exec(sql, params = []) { calls.push({ sql, params }); return { affectedRows: 1 }; },
    async transaction(fn) { return fn(db); },
  };
  return db;
}

function call(api, method, path, { user, query = {}, body } = {}) {
  const h = new Headers({ Authorization: `Bearer ${KEY}`, "X-IntelligenceOS-Agent": "Test agent" });
  if (user !== undefined) h.set("X-IntelligenceOS-User", user);
  return api({ method, path, query: new URLSearchParams(query), headers: h, body: body === undefined ? "" : JSON.stringify(body), ip: "127.0.0.1" });
}

const newApi = (db) => createAgentApi({ db, limiter: createKeyRateLimiter({ limit: 10_000 }) });

section("No user named → 403 USER_REQUIRED (every action):");
for (const a of ACTIONS) {
  const db = stubDb();
  const api = newApi(db);
  const path = a.path.replace(/\{(\w+)\}/g, "ISDI-2026-0001");
  const r = await call(api, a.method, path, { body: a.method === "POST" ? {} : undefined });
  const ranSql = db.calls.some((c) => c.sql.includes(T.papers) || c.sql.includes(T.reviews) || c.sql.includes(T.achievements));
  check(`${a.method} ${a.path} (${a.id})`, r.status === 403 && r.body.code === USER_REQUIRED_CODE && r.body.error === USER_REQUIRED_MESSAGE && !ranSql, `${r.status} ${JSON.stringify(r.body)}`);
}
{
  const db = stubDb();
  const r = await call(newApi(db), "GET", "/submissions", { user: "   " });
  check("a blank X-IntelligenceOS-User is the same as none → USER_REQUIRED", r.status === 403 && r.body.code === USER_REQUIRED_CODE);
  const log = db.calls.find((c) => c.sql.includes(T.agentApiLog));
  check("the refusal is written to the request log (status 403, action named)", !!log && log.params.includes(403) && log.params.includes("list_submissions"));
}

section("Exempt: the manifest works without a user (no user data):");
{
  const r = await call(newApi(stubDb()), "GET", "/manifest");
  check("GET /manifest → 200 without a user", r.status === 200 && Array.isArray(r.body.actions) && r.body.actions.length > 0);
  check("no user block in a user-less manifest", !("user" in r.body));
  check("catalogue lists the key's actions (admin-only ones included, they still refuse without a user)", r.body.actions.some((a) => a.id === "list_users"));
}

section("Named user → acts with that person's permissions:");
{
  const db = stubDb();
  const r = await call(newApi(db), "GET", "/submissions", { user: "staff@atlasuniversity.edu.in" });
  const q = db.calls.find((c) => c.sql.includes(`\`${T.papers}\``) && /submitted_by = \?/.test(c.sql));
  check("non-admin list_submissions → 200, scoped to their own / assigned papers in SQL", r.status === 200 && !!q && q.params.includes("u-staff"), `${r.status}`);
  const u = await call(newApi(stubDb()), "GET", "/users", { user: "staff@atlasuniversity.edu.in" });
  check("non-admin can't use an administrator-only action (list_users → 403)", u.status === 403 && !u.body.code);
  const m = await call(newApi(stubDb()), "GET", "/manifest", { user: "staff@atlasuniversity.edu.in" });
  check("non-admin manifest hides administrator-only actions", m.status === 200 && !m.body.actions.some((a) => a.id === "list_users") && m.body.user.email === "staff@atlasuniversity.edu.in");
  const a = await call(newApi(stubDb()), "GET", "/users", { user: "admin@atlasuniversity.edu.in" });
  check("administrator can use list_users", a.status === 200, `${a.status} ${JSON.stringify(a.body).slice(0, 120)}`);
  const n = await call(newApi(stubDb()), "GET", "/submissions", { user: "nobody@atlasuniversity.edu.in" });
  check("unknown account → 403 with a plain reason (not USER_REQUIRED)", n.status === 403 && /no ATLAS Research portal account/.test(n.body.error));
}

section("No admin-equivalent null-viewer path is left:");
check("seesAll(null) is false", seesAll(null) === false);
check("paperScope(null) matches nothing", paperScope(null).sql === "1=0");
check("accessFor(null) grants no paper", (await accessFor(stubDb(), null, [{ id: "p1", submitted_by: "x" }])).size === 0);
check("actionAllowed(any, null) is false", ACTIONS.every((a) => actionAllowed(a, null) === false));
{
  let err = null;
  try { await assertCanWrite(stubDb(), null, { id: "p1" }); } catch (e) { err = e; }
  check("assertCanWrite(null) → USER_REQUIRED (no unchecked write)", err?.status === 403 && err?.code === USER_REQUIRED_CODE);
  let runErr = null;
  try { await ACTIONS.find((x) => x.id === "list_submissions").run({ db: stubDb(), query: {}, viewer: null }); } catch (e) { runErr = e; }
  check("calling an action's run() directly with no viewer → USER_REQUIRED", runErr?.code === USER_REQUIRED_CODE);
  const viaLyra = await callAs({ db: stubDb(), key: { name: "k", scopes: ["research.read"] }, viewer: null }, "list_submissions", {});
  check("LYRA's callAs with no viewer returns nothing", viaLyra === null);
}

console.log(`\n${failures ? "FAIL" : "PASS"} — ${total - failures}/${total} checks`);
process.exit(failures ? 1 : 0);
