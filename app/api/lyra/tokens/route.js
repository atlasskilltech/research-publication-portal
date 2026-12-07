// The signed-in person's MCP personal access tokens (Connect AI tools page).
//   GET  — list (name, last 4, created, last used, revoked; never the token)
//   POST — { name } → the token, shown ONCE
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { createToken, listTokens } from "@/lib/lyraChat/mcpTokens.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  try {
    return NextResponse.json({ tokens: await listTokens(db, viewer.id) }, { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "tokens");
  }
}

export async function POST(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const body = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(await createToken(db, viewer.id, body?.name), { status: 201, headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "tokens");
  }
}
