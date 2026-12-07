// Revoke one of the signed-in person's MCP tokens: DELETE /api/lyra/tokens/<id>.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { revokeToken } from "@/lib/lyraChat/mcpTokens.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_request, { params }) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const { id } = await params;
  try {
    const ok = await revokeToken(db, viewer.id, String(id));
    return ok ? NextResponse.json({ revoked: true }, { headers: NO_STORE }) : NextResponse.json({ error: "Token not found or already revoked." }, { status: 404, headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "tokens");
  }
}
