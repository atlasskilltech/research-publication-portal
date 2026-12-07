// LYRA settings — administrators only.
//   GET → { policy (effective, per role), saved, fullAccess, roles }
//   PUT { policy?, resetPolicy?, fullAccess? } → save (stored in research_agent_settings;
//       LYRA_ACCESS_POLICY env stays the fallback default). Every save is audited
//       in the portal's agent API log as method SETTINGS.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { settingsView, saveAgentSettings } from "@/lib/lyraChat/settings.mjs";
import { logApiRequest } from "@/lib/agentApi/keys.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  if (!viewer.isAdmin) return NextResponse.json({ error: "Administrator access is required." }, { status: 403, headers: NO_STORE });
  try {
    return NextResponse.json(await settingsView(db), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "settings");
  }
}

export async function PUT(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  if (!viewer.isAdmin) return NextResponse.json({ error: "Administrator access is required." }, { status: 403, headers: NO_STORE });
  const body = await request.json().catch(() => ({}));
  try {
    const out = await saveAgentSettings(db, viewer, body || {});
    const what = [body?.resetPolicy ? "policy_reset" : body?.policy ? "policy" : null, typeof body?.fullAccess === "boolean" ? `full_access_${body.fullAccess ? "on" : "off"}` : null].filter(Boolean).join(",") || "none";
    await logApiRequest(db, { method: "SETTINGS", path: "/api/lyra/settings", action: what, agent: "lyra", actingEmail: viewer.email, status: 200 }).catch(() => {});
    return NextResponse.json(out, { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "settings");
  }
}
