/**
 * LYRA missions + agent settings — MySQL/MariaDB integration suite (migration
 * 013). Runs the REAL SQL: settings save / load (policy + Full access), mission
 * create / edit / pause / delete, the sweep's DB claim lock across two
 * independent "processes" (two module instances), delivery into the in-app
 * inbox, mark-as-seen and run retention.
 *
 * Safety: creates its OWN throwaway database `rpp_it_missions_<random>`, runs
 * the real migrations and drops ONLY that database at the end. Refuses
 * non-local servers unless RPP_IT_ALLOW_REMOTE=yes.
 *
 *   npm run test:lyra-missions-mysql   (DB_HOST/DB_PORT/DB_USER/DB_PASSWORD of a LOCAL server)
 */
import mysql from "mysql2/promise";
import { createDb, createPool } from "../lib/db/core.mjs";
import { T } from "../lib/db/tables.mjs";
import { migrate } from "./db-migrate.mjs";
import { createRegisteredUser } from "../lib/repos/users.mjs";
import { loadAgentSettings, saveAgentSettings, settingsView, fullAccessOn, resetAgentSettings } from "../lib/lyraChat/settings.mjs";
import { policyFor } from "../lib/lyraChat/config.mjs";
import * as M from "../lib/lyraChat/missions.mjs";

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
let server;
try {
  server = await mysql.createConnection({ ...conn });
} catch (e) {
  console.log(`SKIP — no local MySQL/MariaDB (${e.code || e.message}).`);
  process.exit(0);
}
const DB_NAME = `rpp_it_missions_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
await server.query(`CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
const db = createDb(createPool({ ...conn, database: DB_NAME, connectionLimit: 6 }));
console.log(`LYRA missions suite — ${(await db.one("SELECT VERSION() AS v")).v} — throwaway database ${DB_NAME}`);

try {
  await migrate(db, { log: () => {} });
  const mk = async (key, baseType = "FACULTY") => {
    const email = `it.${key}.${Date.now().toString(36)}@atlasuniversity.edu.in`;
    const id = await createRegisteredUser(db, { name: `IT ${key}`, email, baseType, schoolCode: "ISDI" });
    return { id, email, name: `IT ${key}`, baseType, isAdmin: false, isAuthorAccount: false, isChair: false, roles: [], assignmentRoles: [] };
  };
  const admin = { ...(await mk("admin")), isAdmin: true };
  await db.exec(`UPDATE \`${T.users}\` SET isAdmin = 1 WHERE id = ?`, [admin.id]);
  const faculty = await mk("faculty");
  const student = await mk("student", "STUDENT");

  section("Settings (research_agent_settings):");
  await loadAgentSettings(db, { force: true });
  check("nothing saved → code defaults, Full access OFF", !fullAccessOn() && policyFor(student, {}).enabled === true);
  await saveAgentSettings(db, admin, { fullAccess: true, policy: { student: { enabled: false }, faculty: { dailyQuestions: 9, missions: 2, dataRead: "all" } } });
  await loadAgentSettings(db, { force: true });
  check("saved policy + Full access are read back", fullAccessOn() && policyFor(student, {}).enabled === false && policyFor(faculty, {}).dailyQuestions === 9 && policyFor(faculty, {}).dataRead === "own");
  const view = await settingsView(db, {});
  check("settings view: effective policy, saved flag, roles", view.saved && view.fullAccess && view.roles.length === 7);
  await saveAgentSettings(db, admin, { resetPolicy: true, fullAccess: false });
  await loadAgentSettings(db, { force: true });
  check("reset to the server default; Full access back OFF", !fullAccessOn() && policyFor(student, {}).enabled === true);
  const row = await db.one(`SELECT updated_by FROM \`${T.agentSettings}\` WHERE setting_key = 'full_access'`);
  check("who changed it is recorded", row?.updated_by === admin.id);
  resetAgentSettings({});

  section("Missions CRUD:");
  const now = new Date("2026-12-07T02:00:00Z");
  const fp = { missions: 2 };
  const m1 = await M.createMission(db, faculty, fp, { name: "Overdue", prompt: "Which reviews are overdue?", schedule: { every: "daily", hour: 9 } }, { now });
  const m2 = await M.createMission(db, faculty, fp, { prompt: "Weekly summary", schedule: { every: "weekly", hour: 17, weekday: 5 }, onlyWhenAlert: true }, { now });
  check("two missions created, first run in the future (IST)", m1.nextRunAt === "2026-12-07T03:30:00.000Z" && m2.onlyWhenAlert);
  let refused = false;
  try { await M.createMission(db, faculty, fp, { prompt: "third" }, { now }); } catch (e) { refused = /already have 2/.test(e.message); }
  check("the role limit is enforced against the database", refused);
  const edited = await M.updateMission(db, faculty, m1.id, { schedule: { every: "hourly", minute: 15 }, name: "Overdue (hourly)" }, { now });
  check("edit: new schedule recomputes the next run", edited.name === "Overdue (hourly)" && edited.nextRunAt === "2026-12-07T02:45:00.000Z");
  const paused = await M.updateMission(db, faculty, m2.id, { enabled: false });
  check("pause", paused.enabled === false);
  let notMine = false;
  try { await M.updateMission(db, student, m1.id, { enabled: false }); } catch (e) { notMine = e.status === 404; }
  check("someone else's mission is not found (owner only)", notMine);
  check("list shows only the owner's missions", (await M.listMissions(db, faculty)).length === 2 && (await M.listMissions(db, student)).length === 0);

  section("Sweep — DB claim lock across two processes:");
  const asked = [];
  const mails = [];
  const deps = {
    db,
    ask: async (o) => { asked.push(o); await new Promise((r) => setTimeout(r, 50)); return { answer: "3 reviews are overdue.", alert: true }; },
    sendEmail: async (m) => { mails.push(m); return { ok: true }; },
    viewerFor: async () => faculty,
    policyFor: (v) => policyFor(v, {}),
    siteUrl: "https://research.example",
    now: new Date("2026-12-07T02:46:00Z"),
  };
  const M2 = await import("../lib/lyraChat/missions.mjs?second-process");
  const [a, b] = await Promise.all([M.sweepMissions(deps), M2.sweepMissions(deps)]);
  check("two independent processes: the due mission ran exactly once", a.claimed + b.claimed === 1 && asked.length === 1 && asked[0].mission === true);
  check("the paused mission did not run", !asked.some((o) => o.question === "Weekly summary"));
  const after = await db.one(`SELECT next_run_at FROM \`${T.agentMissions}\` WHERE id = ?`, [m1.id]);
  check("next_run_at moved forward from now (strictly after)", new Date(after.next_run_at).toISOString() === "2026-12-07T03:45:00.000Z");
  check("emailed to the owner", mails.length === 1 && mails[0].to === faculty.email);
  check("unseen in the in-app inbox", (await M.unseenCount(db, faculty)) === 1);
  const runs = await M.listRuns(db, faculty);
  check("run recorded with status, alert, summary and answer", runs.length === 1 && runs[0].status === "done" && runs[0].alert && runs[0].answer === "3 reviews are overdue." && !runs[0].seen);
  await M.markSeen(db, faculty, null);
  check("mark seen", (await M.unseenCount(db, faculty)) === 0);
  const again = await M.sweepMissions(deps);
  check("not due again in the same minute", again.claimed === 0);

  section("Retention + delete:");
  const fullRow = await db.one(`SELECT * FROM \`${T.agentMissions}\` WHERE id = ?`, [m1.id]);
  for (let i = 0; i < M.RUNS_KEPT + 3; i++) await M.runMission(fullRow, { ...deps, sendEmail: async () => ({ ok: true }) });
  const n = await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentMissionRuns}\` WHERE mission_id = ?`, [m1.id]);
  check(`only the last ${M.RUNS_KEPT} runs are kept`, Number(n.n) === M.RUNS_KEPT, `kept ${n.n}`);
  await M.deleteMission(db, faculty, m1.id);
  const left = await db.one(`SELECT COUNT(*) AS n FROM \`${T.agentMissionRuns}\` WHERE mission_id = ?`, [m1.id]);
  check("deleting a mission removes its results", Number(left.n) === 0);
} catch (e) {
  failures++;
  console.error("✗ suite error:", e);
} finally {
  await db.close?.().catch?.(() => {});
  await server.query(`DROP DATABASE \`${DB_NAME}\``).catch(() => {});
  await server.end();
}
console.log(`\n${failures ? "FAIL" : "PASS"} — ${total - failures}/${total} checks`);
process.exit(failures ? 1 : 0);
