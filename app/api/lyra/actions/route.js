// LYRA action ledger — the signed-in person's prepared changes and their status.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { listActions } from "@/lib/lyraChat/ledger.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  try {
    return NextResponse.json({ actions: await listActions(db, viewer) }, { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "actions");
  }
}
