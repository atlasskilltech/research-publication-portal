import "server-only";

import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { db } from "@/lib/db";
import { programChairEmails } from "@/lib/config/env";
import { resolveViewer } from "@/lib/agentApi/access.mjs";
import { ActionError } from "@/lib/agentApi/common.mjs";
import { policyFor } from "@/lib/lyraChat/config.mjs";
import { loadAgentSettings } from "@/lib/lyraChat/settings.mjs";

export const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The signed-in person as LYRA's `viewer` (the same shape the Agent API uses
 * for X-IntelligenceOS-User, lib/agentApi/access.mjs), plus their role policy.
 * Identity comes ONLY from the session cookie. → { viewer, policy } or { res }.
 */
export async function lyraViewer() {
  const me = await getSessionUser();
  if (!me) return { res: NextResponse.json({ error: "Not signed in." }, { status: 401, headers: NO_STORE }) };
  try {
    const viewer = await resolveViewer(db, me.email, { chairEmails: programChairEmails() });
    await loadAgentSettings(db);
    const policy = policyFor(viewer);
    if (!policy.enabled) return { res: NextResponse.json({ error: "LYRA is switched off for your role." }, { status: 403, headers: NO_STORE }) };
    return { viewer, policy };
  } catch (e) {
    const status = e instanceof ActionError ? e.status : 500;
    return { res: NextResponse.json({ error: e instanceof ActionError ? e.message : "Could not load your account." }, { status, headers: NO_STORE }) };
  }
}

/** Error → JSON response (only known errors carry their message). */
export function errorResponse(e, where) {
  const status = Number(e?.status) || 500;
  if (status >= 500) console.error(`lyra ${where}:`, e?.code || e?.message);
  return NextResponse.json({ error: status >= 500 && !e?.status ? "Something went wrong." : e.message }, { status, headers: NO_STORE });
}
