/**
 * 012_lyra_agent — LYRA in-app agent (ATLAS Agent Standard v1):
 *
 *   research_agent_actions     the action LEDGER: every change LYRA prepares is a
 *                              PROPOSED row (requester, kind, validated args,
 *                              summary, expiry). Confirm claims it atomically
 *                              (PROPOSED → RUNNING) and runs the stored args
 *                              through the portal's own write action.
 *   research_agent_mcp_tokens  per-user personal access tokens for the MCP server
 *                              (/mcp). Only sha256(token) + the last 4 characters
 *                              are stored; the token is shown once.
 *   research_agent_memory      taught organisation rules (scope ORG, admins) and
 *                              personal memory (scope USER: preferences only).
 *   research_agent_usage       questions / actions per user per IST day (daily limits).
 *
 * Additive only. Rollback (`down`) drops the tables only when they are empty.
 */
import { T } from "../../lib/db/tables.mjs";
import { UUID } from "../migrate-helpers.mjs";

export const description = "LYRA agent: action ledger, MCP tokens, memory, daily usage";
export const tables = () => [T.agentActions, T.agentMcpTokens, T.agentMemory, T.agentUsage];

const TS = "DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)";

export async function up(m) {
  const UID = await m.userIdType(T.users);
  const U = `REFERENCES \`${T.users}\` (\`id\`)`;

  await m.createTable(T.agentActions, `
  \`id\`           ${UUID} NOT NULL,
  \`requested_by\` ${UID} NOT NULL,
  \`kind\`         VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`args\`         JSON NOT NULL,
  \`summary\`      VARCHAR(500) NOT NULL,
  \`source\`       VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'chat',
  \`status\`       ENUM('PROPOSED','RUNNING','DONE','FAILED','CANCELLED','EXPIRED') NOT NULL DEFAULT 'PROPOSED',
  \`result\`       JSON NULL,
  \`error\`        VARCHAR(500) NULL,
  \`expires_at\`   DATETIME(3) NOT NULL,
  \`decided_at\`   DATETIME(3) NULL,
  \`created_at\`   ${TS},
  PRIMARY KEY (\`id\`),
  KEY \`research_agent_actions_user_idx\` (\`requested_by\`, \`created_at\`),
  KEY \`research_agent_actions_status_idx\` (\`status\`, \`created_at\`),
  CONSTRAINT \`research_agent_actions_user_fk\` FOREIGN KEY (\`requested_by\`) ${U} ON DELETE CASCADE`);

  await m.createTable(T.agentMcpTokens, `
  \`id\`           ${UUID} NOT NULL,
  \`user_id\`      ${UID} NOT NULL,
  \`name\`         VARCHAR(100) NOT NULL,
  \`token_hash\`   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`token_last4\`  CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`last_used_at\` DATETIME(3) NULL,
  \`revoked_at\`   DATETIME(3) NULL,
  \`created_at\`   ${TS},
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`research_agent_mcp_tokens_hash_uq\` (\`token_hash\`),
  KEY \`research_agent_mcp_tokens_user_idx\` (\`user_id\`),
  CONSTRAINT \`research_agent_mcp_tokens_user_fk\` FOREIGN KEY (\`user_id\`) ${U} ON DELETE CASCADE`);

  await m.createTable(T.agentMemory, `
  \`id\`         ${UUID} NOT NULL,
  \`scope\`      ENUM('ORG','USER') NOT NULL,
  \`user_id\`    ${UID} NULL,
  \`topic\`      VARCHAR(120) NOT NULL,
  \`rule\`       VARCHAR(1000) NOT NULL,
  \`created_by\` ${UID} NULL,
  \`created_at\` ${TS},
  PRIMARY KEY (\`id\`),
  KEY \`research_agent_memory_scope_idx\` (\`scope\`, \`user_id\`),
  CONSTRAINT \`research_agent_memory_user_fk\` FOREIGN KEY (\`user_id\`) ${U} ON DELETE CASCADE,
  CONSTRAINT \`research_agent_memory_created_by_fk\` FOREIGN KEY (\`created_by\`) ${U} ON DELETE SET NULL`);

  await m.createTable(T.agentUsage, `
  \`user_id\`   ${UID} NOT NULL,
  \`day\`       DATE NOT NULL,
  \`questions\` INT NOT NULL DEFAULT 0,
  \`actions\`   INT NOT NULL DEFAULT 0,
  PRIMARY KEY (\`user_id\`, \`day\`),
  CONSTRAINT \`research_agent_usage_user_fk\` FOREIGN KEY (\`user_id\`) ${U} ON DELETE CASCADE`);
}

export async function down(m) {
  const list = [T.agentUsage, T.agentMemory, T.agentMcpTokens, T.agentActions];
  for (const t of list) if ((await m.tableExists(t)) && (await m.count(t)) > 0) throw new Error(`${t} is not empty — refusing to drop; restore from backup instead.`);
  for (const t of list) if (await m.tableExists(t)) { await m.db.query(`DROP TABLE \`${t}\``); m.log(`  - table ${t} (was empty)`); }
}
