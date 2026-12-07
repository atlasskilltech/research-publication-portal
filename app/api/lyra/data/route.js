// LYRA data tool, called directly by the chat page to PAGE through a table
// result ("Load more") or to export every row to CSV — no language model, the
// same role gate and read-only rules as the tool LYRA uses (lib/lyraChat/dataTool.mjs).
//   POST { op, table, columns?, column?, filters?, group_by?, aggregates?, order_by?, order_dir?, limit?, offset? }
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { runDataTool } from "@/lib/lyraChat/dataTool.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  const { viewer, policy, res } = await lyraViewer();
  if (!viewer) return res;
  const args = await request.json().catch(() => null);
  if (!args || typeof args !== "object") return NextResponse.json({ error: "Send JSON." }, { status: 400, headers: NO_STORE });
  try {
    return NextResponse.json(await runDataTool({ db, viewer, dataRead: policy.dataRead, args }), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "data");
  }
}
