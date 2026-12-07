/**
 * 013_lyra_missions — LYRA autonomy + governance (ATLAS Agent Standard v1 §8, §9):
 *
 *   research_agent_missions      a person's scheduled MISSIONS / WATCHERS: a prompt,
 *                                a schedule (hourly / daily / weekdays / weekly /
 *                                monthly, IST), delivery (email and/or in-app) and
 *                                "only when something needs attention". `next_run_at`
 *                                is the CLAIM LOCK: a process runs a due mission only
 *                                after one conditional UPDATE moved it forward from
 *                                now (several app processes never run it twice; a
 *                                missed run is skipped, never replayed).
 *   research_agent_mission_runs  every run (status, alert, summary, answer) — also
 *                                the in-app inbox (`seen_at`).
 *   research_agent_settings      admin-set agent settings: the per-role access
 *                                policy (LYRA_ACCESS_POLICY env stays the fallback)
 *                                and the "Full access" switch (default OFF).
 *
 * Additive only. Rollback (`down`) drops the tables only when they are empty.
 */
import { T } from "../../lib/db/tables.mjs";
import { UUID } from "../migrate-helpers.mjs";

export const description = "LYRA agent: missions / watchers, mission runs (in-app inbox), agent settings";
export const tables = () => [T.agentMissions, T.agentMissionRuns, T.agentSettings];

const TS = "DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)";

export async function up(m) {
  const UID = await m.userIdType(T.users);
  const U = `REFERENCES \`${T.users}\` (\`id\`)`;

  await m.createTable(T.agentMissions, `
  \`id\`              ${UUID} NOT NULL,
  \`user_id\`         ${UID} NOT NULL,
  \`name\`            VARCHAR(120) NOT NULL,
  \`prompt\`          VARCHAR(1500) NOT NULL,
  \`schedule\`        JSON NOT NULL,
  \`deliver_email\`   TINYINT(1) NOT NULL DEFAULT 1,
  \`deliver_inapp\`   TINYINT(1) NOT NULL DEFAULT 1,
  \`only_when_alert\` TINYINT(1) NOT NULL DEFAULT 0,
  \`enabled\`         TINYINT(1) NOT NULL DEFAULT 1,
  \`next_run_at\`     DATETIME(3) NOT NULL,
  \`last_run_at\`     DATETIME(3) NULL,
  \`last_status\`     VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  \`last_summary\`    VARCHAR(500) NULL,
  \`created_at\`      ${TS},
  \`updated_at\`      ${TS} ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (\`id\`),
  KEY \`research_agent_missions_due_idx\` (\`enabled\`, \`next_run_at\`),
  KEY \`research_agent_missions_user_idx\` (\`user_id\`),
  CONSTRAINT \`research_agent_missions_user_fk\` FOREIGN KEY (\`user_id\`) ${U} ON DELETE CASCADE`);

  await m.createTable(T.agentMissionRuns, `
  \`id\`          ${UUID} NOT NULL,
  \`mission_id\`  ${UUID} NOT NULL,
  \`user_id\`     ${UID} NOT NULL,
  \`started_at\`  ${TS},
  \`finished_at\` DATETIME(3) NULL,
  \`status\`      VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'running',
  \`alert\`       TINYINT(1) NOT NULL DEFAULT 0,
  \`delivered\`   TINYINT(1) NOT NULL DEFAULT 0,
  \`summary\`     VARCHAR(500) NULL,
  \`answer\`      MEDIUMTEXT NULL,
  \`error\`       VARCHAR(500) NULL,
  \`seen_at\`     DATETIME(3) NULL,
  PRIMARY KEY (\`id\`),
  KEY \`research_agent_mission_runs_mission_idx\` (\`mission_id\`, \`started_at\`),
  KEY \`research_agent_mission_runs_inbox_idx\` (\`user_id\`, \`seen_at\`, \`started_at\`),
  CONSTRAINT \`research_agent_mission_runs_mission_fk\` FOREIGN KEY (\`mission_id\`) REFERENCES \`${T.agentMissions}\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`research_agent_mission_runs_user_fk\` FOREIGN KEY (\`user_id\`) ${U} ON DELETE CASCADE`);

  await m.createTable(T.agentSettings, `
  \`setting_key\` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`value\`      JSON NOT NULL,
  \`updated_by\` ${UID} NULL,
  \`updated_at\` ${TS} ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (\`setting_key\`),
  CONSTRAINT \`research_agent_settings_user_fk\` FOREIGN KEY (\`updated_by\`) ${U} ON DELETE SET NULL`);
}

export async function down(m) {
  const list = [T.agentMissionRuns, T.agentMissions, T.agentSettings];
  for (const t of list) if ((await m.tableExists(t)) && (await m.count(t)) > 0) throw new Error(`${t} is not empty — refusing to drop; restore from backup instead.`);
  for (const t of list) if (await m.tableExists(t)) { await m.db.query(`DROP TABLE \`${t}\``); m.log(`  - table ${t} (was empty)`); }
}
