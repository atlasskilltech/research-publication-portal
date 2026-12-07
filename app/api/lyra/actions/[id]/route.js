// Confirm or cancel ONE prepared change: POST { op: "confirm" | "cancel" }.
// Only the person who asked can do either; confirm claims the ledger row
// atomically and runs the stored arguments through the portal's own write
// action (lib/lyraChat/ledger.mjs). Roles whose actions are off can only cancel.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { confirm, cancel } from "@/lib/lyraChat/ledger.mjs";
import { claimUsage } from "@/lib/lyraChat/store.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

export async function POST(request, { params }) {
  const { viewer, policy, res } = await lyraViewer();
  if (!viewer) return res;
  const { id } = await params;
  if (!UUID.test(String(id))) return NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.op === "cancel") return NextResponse.json(await cancel(db, viewer, id), { headers: NO_STORE });
    if (body?.op !== "confirm") return NextResponse.json({ error: "op must be confirm or cancel." }, { status: 400, headers: NO_STORE });
    if (!policy.actions) return NextResponse.json({ error: "Changes are switched off for your role." }, { status: 403, headers: NO_STORE });
    await claimUsage(db, viewer, { kind: "actions" });
    return NextResponse.json(await confirm(db, viewer, id), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "action");
  }
}
