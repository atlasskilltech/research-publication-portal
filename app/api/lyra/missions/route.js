// LYRA missions / watchers — the signed-in person's own.
//   GET                → { missions, runs, unseen, max, scheduleOptions }
//   POST  { name, prompt, schedule, deliverEmail, deliverInApp, onlyWhenAlert } → create
//   PATCH { seen: [runId…] | "all" } → mark mission results read (the in-app inbox)
// Missions are read-only when they run (lib/lyraChat/missions.mjs); how many a
// person may keep comes from their role policy (`missions`).
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { listMissions, listRuns, unseenCount, createMission, markSeen } from "@/lib/lyraChat/missions.mjs";
import { EVERY, DAY_NAMES } from "@/lib/lyraChat/schedule.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { viewer, policy, res } = await lyraViewer();
  if (!viewer) return res;
  try {
    const [missions, runs, unseen] = await Promise.all([listMissions(db, viewer), listRuns(db, viewer, { limit: 40 }), unseenCount(db, viewer)]);
    return NextResponse.json({ missions, runs, unseen, max: policy.missions, scheduleOptions: { every: EVERY, days: DAY_NAMES } }, { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "missions");
  }
}

export async function POST(request) {
  const { viewer, policy, res } = await lyraViewer();
  if (!viewer) return res;
  const body = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(await createMission(db, viewer, policy, body || {}), { status: 201, headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "missions");
  }
}

export async function PATCH(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const body = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(await markSeen(db, viewer, body?.seen === "all" ? null : Array.isArray(body?.seen) ? body.seen : []), { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "missions");
  }
}
