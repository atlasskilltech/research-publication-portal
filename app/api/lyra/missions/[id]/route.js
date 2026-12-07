// One of the signed-in person's missions.
//   PATCH  { name?, prompt?, schedule?, deliverEmail?, deliverInApp?, onlyWhenAlert?, enabled? } → edit / pause / resume
//   DELETE → delete (its results go with it)
//   POST   { op: "run" } → run it now (read-only; counts as one of today's questions)
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { updateMission, deleteMission, runNow } from "@/lib/lyraChat/missions.mjs";
import { missionDeps } from "@/lib/lyraChat/missionDeps.mjs";
import { claimUsage } from "@/lib/lyraChat/store.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const UUID = /^[0-9a-f-]{36}$/i;
const bad = () => NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });

export async function PATCH(request, { params }) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const { id } = await params;
  if (!UUID.test(String(id))) return bad();
  const body = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(await updateMission(db, viewer, id, body || {}), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "mission");
  }
}

export async function DELETE(request, { params }) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const { id } = await params;
  if (!UUID.test(String(id))) return bad();
  try {
    return NextResponse.json(await deleteMission(db, viewer, id), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "mission");
  }
}

export async function POST(request, { params }) {
  const { viewer, policy, res } = await lyraViewer();
  if (!viewer) return res;
  const { id } = await params;
  if (!UUID.test(String(id))) return bad();
  const body = await request.json().catch(() => ({}));
  if (body?.op !== "run") return NextResponse.json({ error: "op must be run." }, { status: 400, headers: NO_STORE });
  try {
    const usage = await claimUsage(db, viewer, { limit: policy.dailyQuestions });
    if (!usage.ok) return NextResponse.json({ error: `You've used today's ${policy.dailyQuestions} questions.` }, { status: 429, headers: NO_STORE });
    return NextResponse.json(await runNow(db, viewer, id, await missionDeps()), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "mission");
  }
}
