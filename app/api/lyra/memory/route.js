// LYRA memory: taught organisation rules (administrators) + the person's own preferences.
//   GET                          → { org, personal }
//   POST   { scope, topic, rule } → remember (scope ORG = administrators only)
//   DELETE { scope, id }          → forget
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { listMemory, remember, forget } from "@/lib/lyraChat/store.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  try {
    return NextResponse.json(await listMemory(db, viewer), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "memory");
  }
}

export async function POST(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const b = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(await remember(db, viewer, { scope: b?.scope, topic: b?.topic, rule: b?.rule }), { status: 201, headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "memory");
  }
}

export async function DELETE(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const b = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(await forget(db, viewer, { scope: b?.scope, id: b?.id }), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "memory");
  }
}
