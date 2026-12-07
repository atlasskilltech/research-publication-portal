/**
 * The live dependencies a mission run needs (database, the agent, email, the
 * owner's viewer + policy). Shared by the sweep (instrumentation.js) and the
 * "Run now" route so both run missions exactly the same way. Server only.
 */
import { db } from "../db/index.js";
import { sendEmail } from "../email/send.js";
import { resolveViewer } from "../agentApi/access.mjs";
import { programChairEmails, siteUrl } from "../config/env.js";
import { ask } from "./engine.mjs";
import { policyFor } from "./config.mjs";
import { loadAgentSettings } from "./settings.mjs";

export async function missionDeps() {
  await loadAgentSettings(db);
  return {
    db,
    ask,
    sendEmail,
    policyFor: (viewer) => policyFor(viewer),
    viewerFor: (email) => resolveViewer(db, email, { chairEmails: programChairEmails() }),
    siteUrl: siteUrl(),
  };
}
